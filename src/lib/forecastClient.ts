import { validAbsoluteHours } from "./absoluteForecastTime";
import type { ForecastModel, ForecastResponse, LocationForecast } from "./types";
import { dataAgeMs, forecastAgeMs, FORECAST_FRESH_MS, MAX_FORECAST_AGE_MS } from "./forecastIntegrity";
import { PROVIDER_VALIDATION_VERSION } from "./providerWeatherIntegrity";

type Coordinates = { latitude: number; longitude: number };
export interface ForecastClientResult {
  data: ForecastResponse;
  stale: boolean;
}

const MAX_ENTRIES = 128;
const FAILURE_COOLDOWN_MS = 60_000;
const MAX_ACTIVE = 4;
const MAX_PENDING = 128;
const inFlight = new Map<string, { promise: Promise<ForecastClientResult>; forceRefresh: boolean }>();
const failedUntil = new Map<string, number>();
const pending: Array<{ start: () => void; priority: number }> = [];
let active = 0;
let globalCooldownUntil = 0;

function schedule<T>(operation: () => Promise<T>, priority = 0): Promise<T> {
  if (pending.length >= MAX_PENDING) return Promise.reject(new Error("天气请求队列已满，请稍后重试"));
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      active += 1;
      void operation().then(resolve, reject).finally(() => {
        active -= 1;
        pending.shift()?.start();
      });
    };
    if (active < MAX_ACTIVE) start();
    else {
      pending.push({ start, priority });
      pending.sort((left, right) => right.priority - left.priority);
    }
  });
}

const MAX_DAYS: Record<ForecastModel, number> = {
  best_match: 16,
  icon: 8,
  gfs: 16,
  aifs: 15,
};

export function normalizeForecastDaysForModel(days: number, model: ForecastModel): number {
  return Math.max(1, Math.min(MAX_DAYS[model], Number.isFinite(days) ? Math.floor(days) : 14));
}

function normalizedCoordinate(value: number): string {
  return Number(value.toFixed(6)).toString();
}

export function forecastRequestKey(
  locations: Coordinates[],
  model: ForecastModel,
  days: number,
): string {
  return JSON.stringify({
    model,
    days: normalizeForecastDaysForModel(days, model),
    locations: locations.map((location) => [
      normalizedCoordinate(location.latitude),
      normalizedCoordinate(location.longitude),
    ]),
  });
}

function validateLocation(
  location: LocationForecast | undefined,
  model: ForecastModel,
): location is LocationForecast {
  return Boolean(
    location &&
      location.metadata?.model === model &&
      Number.isFinite(location.modelLatitude) &&
      Number.isFinite(location.modelLongitude) &&
      Number.isFinite(location.modelElevation) &&
      typeof location.timezone === "string" &&
      Number.isFinite(location.utcOffsetSeconds) &&
      typeof location.fetchedAt === "string" &&
      Array.isArray(location.hourly) &&
      location.hourly.length > 0 &&
      (location.metadata?.timeAxisVersion === "epoch-v1" ? validAbsoluteHours(location.hourly, location.timezone) : new Set(location.hourly.map((hour) => hour?.time)).size === location.hourly.length) &&
      location.hourly.every((hour) => typeof hour?.time === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(hour.time)),
  );
}

function normalizeResponse(
  body: ForecastResponse,
  response: Response,
  model: ForecastModel,
  requestedLocations: Coordinates[],
): ForecastClientResult {
  if (!Array.isArray(body?.locations) || body.locations.length !== requestedLocations.length) {
    throw new Error("天气响应地点数量不符");
  }
  if (!body.metadata || body.metadata.model !== model) {
    throw new Error("天气响应缺少匹配的模型身份");
  }
  if (!body.locations.every((location) => validateLocation(location, model))) {
    throw new Error("天气响应缺少完整的地点天气结构");
  }
  if (body.locations.some((location, index) => {
    const requested = requestedLocations[index]!;
    if (location.requestedLatitude !== undefined || location.requestedLongitude !== undefined) {
      return !Number.isFinite(location.requestedLatitude) || !Number.isFinite(location.requestedLongitude) ||
        Math.abs(location.requestedLatitude! - requested.latitude) > 1e-5 ||
        Math.abs(location.requestedLongitude! - requested.longitude) > 1e-5;
    }
    // Old responses used a coordinate API ID. Only that documented namespace
    // can prove identity without explicit request coordinates; never use the
    // provider's nearby model-grid coordinate or an arbitrary local name.
    const legacy = /^api-(-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)$/.exec(location.locationId);
    return !legacy || Math.abs(Number(legacy[1]) - requested.latitude) > 1e-5 ||
      Math.abs(Number(legacy[2]) - requested.longitude) > 1e-5;
  })) {
    throw new Error("天气响应地点坐标映射不一致");
  }
  const headerStale = response.headers.get("X-Data-Stale") === "true";
  // A manual GFS file has one immutable issue and the same expiry as its catalogue scores.
  const batch = body.metadata;
  const manualNight = process.env.NEXT_PUBLIC_STARPHOTO_MANUAL_NIGHT === "1" && model === "gfs" &&
    response.headers.get("X-Star-Weather-Mode") === "manual-open-meteo-s3-night" && batch.manualNight === true &&
    batch.sourceFetchedAt === batch.fetchedAt && typeof batch.providerRunAt === "string" &&
    batch.timeAxisVersion === "epoch-v1" && batch.providerValidationVersion === PROVIDER_VALIDATION_VERSION &&
    Date.parse(batch.providerRunAt) <= Date.parse(batch.fetchedAt) &&
    Date.parse(batch.fetchedAt) - Date.parse(batch.providerRunAt) <= 18 * 3600000 &&
    body.locations.every(({ fetchedAt, metadata }) => fetchedAt === batch.fetchedAt &&
      metadata?.manualNight === true && metadata.providerRunAt === batch.providerRunAt &&
      metadata.timeAxisVersion === "epoch-v1" && metadata.providerValidationVersion === PROVIDER_VALIDATION_VERSION &&
      metadata.fetchedAt === fetchedAt && metadata.sourceFetchedAt === fetchedAt);
  const maxAge = manualNight ? MAX_FORECAST_AGE_MS : FORECAST_FRESH_MS;
  const stale =
    headerStale ||
    (batch.manualNight === true && !manualNight) ||
    body.metadata.stale ||
    body.locations.some((location) => location.metadata?.stale === true) ||
    dataAgeMs(body.metadata.fetchedAt) > maxAge ||
    (body.metadata.sourceFetchedAt !== undefined && dataAgeMs(body.metadata.sourceFetchedAt) > maxAge) ||
    body.locations.some((location) => forecastAgeMs(location) > maxAge);
  const metadata = {
    ...body.metadata,
    stale,
    sourceFetchedAt: body.metadata.sourceFetchedAt === undefined ? body.metadata.fetchedAt : body.metadata.sourceFetchedAt,
    providerRunAt: body.metadata.providerRunAt ?? null,
  };
  const batchSourceExplicitlyMissing = body.metadata.sourceFetchedAt === null;
  const locations = body.locations.map((location) => ({
    ...location,
    metadata: {
      ...metadata,
      ...(location.metadata ?? {}),
      model,
      stale: stale || location.metadata?.stale === true,
      sourceFetchedAt: location.metadata?.sourceFetchedAt !== undefined
        ? location.metadata.sourceFetchedAt
        : batchSourceExplicitlyMissing
          ? metadata.sourceFetchedAt
          : location.metadata?.fetchedAt ?? metadata.sourceFetchedAt,
      providerRunAt: location.providerRunAt ?? location.metadata?.providerRunAt ?? metadata.providerRunAt,
    },
  }));
  return { data: { ...body, metadata, locations }, stale };
}

function trimFailures(now: number): void {
  for (const [key, until] of failedUntil) {
    if (until <= now) failedUntil.delete(key);
  }
  while (inFlight.size > MAX_ENTRIES) {
    const oldest = inFlight.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    inFlight.delete(oldest);
  }
  while (failedUntil.size > MAX_ENTRIES) {
    const oldest = failedUntil.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    failedUntil.delete(oldest);
  }
}

/** One browser request per model/coordinate/day key; consumers never abort the shared fetch. */
export function requestForecastResponse(
  locations: Coordinates[],
  model: ForecastModel,
  days = 14,
  forceRefresh = false,
): Promise<ForecastClientResult> {
  if (!locations.length) return Promise.reject(new Error("天气请求没有地点"));
  if (locations.some((location) => !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude))) {
    return Promise.reject(new Error("天气请求坐标无效"));
  }
  const normalizedDays = normalizeForecastDaysForModel(days, model);
  const key = forecastRequestKey(locations, model, normalizedDays);
  const existing = inFlight.get(key);
  if (existing) {
    if (forceRefresh && !existing.forceRefresh) {
      return existing.promise.then(
        () => requestForecastResponse(locations, model, normalizedDays, true),
        () => requestForecastResponse(locations, model, normalizedDays, true),
      );
    }
    return existing.promise;
  }
  const now = Date.now();
  trimFailures(now);
  if (!forceRefresh && (failedUntil.get(key) ?? 0) > now) {
    return Promise.reject(new Error("天气请求失败冷却中，请稍后重试"));
  }
  const params = new URLSearchParams({
    latitude: locations.map((location) => normalizedCoordinate(location.latitude)).join(","),
    longitude: locations.map((location) => normalizedCoordinate(location.longitude)).join(","),
    days: String(normalizedDays),
    model,
  });
  if (forceRefresh) params.set("refresh", "1");
  const promise = schedule(() => {
    // A quota failure must not hide other points already cached on the server.
    // Cache-only reads cannot spend provider quota, even for manual refresh.
    if (globalCooldownUntil > Date.now()) params.set("cache_only", "1");
    return fetch(`/api/forecast?${params.toString()}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(35_000),
    });
  }, forceRefresh ? 1 : 0)
    .then(async (response) => {
      const body = await response.json().catch(() => null) as (ForecastResponse & { error?: unknown }) | null;
      if (!response.ok) {
        const serverError = body?.error;
        const message = typeof serverError === "string"
          ? serverError
          : `天气请求失败（HTTP ${response.status}）`;
        if (response.status === 429) {
          const retryAfter = Number(response.headers.get("Retry-After"));
          const delay = Number.isFinite(retryAfter) ? Math.max(1_000, Math.min(24 * 60 * 60_000, retryAfter * 1_000)) : FAILURE_COOLDOWN_MS;
          globalCooldownUntil = Math.max(globalCooldownUntil, Date.now() + delay);
          const retryHint = /\d+\s*秒后重试/.test(message)
            ? ""
            : `；建议 ${Math.ceil(delay / 1000)} 秒后重试`;
          throw new Error(`${message}${retryHint}`);
        }
        throw new Error(message);
      }
      return normalizeResponse(body as ForecastResponse, response, model, locations);
    })
    .catch((error: unknown) => {
      failedUntil.set(key, Date.now() + FAILURE_COOLDOWN_MS);
      throw error;
    })
    .finally(() => {
      if (inFlight.get(key)?.promise === promise) inFlight.delete(key);
    });
  inFlight.set(key, { promise, forceRefresh });
  return promise;
}

/** Earliest safe client recovery; provider cooldown is never bypassed. */
export function forecastRecoveryDelay(locations: Coordinates[], model: ForecastModel, days = 14): number {
  const now = Date.now();
  const key = forecastRequestKey(locations, model, normalizeForecastDaysForModel(days, model));
  return Math.max(FAILURE_COOLDOWN_MS, (failedUntil.get(key) ?? 0) - now, globalCooldownUntil - now) + 1_000;
}
