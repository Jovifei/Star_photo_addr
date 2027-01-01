import { CLOUD_SEA_SNAPSHOT_FRESH_MS, snapshotSourceAgeMs, snapshotTransport } from "@/lib/snapshotProvenance";
import { PROVIDER_VALIDATION_VERSION } from "@/lib/providerWeatherIntegrity";
import { NextRequest, NextResponse } from "next/server";
import { getShanghaiDate } from "@/data/observingSites/catalog";
import { CLOUD_SEA_SITES } from "@/lib/cloudseaSites";
import { readCloudSeaSnapshot, writeCloudSeaSnapshot } from "@/lib/cloudseaSnapshotStore";
import {
  buildCloudSeaSnapshot,
  CLOUD_SEA_SCORE_VERSION,
  hasCompleteCloudSeaCoverage,
  hasValidCloudSeaCoverageCounts,
  presentCloudSeaSnapshot,
  qualifyCloudSeaSnapshot,
  withholdExpiredCloudSeaScores,
  type CloudSeaSnapshot,
  type CloudSeaWindowScore,
} from "@/lib/cloudsea";
import {
  currentOpenMeteoRateLimit,
  openMeteoRateLimitHeaders,
  OpenMeteoRateLimitError,
} from "@/lib/forecast";
import {
  cloudSeaBudgetUrls,
  fetchPressureForecastBatch,
  type PressureForecastBatchResult,
  type PressureForecastLocation,
} from "@/lib/pressure";
import { projectOpenMeteoDays, withOpenMeteoBatch, type OpenMeteoReservation } from "@/lib/openMeteoQuota";
import {
  PRESSURE_PROVIDER_QUALITY_SCHEMA,
  PRESSURE_PROVIDER_VALIDATOR_VERSION,
} from "@/lib/pressureProviderIntegrity";
import type { ForecastModel } from "@/lib/types";

export const dynamic = "force-dynamic";
function snapshotJson(value: unknown, init?: ResponseInit) {
  if (value && typeof value === "object" && "sites" in value && "generatedAt" in value) {
    const snapshot = withholdExpiredCloudSeaScores(qualifyCloudSeaSnapshot(value as CloudSeaSnapshot));
    return NextResponse.json(snapshotTransport({ ...snapshot, stale: snapshot.stale || Boolean(snapshot.coverageFallback) || !Number.isFinite(snapshotSourceAgeMs(snapshot.provenance)) }), init);
  }
  return NextResponse.json(value, init);
}


const VALID_MODELS = new Set<ForecastModel>([
  "best_match",
  "icon",
  "gfs",
  "aifs",
]);
const TTL_MS = CLOUD_SEA_SNAPSHOT_FRESH_MS;
const STALE_TTL_MS = 6 * 60 * 60_000;
const TIMEOUT_MS = 60_000;
const FORCE_REFRESH_COOLDOWN_MS = 60_000;
const CACHE_MAX_ENTRIES = 32;
const FORCE_TRACK_MAX_ENTRIES = 128;
// A partial snapshot is never "fresh", but re-fanning-out to the provider on
// every page load is what turns one throttled upstream into a sustained 429
// storm. Short bounded reuse keeps the same disclosed partial result instead.
const DEGRADED_REUSE_MS = 30_000;
const PRESSURE_BATCH_SIZE = 18;
// The client serializes dates. Keep a small amount of concurrency within one
// date so the third pressure batch finishes before the route-wide timeout,
// without restoring the previous multi-date fan-out that triggered throttling.
const PRESSURE_WORKERS = 2;

interface CachedSnapshot {
  snapshot: CloudSeaSnapshot;
  at: number;
}

const cache = new Map<string, CachedSnapshot>();
const degradedCache = new Map<string, CachedSnapshot>();
type CloudSeaCollection = {
  snapshot: CloudSeaSnapshot;
  requestLimit?: OpenMeteoRateLimitError;
};
const inFlight = new Map<string, Promise<CloudSeaCollection>>();
const lastForceAt = new Map<string, number>();

function rememberSnapshot(store: Map<string, CachedSnapshot>, key: string, snapshot: CloudSeaSnapshot, at = Date.now()) {
  // Refresh insertion order so the cap behaves as an LRU-like bound instead of
  // evicting a recently refreshed key merely because it was first inserted long ago.
  store.delete(key);
  store.set(key, { snapshot, at });
  while (store.size > CACHE_MAX_ENTRIES) {
    const oldest = store.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

function rememberForceRefresh(key: string, at: number) {
  lastForceAt.delete(key);
  lastForceAt.set(key, at);
  while (lastForceAt.size > FORCE_TRACK_MAX_ENTRIES) {
    const oldest = lastForceAt.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    lastForceAt.delete(oldest);
  }
}

function cacheAgeMs(entry: CachedSnapshot): number {
  return Math.max(0, Date.now() - entry.at, snapshotSourceAgeMs(entry.snapshot.provenance));
}

function isCacheableSnapshot(snapshot: CloudSeaSnapshot): boolean {
  return (
    snapshot.scoreVersion === CLOUD_SEA_SCORE_VERSION &&
    snapshot.providerValidationVersion === PROVIDER_VALIDATION_VERSION &&
    snapshot.pressureQualitySchema === PRESSURE_PROVIDER_QUALITY_SCHEMA &&
    snapshot.pressureQualityValidatorVersion === PRESSURE_PROVIDER_VALIDATOR_VERSION &&
    Number.isInteger(snapshot.pressure?.receivedSites) &&
    Number.isInteger(snapshot.pressure?.partialSites) &&
    hasCompleteCloudSeaCoverage(snapshot.surface, CLOUD_SEA_SITES.length) &&
    hasCompleteCloudSeaCoverage(snapshot.pressure, CLOUD_SEA_SITES.length) &&
    hasCompleteCloudSeaCoverage(presentCloudSeaSnapshot(snapshot).pressure, CLOUD_SEA_SITES.length)
  );
}

function isCoverageDegraded(snapshot: CloudSeaSnapshot): boolean {
  return (
    !hasCompleteCloudSeaCoverage(snapshot.surface, CLOUD_SEA_SITES.length) ||
    !hasCompleteCloudSeaCoverage(presentCloudSeaSnapshot(snapshot).pressure, CLOUD_SEA_SITES.length)
  );
}

function lostProviderCoverage(before: CloudSeaSnapshot, after: CloudSeaSnapshot): boolean {
  const previous = [before.surface?.availableSites ?? 0, before.pressure?.receivedSites ?? 0, before.pressure?.availableSites ?? 0];
  const incoming = [after.surface?.availableSites ?? 0, after.pressure?.receivedSites ?? 0, after.pressure?.availableSites ?? 0];
  return previous.every((count, index) => count >= incoming[index]) &&
    previous.some((count, index) => count > incoming[index]);
}

function lostWindowEvidence(before: CloudSeaWindowScore | undefined, after: CloudSeaWindowScore | undefined): boolean {
  const previous = before?.coverage;
  const incoming = after?.coverage;
  return Boolean(previous && (
    previous.surfaceValidHours > (incoming?.surfaceValidHours ?? 0) ||
    previous.pressureHours > (incoming?.pressureHours ?? 0)
  ));
}

// A bounded vocabulary is safe to expose. Never return upstream bodies or URLs.
function failureCodes(errors: Record<string, string>) {
  return Object.fromEntries(Object.entries(errors).map(([id, message]) => {
    const code = message.includes("本地天气取数预算") ? "local-budget"
      : message.includes("本地天气取数队列") ? "local-queue"
      : message.includes("本地天气用量记录") ? "local-storage"
      : message.includes("天气上游") && /限流|额度/.test(message) ? "provider-limit"
      : /超时|timeout|abort/i.test(message) ? "timeout"
      : /单位/.test(message) ? "unit"
      : /地点编号|地点数量|个地点不匹配|坐标/.test(message) ? "identity"
      : /时间轴|时区|目标日期/.test(message) ? "time-axis"
      : /hourly|字段|可用层/.test(message) ? "field"
      : "unknown";
    return [id, code];
  }));
}

function providerCoverageCause(errors: string[]): string {
  if (errors.some(error => error.includes("本地天气取数预算"))) return "本地天气取数预算已满";
  if (errors.some(error => error.includes("本地天气取数队列"))) return "本地天气取数队列繁忙";
  if (errors.some(error => error.includes("天气上游每日额度"))) return "天气供应商每日额度已用尽";
  if (errors.some(error => error.includes("天气上游限流"))) return "天气供应商限流";
  if (errors.some(error => /超时|timeout|abort/i.test(error))) return "天气接口部分批次超时";
  return "天气接口部分地点缺少可用数据";
}

function degradationMessage(snapshot: CloudSeaSnapshot): string {
  const issues: string[] = [];
  const surface = snapshot.surface;
  if (!hasCompleteCloudSeaCoverage(surface, CLOUD_SEA_SITES.length)) {
    issues.push(
      hasValidCloudSeaCoverageCounts(surface, CLOUD_SEA_SITES.length)
        ? `地面天气仅 ${surface!.availableSites}/${surface!.totalSites} 地点窗口完整`
        : `地面天气覆盖摘要不完整（期望 ${CLOUD_SEA_SITES.length} 地点）`,
    );
  }
  const pressure = presentCloudSeaSnapshot(snapshot).pressure;
  if (
    !snapshot.pressureQualitySchema ||
    snapshot.pressureQualitySchema !== PRESSURE_PROVIDER_QUALITY_SCHEMA ||
    !snapshot.pressureQualityValidatorVersion ||
    snapshot.pressureQualityValidatorVersion !== PRESSURE_PROVIDER_VALIDATOR_VERSION
  ) {
    issues.push("压力层质量校验来源缺失，快照不进入完整缓存");
  }
  if (!hasCompleteCloudSeaCoverage(pressure, CLOUD_SEA_SITES.length)) {
    issues.push(
      hasValidCloudSeaCoverageCounts(pressure, CLOUD_SEA_SITES.length)
        ? `压力层 ${pressure!.availableSites}/${pressure!.totalSites} 地点完整，收到 ${pressure!.receivedSites ?? pressure!.availableSites} 个，其中 ${pressure!.partialSites ?? 0} 个为部分覆盖`
        : `压力层覆盖摘要不完整（期望 ${CLOUD_SEA_SITES.length} 地点）`,
    );
  }
  return issues.length ? issues.join("；") : "云海数据不完整";
}

function usableStaleCache(key: string): CachedSnapshot | null {
  const entry = cache.get(key);
  return entry && isCacheableSnapshot(entry.snapshot) && cacheAgeMs(entry) <= STALE_TTL_MS
    ? entry
    : null;
}

function withCacheFreshness(
  entry: CachedSnapshot,
  refreshError: string,
): CloudSeaSnapshot {
  const stale = cacheAgeMs(entry) > TTL_MS || Boolean(entry.snapshot.stale);
  return {
    ...entry.snapshot,
    stale,
    refreshError,
  };
}

function settlingCoverageFallback(snapshot: CloudSeaSnapshot): boolean {
  const fallback = snapshot.coverageFallback;
  return Boolean(fallback && (currentOpenMeteoRateLimit() ||
    Date.now() - Date.parse(fallback.attemptedAt) < DEGRADED_REUSE_MS));
}

function cloudSeaBatches() {
  const locations: PressureForecastLocation[] = CLOUD_SEA_SITES.map(
    (site) => ({
      id: site.id,
      latitude: site.latitude,
      longitude: site.longitude,
    }),
  );
  const batches: PressureForecastLocation[][] = [];
  for (let index = 0; index < locations.length; index += PRESSURE_BATCH_SIZE) {
    batches.push(locations.slice(index, index + PRESSURE_BATCH_SIZE));
  }
  return batches;
}

async function fetchCloudSeaInputs(date: string, model: ForecastModel, signal: AbortSignal) {
  const batches = cloudSeaBatches();

  const data: PressureForecastBatchResult["data"] = {};
  const errors: PressureForecastBatchResult["errors"] = {};
  const surfaceErrors: NonNullable<PressureForecastBatchResult["surfaceErrors"]> = {};
  const surface: NonNullable<PressureForecastBatchResult["surface"]> = {};
  let firstError: unknown;
  let requestLimit: OpenMeteoRateLimitError | undefined;
  const readLimit = (limit?: OpenMeteoRateLimitError) => {
    if (limit && (!requestLimit || limit.limitSource === "upstream-429")) requestLimit = limit;
  };
  let cursor = 0;
  const worker = async (reservation: OpenMeteoReservation) => {
    while (cursor < batches.length) {
      const index = cursor;
      cursor += 1;
      const batch = batches[index];
      if (!batch) continue;
      try {
        const result = await fetchPressureForecastBatch(
          batch,
          date,
          signal,
          model,
          true,
          reservation,
        );
        Object.assign(surface, result.surface);
        Object.assign(data, result.data);
        Object.assign(errors, result.errors);
        Object.assign(surfaceErrors, result.surfaceErrors);
        readLimit(result.surfaceLimit);
      } catch (error) {
        // Keep trustworthy peers from other combined batches; malformed
        // pressure in a successful response can still retain its surface facts.
        if (!firstError || (firstError instanceof OpenMeteoRateLimitError && !(error instanceof OpenMeteoRateLimitError))) {
          firstError = error;
        }
        const message =
          error instanceof Error ? error.message : "压力层剖面请求失败";
        if (error instanceof OpenMeteoRateLimitError) readLimit(error);
        batch.forEach((location) => {
          errors[location.id] = message;
        });
        if (error instanceof OpenMeteoRateLimitError || currentOpenMeteoRateLimit()) return;
      }
    }
  };

  const urls = batches.flatMap(batch => cloudSeaBudgetUrls(batch, date, model));
  await withOpenMeteoBatch(urls, reservation => Promise.all(
    Array.from({ length: Math.min(PRESSURE_WORKERS, batches.length) }, () => worker(reservation)),
  ));
  if (Object.keys(surface).length === 0) {
    if (requestLimit && (requestLimit.limitSource === "upstream-429" || !firstError || firstError instanceof OpenMeteoRateLimitError)) throw requestLimit;
    const limit = currentOpenMeteoRateLimit();
    const failures = Object.values(surfaceErrors);
    if (limit && failures.some(error => /天气上游(?:每日额度|限流)/u.test(error))) throw limit;
    const [surfaceError] = failures;
    throw surfaceError ? new Error(surfaceError) : firstError instanceof Error ? firstError :
      new Error(Object.values(errors)[0] ?? "云海来源没有可用的地面天气");
  }
  if (requestLimit) {
    for (const skipped of batches.slice(cursor)) {
      for (const { id } of skipped) errors[id] = requestLimit.message;
    }
  }
  return { data, errors, surface, surfaceErrors, requestLimit };
}

function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || /aborted|timeout|超时/i.test(error.message))
  );
}

function awaitCloudSeaTask(
  task: Promise<CloudSeaCollection>,
  signal: AbortSignal,
): Promise<CloudSeaCollection> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
  });
}

function canceledCloudSeaWait() {
  return snapshotJson({ error: "已停止等待云海快照" }, {
    status: 499,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: NextRequest) {
  if (request.signal.aborted) return canceledCloudSeaWait();
  const params = request.nextUrl.searchParams;
  const date = params.get("date") ?? getShanghaiDate();
  const model = (params.get("model") ?? "gfs") as ForecastModel;
  const forceRefresh = params.get("refresh") === "1";

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return snapshotJson(
      { error: "date 必须是 YYYY-MM-DD 格式" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!VALID_MODELS.has(model)) {
    return snapshotJson(
      { error: "model 必须是 best_match、icon、gfs 或 aifs" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (params.has("budget_days")) {
    const days = Number(params.get("budget_days"));
    const headers = { "Cache-Control": "no-store" };
    if (days !== 2 && days !== 3) return snapshotJson({ error: "仅支持两日或三日预估" }, { status: 400, headers });
    const urls = cloudSeaBatches().flatMap(batch => cloudSeaBudgetUrls(batch, getShanghaiDate(), model));
    const schedule = projectOpenMeteoDays(urls, days);
    return schedule ? snapshotJson(schedule, { headers })
      : snapshotJson({ error: "暂时无法确认整批额度" }, { status: 503, headers });
  }
  const key = `${date}|${model}`;
  const persisted = !usableStaleCache(key) ? await readCloudSeaSnapshot(date, model) : null;
  const restored = persisted ? { snapshot: persisted, at: Date.parse(persisted.generatedAt) } : null;
  if (restored && !usableStaleCache(key) && cacheAgeMs(restored) <= STALE_TTL_MS && isCacheableSnapshot(restored.snapshot)) {
    rememberSnapshot(cache, key, restored.snapshot, restored.at);
  }

  const usablePartial = () => [degradedCache.get(key), restored]
    .filter((entry): entry is CachedSnapshot => Boolean(entry &&
      entry.snapshot.date === date && entry.snapshot.model === model &&
      entry.snapshot.scoreVersion === CLOUD_SEA_SCORE_VERSION &&
      isCoverageDegraded(entry.snapshot) && cacheAgeMs(entry) <= STALE_TTL_MS))
    .sort((first, second) => {
      if (lostProviderCoverage(first.snapshot, second.snapshot)) return -1;
      if (lostProviderCoverage(second.snapshot, first.snapshot)) return 1;
      return cacheAgeMs(first) - cacheAgeMs(second);
    })[0];

  if (params.get("cache_only") === "1") {
    const retained = usableStaleCache(key)?.snapshot;
    if (!retained && params.get("allow_partial") === "1") {
      const partial = usablePartial();
      if (partial) {
        return snapshotJson(withCacheFreshness(partial, partial.snapshot.refreshError ?? degradationMessage(partial.snapshot)), {
          headers: {
            "Cache-Control": "no-store",
            "X-Cloudsea-Cache": partial === restored ? "cache-only-partial-disk" : "cache-only-partial-memory",
          },
        });
      }
    }
    if (!retained) return snapshotJson({ error: "cache-only-miss" }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60", "X-Cloudsea-Cache": "cache-only-miss" } });
    return snapshotJson({ ...retained, stale: Boolean(retained.stale) || snapshotSourceAgeMs(retained.provenance) > TTL_MS }, { headers: { "Cache-Control": "no-store", "X-Cloudsea-Cache": "cache-only" } });
  }
  let activeTask = inFlight.get(key) ?? null;
  const workStatus = activeTask ? "joined" : "started";

  if (forceRefresh && !activeTask) {
    const last = lastForceAt.get(key) ?? 0;
    const elapsed = Date.now() - last;
    if (elapsed < FORCE_REFRESH_COOLDOWN_MS) {
      const cached = usableStaleCache(key) ?? usablePartial();
      if (cached) {
        return snapshotJson(
          withCacheFreshness(cached, "强制刷新冷却中"),
          {
            headers: {
              "Cache-Control": "no-store",
              "X-Cloudsea-Cache": "refresh-cooldown",
              "X-Weather-Limit-Source": "local-refresh",
              "Retry-After": String(
                Math.ceil((FORCE_REFRESH_COOLDOWN_MS - elapsed) / 1000),
              ),
            },
          },
        );
      }
      return snapshotJson(
        { error: "云海强制刷新处于冷却保护，请稍后重试" },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            "X-Cloudsea-Cache": "refresh-cooldown",
            "X-Weather-Limit-Source": "local-refresh",
            "Retry-After": String(
              Math.ceil((FORCE_REFRESH_COOLDOWN_MS - elapsed) / 1000),
            ),
          },
        },
      );
    }
    rememberForceRefresh(key, Date.now());
  }

  const cached = cache.get(key);
  if (
    cached &&
    !cached.snapshot.coverageFallback &&
    isCacheableSnapshot(cached.snapshot) &&
    cacheAgeMs(cached) < TTL_MS &&
    !forceRefresh
  ) {
    return snapshotJson(cached.snapshot, {
      headers: {
        "Cache-Control":
          "public, max-age=0, s-maxage=300, stale-while-revalidate=600",
        "X-Cloudsea-Cache": "memory",
      },
    });
  }

  if (!forceRefresh) {
    if (cached && cacheAgeMs(cached) <= STALE_TTL_MS && settlingCoverageFallback(cached.snapshot)) {
      return snapshotJson(cached.snapshot, {
        headers: { "Cache-Control": "no-store", ...openMeteoRateLimitHeaders(), "X-Cloudsea-Cache": "coverage-regression" },
      });
    }
    // The opt-in local store retains genuine partial data for normal GETs only.
    if (restored && isCoverageDegraded(restored.snapshot) &&
        (restored.snapshot.coverageFallback
          ? cacheAgeMs(restored) <= STALE_TTL_MS && settlingCoverageFallback(restored.snapshot)
          : cacheAgeMs(restored) < TTL_MS)) {
      return snapshotJson({ ...restored.snapshot, refreshError: restored.snapshot.refreshError ?? degradationMessage(restored.snapshot) }, {
        headers: { "Cache-Control": "no-store", ...openMeteoRateLimitHeaders(), "X-Cloudsea-Cache": "degraded-disk" },
      });
    }

    const degraded = degradedCache.get(key);
    if (degraded && cacheAgeMs(degraded) <= STALE_TTL_MS && Date.now() - degraded.at < DEGRADED_REUSE_MS) {
      const retryAfter = Math.ceil((DEGRADED_REUSE_MS - (Date.now() - degraded.at)) / 1000);
      return snapshotJson(
        {
          ...degraded.snapshot,
          stale: true,
          refreshError: `${degraded.snapshot.refreshError ?? degradationMessage(degraded.snapshot)}；${retryAfter} 秒内沿用上次部分结果，未重复请求上游`,
        },
        {
          headers: {
            "Cache-Control": "no-store",
            ...openMeteoRateLimitHeaders(),
            "X-Cloudsea-Cache": "degraded-reuse",
            "Retry-After": String(retryAfter),
          },
        },
      );
    }
  }

  if (request.signal.aborted) return canceledCloudSeaWait();
  if (params.has("batch_day") && params.get("batch_day") !== getShanghaiDate()) {
    return snapshotJson({ error: "日期已改变，已停止多日更新" }, { status: 409, headers: { "Cache-Control": "no-store" } });
  }
  if (!activeTask) {
    activeTask = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const inputs = await fetchCloudSeaInputs(date, model, controller.signal);
        const snapshot = buildCloudSeaSnapshot(
          date,
          model,
          { [date]: inputs.surface ?? {} },
          inputs.data,
          inputs.errors,
        );
        const inputFailures = Object.keys(inputs.errors).length || Object.keys(inputs.surfaceErrors).length
          ? { pressure: failureCodes(inputs.errors), surface: failureCodes(inputs.surfaceErrors) } : undefined;
        const tagged = { ...snapshot, ...(inputFailures && { inputFailures }), providerValidationVersion: PROVIDER_VALIDATION_VERSION,
          provenance: snapshot.provenance ? { ...snapshot.provenance, sourcesBySite: Object.fromEntries(
            Object.entries(snapshot.provenance.sourcesBySite).map(([id, sources]) => [id,
              sources.map(source => ({ ...source, transport: "open-meteo-api", timeZone: "Asia/Shanghai" }))]),
          ) } : undefined };
        const coverage = presentCloudSeaSnapshot(tagged);
        const providerErrors = [...Object.values(inputs.errors), ...Object.values(inputs.surfaceErrors)];
        const cause = providerCoverageCause(providerErrors);
        const previous = usableStaleCache(key) ?? usablePartial();
        if (previous && (lostProviderCoverage(previous.snapshot, coverage) ||
            (isCacheableSnapshot(previous.snapshot) && !isCacheableSnapshot(tagged)) ||
            CLOUD_SEA_SITES.some(({ id }) => {
              const before = previous.snapshot.sites[id];
              const after = coverage.sites[id];
              return lostWindowEvidence(before?.morning, after?.morning) ||
                lostWindowEvidence(before?.evening, after?.evening);
            }))) {
          const scoredSites = { morning: 0, evening: 0 };
          for (const { id } of CLOUD_SEA_SITES) {
            if (Number.isFinite(coverage.sites[id]?.morning?.score)) scoredSites.morning += 1;
            if (Number.isFinite(coverage.sites[id]?.evening?.score)) scoredSites.evening += 1;
          }
          const retained: CloudSeaSnapshot = {
            ...previous.snapshot,
            coverageFallback: {
              attemptedAt: tagged.generatedAt,
              ...(inputFailures && { inputFailures }),
              ...(tagged.pressureGaps && { pressureGaps: tagged.pressureGaps }),
              surfaceAvailableSites: coverage.surface?.availableSites ?? 0,
              pressureReceivedSites: coverage.pressure?.receivedSites ?? 0,
              pressureCompleteSites: coverage.pressure?.availableSites ?? 0,
              scoredSites,
              cause,
            },
            refreshError: `${cause}，本次覆盖下降，沿用上一批天气，仅供参考`,
          };
          const retainedComplete = isCacheableSnapshot(retained);
          rememberSnapshot(retainedComplete ? cache : degradedCache, key, retained, retainedComplete ? previous.at : Date.now());
          await writeCloudSeaSnapshot(retained);
          return { snapshot: retained, requestLimit: inputs.requestLimit };
        }
        const accepted = isCoverageDegraded(tagged) && providerErrors.length
          ? { ...tagged, refreshError: cause }
          : tagged;
        await writeCloudSeaSnapshot(accepted);
        return { snapshot: accepted, requestLimit: inputs.requestLimit };
      } finally {
        clearTimeout(timeout);
      }
    })();
    inFlight.set(key, activeTask);
    const trackedTask = activeTask;
    trackedTask
      .finally(() => {
        if (inFlight.get(key) === trackedTask) inFlight.delete(key);
      })
      .catch(() => undefined);
  }

  try {
    const { snapshot, requestLimit } = await awaitCloudSeaTask(activeTask, request.signal);
    const workHeaders = {
      "X-Cloudsea-Work": workStatus,
      ...openMeteoRateLimitHeaders(null, requestLimit),
    };
    if (snapshot.coverageFallback) {
      return snapshotJson(snapshot, {
        headers: {
          "Cache-Control": "no-store",
          ...workHeaders,
          "X-Cloudsea-Cache": "coverage-regression",
        },
      });
    }
    // Partial surface or pressure coverage remains useful only as an explicit
    // degraded result: it is never promoted to the normal TTL, only reused for
    // the short DEGRADED_REUSE_MS window above.
    const cacheable = isCacheableSnapshot(snapshot);
    if (cacheable) rememberSnapshot(cache, key, snapshot);
    if (!cacheable) {
      if (isCoverageDegraded(snapshot)) rememberSnapshot(degradedCache, key, snapshot);
      const reason = [degradationMessage(snapshot), snapshot.refreshError].filter(Boolean).join("；");
      const fallback = usableStaleCache(key);
      if (fallback) {
        return snapshotJson(
          withCacheFreshness(fallback, `本次${reason}，正在使用较早的成功快照`),
          {
            headers: {
              "Cache-Control": "no-store",
              ...workHeaders,
              "X-Cloudsea-Cache": "degraded-fallback",
            },
          },
        );
      }
    }
    return snapshotJson(
      cacheable ? snapshot : { ...snapshot, refreshError: [degradationMessage(snapshot), snapshot.refreshError].filter(Boolean).join("；") },
      {
        headers: {
          "Cache-Control": cacheable
            ? "public, max-age=0, s-maxage=300, stale-while-revalidate=600"
            : "no-store",
          ...workHeaders,
          "X-Cloudsea-Cache": cacheable
            ? forceRefresh
              ? "forced-fresh"
              : "fresh"
            : "degraded",
        },
      },
    );
  } catch (error) {
    if (request.signal.aborted) return canceledCloudSeaWait();
    const workHeaders = {
      "X-Cloudsea-Work": workStatus,
      ...openMeteoRateLimitHeaders(null, error instanceof OpenMeteoRateLimitError ? error : undefined),
    };
    const fallback = usableStaleCache(key);
    const message =
      error instanceof Error ? error.message : "获取云海气象数据失败";
    if (fallback) {
      return snapshotJson(withCacheFreshness(fallback, message), {
        headers: {
          "Cache-Control": "no-store",
          ...workHeaders,
          "X-Cloudsea-Cache": "stale-on-error",
        },
      });
    }
    // Without a complete snapshot, the most recent partial one is still real
    // weather: show it as stale instead of an empty "数据不可用" page.
    const degraded = usablePartial();
    if (degraded) {
      return snapshotJson(
        {
          ...degraded.snapshot,
          stale: true,
          refreshError: `上游暂时不可用（${message}），沿用 ${Math.round(
            cacheAgeMs(degraded) / 1000,
          )} 秒前的部分真实数据`,
        },
        {
          headers: {
            "Cache-Control": "no-store",
            ...workHeaders,
            "X-Cloudsea-Cache": "degraded-stale-on-error",
          },
        },
      );
    }
    const timedOut = isTimeoutError(error);
    return snapshotJson(
      { error: timedOut ? "云海 surface 数据请求超时" : message },
      {
        status: error instanceof OpenMeteoRateLimitError ? 429 : timedOut ? 504 : 502,
        headers: {
          "Cache-Control": "no-store",
          ...workHeaders,
        },
      },
    );
  }
}
