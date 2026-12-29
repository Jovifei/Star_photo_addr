import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

const OPEN_METEO_MAX_CONCURRENCY = 2;
const OPEN_METEO_QUEUE_LIMIT = 64;
const OPEN_METEO_QUEUE_WAIT_MS = 10_000;
const OPEN_METEO_MONTH_LIMIT = 2_400_000;
const OPEN_METEO_WINDOWS = [
  { label: "minute", ms: 60_000, limit: 4800 },
  { label: "hour", ms: 60 * 60_000, limit: 40000 },
  { label: "day", ms: 24 * 60 * 60_000, limit: 70000 },
] as const;

type OpenMeteoLimitSource = "upstream-429" | "provider-cooldown" | "local-budget" | "local-queue" | "local-storage";
type OpenMeteoRequest = {
  locations: number;
  fields: number;
  model: string;
  from: string | null;
  to: string | null;
  days: number;
  weight: number;
};
type OpenMeteoSlot = {
  reservation?: OpenMeteoReservation;
  run: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  detach: () => void;
  rejectLimit: (delay: number, daily: boolean, source: OpenMeteoLimitSource) => void;
  request?: OpenMeteoRequest;
};

function newOpenMeteoPool() {
  return {
    reserved: 0,
    active: 0,
    cooldownUntil: 0,
    dailyLimit: false,
    queue: [] as OpenMeteoSlot[],
    dispatched: [] as Array<{ at: number; weight: number }>,
    month: "",
    monthWeight: 0,
    ledgerInitialized: false,
    ledgerInvalid: false,
    lastLedgerAt: 0,
  };
}

// Next can load separate route bundles in one server process.
const poolKey = Symbol.for("starphoto.open-meteo-forecast-pool.v1");
const processPools = globalThis as typeof globalThis & {
  [poolKey]?: ReturnType<typeof newOpenMeteoPool>;
};
const openMeteoPool = process.env.NODE_ENV === "test" ? newOpenMeteoPool()
  : (processPools[poolKey] ??= newOpenMeteoPool());

const ledgerFile = path.join(process.env.OBSERVING_SNAPSHOT_DIR || path.join(process.cwd(), "data", "snapshots"), "weather-quota-ledger-v1.json");
const ledgerEnabled = process.env.NODE_ENV !== "test" || process.env.FINDER_ENABLE_DISK_CACHE === "1";

function shanghaiMonth(now: number): string {
  return new Date(now + 8 * 60 * 60_000).toISOString().slice(0, 7);
}

function nextShanghaiMonth(now: number): number {
  const shifted = new Date(now + 8 * 60 * 60_000);
  return Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1) - 8 * 60 * 60_000;
}

if (ledgerEnabled && !openMeteoPool.ledgerInitialized) {
  openMeteoPool.ledgerInitialized = true;
  try {
    const now = Date.now();
    const value = JSON.parse(fs.readFileSync(ledgerFile, "utf8")) as {
      version?: unknown; updatedAt?: unknown; month?: unknown; monthWeight?: unknown;
      dispatched?: Array<{ at?: unknown; weight?: unknown }>;
    };
    const currentMonth = shanghaiMonth(now);
    if (value.version !== 1 || !Number.isSafeInteger(value.updatedAt) || Number(value.updatedAt) < 0 || Number(value.updatedAt) > now ||
      typeof value.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value.month) || value.month > currentMonth ||
      shanghaiMonth(Number(value.updatedAt)) !== value.month ||
      !Number.isSafeInteger(value.monthWeight) || Number(value.monthWeight) < 0 || !Array.isArray(value.dispatched) ||
      value.dispatched.some((entry, index) => !entry || !Number.isSafeInteger(entry.at) || Number(entry.at) < 0 ||
        Number(entry.at) > Number(value.updatedAt) || shanghaiMonth(Number(entry.at)) > value.month! ||
        !Number.isSafeInteger(entry.weight) || Number(entry.weight) <= 0 ||
        (index > 0 && Number(entry.at) < Number(value.dispatched![index - 1].at)))) {
      throw new Error("Invalid weather quota ledger");
    }
    const dispatched = value.dispatched as Array<{ at: number; weight: number }>;
    const monthWeight = Number(value.monthWeight);
    if (dispatched.filter(entry => shanghaiMonth(entry.at) === value.month)
      .reduce((sum, entry) => sum + entry.weight, 0) > monthWeight) throw new Error("Invalid weather quota month total");
    openMeteoPool.dispatched = dispatched.filter(entry => now - entry.at < OPEN_METEO_WINDOWS[2].ms);
    openMeteoPool.month = currentMonth;
    openMeteoPool.monthWeight = value.month === currentMonth ? monthWeight : 0;
    openMeteoPool.lastLedgerAt = Number(value.updatedAt);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") openMeteoPool.ledgerInvalid = true;
  }
}

function saveLedger(now: number, dispatched: Array<{ at: number; weight: number }>, month: string, monthWeight: number): boolean {
  if (!ledgerEnabled) return true;
  const temporary = ledgerFile + "." + process.pid + "." + randomUUID() + ".tmp";
  try {
    fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, updatedAt: now, month, monthWeight, dispatched }), { flush: true });
    fs.renameSync(temporary, ledgerFile);
    return true;
  } catch {
    try { fs.unlinkSync(temporary); } catch { /* A failed write may not create a temporary file. */ }
    return false;
  }
}

function meteoRequest(url: string): OpenMeteoRequest {
  const params = new URL(url).searchParams;
  const count = (key: string) => params.get(key)?.split(",").filter(Boolean).length ?? 0;
  const locations = Math.max(1, count("latitude"), count("longitude"));
  const fields = ["hourly", "daily", "current", "minutely_15"]
    .reduce((total, key) => total + count(key), 0);
  const from = params.get("start_date");
  const to = params.get("end_date");
  const rangedDays = from && to ? (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 : 0;
  const requestedDays = Number(params.get("forecast_days")) || 0;
  const days = Math.max(1, requestedDays, rangedDays || 0);
  // Conservative assumption for the GFS native-grid range experiment.
  // Existing requests use the provider's published variable/long-range estimate.
  const model = params.get("models") ?? "best_match";
  const cloudSeaRange = rangedDays > 1 && params.get("cell_selection") === "nearest" &&
    (model === "ncep_gfs025" || model === "ncep_gfs013");
  const horizon = cloudSeaRange ? rangedDays : Math.ceil(days / 14);
  const weight = locations * Math.max(10, fields * Math.max(1, count("models"))) * horizon;
  return { locations, fields, model, from, to, days, weight };
}

function currentWindowWeight(now: number, ms: number): number {
  return openMeteoPool.dispatched.reduce((sum, entry) =>
    now - entry.at < ms ? sum + entry.weight : sum, 0);
}

function budgetDelay(now: number, weight: number, planned: { at: number; weight: number }[] = []) {
  const monthWeight = openMeteoPool.month === shanghaiMonth(now) ? openMeteoPool.monthWeight : 0;
  const committed = planned.filter(p => shanghaiMonth(p.at) === shanghaiMonth(now)).reduce((n, p) => n + p.weight, 0);
  let requiredMs = monthWeight + committed + weight > OPEN_METEO_MONTH_LIMIT ? nextShanghaiMonth(now) - now : 0;
  for (const { ms, limit } of OPEN_METEO_WINDOWS) {
    const pending = planned.reduce((n, p) => now - p.at < ms ? n + p.weight : n, 0);
    let excess = currentWindowWeight(now, ms) + pending + weight - limit;
    if (excess <= 0) continue;
    let delay = ms;
    for (const entry of openMeteoPool.dispatched.concat(planned)) {
      if (now - entry.at >= ms) continue;
      excess -= entry.weight;
      if (excess > 0) continue;
      delay = ms - (now - entry.at);
      break;
    }
    requiredMs = Math.max(requiredMs, delay);
  }
  return requiredMs;
}

// One Next server owns the ledger. The snapshot worker calls it over HTTP.
// Reserve synchronously before starting any worker, charge only at dispatch.
// On restart every request that could have left is already in the disk ledger.
export type OpenMeteoReservation = { remaining: number; dispatched: number };

function batchWeight(urls: string[]) {
  return urls.reduce((sum, url) => sum + meteoRequest(url).weight, 0);
}

// Read-only estimate. No permit is issued until the individual date starts.
export function projectOpenMeteoDays(urls: string[], days: number) {
  const pool = openMeteoPool;
  const now = Date.now();
  const weight = batchWeight(urls);
  if (pool.ledgerInvalid || now < pool.lastLedgerAt || weight > OPEN_METEO_WINDOWS[0].limit) return null;
  const planned: { at: number; weight: number }[] = [];
  let at = Math.max(now, pool.cooldownUntil);
  for (let day = 0; day < days; day++) {
    at += budgetDelay(at, weight + pool.reserved, planned);
    if (budgetDelay(at, weight + pool.reserved, planned)) return null;
    planned.push({ at, weight });
  }
  return { units: weight * days / 10, delays: planned.map(p => p.at - now) };
}

export async function withOpenMeteoBatch<T>(
  urls: string[], run: (reservation: OpenMeteoReservation) => Promise<T>,
): Promise<T> {
  const pool = openMeteoPool;
  const now = Date.now();
  if (pool.ledgerInvalid || now < pool.lastLedgerAt) throw new OpenMeteoRateLimitError(60_000, false, "local-storage");
  const weight = batchWeight(urls);
  const delay = budgetDelay(now, pool.reserved + weight);
  const shadow = process.env.STARPHOTO_BATCH_BUDGET === "shadow";
  const limit = currentOpenMeteoRateLimit();
  if (limit && (shadow || limit.retryAfterMs >= delay)) throw limit;
  if (!shadow && delay > 0) throw new OpenMeteoRateLimitError(delay, false, "local-budget");
  const reservation = { remaining: shadow ? 0 : weight, dispatched: 0 };
  pool.reserved += reservation.remaining;
  try {
    return await run(reservation);
  } finally {
    if (process.env.STARPHOTO_OPEN_METEO_METRICS === "1") {
      console.info("[open-meteo-batch]", { shadow, estimate: weight / 10, delay, dispatched: reservation.dispatched / 10 });
    }
    pool.reserved -= reservation.remaining;
    reservation.remaining = 0;
  }
}

function logOpenMeteoUsage(event: string, request: OpenMeteoRequest, values: Record<string, number | string | null>): void {
  if (process.env.STARPHOTO_OPEN_METEO_METRICS !== "1") return;
  const now = Date.now();
  console.info("[open-meteo-usage]", JSON.stringify({
    event, at: new Date(now).toISOString(), estimatedWeight: request.weight / 10,
    locations: request.locations, fields: request.fields, model: request.model,
    startDate: request.from, endDate: request.to, days: request.days,
    active: openMeteoPool.active, queued: openMeteoPool.queue.length,
    monthWeight: openMeteoPool.monthWeight / 10,
    ...Object.fromEntries(OPEN_METEO_WINDOWS.map(({ label, ms }) => [label + "Weight", currentWindowWeight(now, ms) / 10])),
    ...values,
  }));
}

const quotaFile = process.env.OBSERVING_SNAPSHOT_DIR
  ? path.join(process.env.OBSERVING_SNAPSHOT_DIR, "weather-quota-cooldown-v1.json") : null;
const quotaDiskEnabled = Boolean(quotaFile) && (process.env.NODE_ENV !== "test" || process.env.FINDER_ENABLE_DISK_CACHE === "1");
if (quotaDiskEnabled) {
  try {
    const value = JSON.parse(fs.readFileSync(quotaFile!, "utf8"));
    const remaining = value.until - Date.now();
    if (value.version === 1 && value.dailyLimit === true && Number.isFinite(remaining) && remaining > 0 && remaining <= 24 * 60 * 60_000 && value.until > openMeteoPool.cooldownUntil) {
      openMeteoPool.cooldownUntil = value.until;
      openMeteoPool.dailyLimit = true;
    }
  } catch { /* Invalid or expired quota markers never block a request. */ }
}

export class OpenMeteoRateLimitError extends Error {
  constructor(
    readonly retryAfterMs: number,
    readonly dailyLimit = false,
    readonly limitSource: OpenMeteoLimitSource = "provider-cooldown",
  ) {
    const label = limitSource === "local-storage" ? "本地天气用量记录不可用"
      : limitSource === "local-budget" ? "本地天气取数预算已满"
      : limitSource === "local-queue" ? "本地天气取数队列繁忙"
      : dailyLimit ? "天气上游每日额度已用尽" : "天气上游限流冷却中";
    super(label + "，请 " + Math.ceil(retryAfterMs / 1000) + " 秒后重试");
    this.name = "OpenMeteoRateLimitError";
  }
}

export function currentOpenMeteoRateLimit(): OpenMeteoRateLimitError | null {
  const remaining = openMeteoPool.cooldownUntil - Date.now();
  return remaining > 0 ? new OpenMeteoRateLimitError(remaining, openMeteoPool.dailyLimit) : null;
}

export function openMeteoRateLimitHeaders(
  minimumRetryAfterSeconds: number | null = null,
  caught?: OpenMeteoRateLimitError,
): Record<string, string> {
  const limit = currentOpenMeteoRateLimit();
  const minimum = typeof minimumRetryAfterSeconds === "number" && Number.isFinite(minimumRetryAfterSeconds)
    ? Math.ceil(minimumRetryAfterSeconds) : 0;
  const retryAfterSeconds = Math.max(minimum, Math.ceil((limit?.retryAfterMs ?? 0) / 1000), Math.ceil((caught?.retryAfterMs ?? 0) / 1000));
  return {
    ...(retryAfterSeconds > 0 ? { "Retry-After": String(retryAfterSeconds) } : {}),
    ...(limit ? { "X-Weather-Limit": limit.dailyLimit ? "daily" : "temporary" } : {}),
    ...(caught ? { "X-Weather-Limit-Source": caught.limitSource } : {}),
  };
}

function openMeteoRetryAfterMs(value: string | null): number {
  if (!value) return 30_000;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(24 * 60 * 60_000, Math.max(1_000, seconds * 1_000));
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.min(24 * 60 * 60_000, Math.max(1_000, date - Date.now())) : 30_000;
}

function drainOpenMeteoQueue(): void {
  const pool = openMeteoPool;
  while (pool.active < OPEN_METEO_MAX_CONCURRENCY && pool.queue.length) {
    const task = pool.queue.shift()!;
    task.detach();
    const now = Date.now();
    if (pool.cooldownUntil > now) {
      task.rejectLimit(pool.cooldownUntil - now, pool.dailyLimit, "provider-cooldown");
      continue;
    }
    if (task.request) {
      if (pool.ledgerInvalid || now < pool.lastLedgerAt) {
        task.rejectLimit(60_000, false, "local-storage");
        continue;
      }
      const dayMs = OPEN_METEO_WINDOWS[2].ms;
      while (pool.dispatched.length && now - pool.dispatched[0].at >= dayMs) pool.dispatched.shift();
      const month = shanghaiMonth(now);
      const monthWeight = pool.month === month ? pool.monthWeight : 0;
      const covered = Math.min(task.reservation?.remaining ?? 0, task.request.weight);
      const delay = budgetDelay(now, pool.reserved + task.request.weight - covered);
      if (delay > 0) {
        task.rejectLimit(delay, false, "local-budget");
        continue;
      }
      const dispatched = [...pool.dispatched, { at: now, weight: task.request.weight }];
      const total = monthWeight + task.request.weight;
      if (!saveLedger(now, dispatched, month, total)) {
        task.rejectLimit(60_000, false, "local-storage");
        continue;
      }
      pool.dispatched = dispatched;
      if (task.reservation) {
        task.reservation.remaining -= covered;
        task.reservation.dispatched += task.request.weight;
      }
      pool.reserved -= covered;
      pool.month = month;
      pool.monthWeight = total;
      pool.lastLedgerAt = now;
    }
    pool.active += 1;
    void (async () => task.run())().then(task.resolve, task.reject).finally(() => {
      pool.active -= 1;
      drainOpenMeteoQueue();
    });
  }
}

export function withOpenMeteoProviderSlot<T>(
  run: () => Promise<T>,
  options: { signal?: AbortSignal | null; request?: OpenMeteoRequest; reservation?: OpenMeteoReservation } = {},
): Promise<T> {
  const { signal, request } = options;
  const limit = currentOpenMeteoRateLimit();
  const full = openMeteoPool.queue.length >= OPEN_METEO_QUEUE_LIMIT;
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (limit || full) {
    const error = limit ?? new OpenMeteoRateLimitError(1000, false, "local-queue");
    if (request) logOpenMeteoUsage(error.limitSource, request, { retryAfterMs: error.retryAfterMs });
    return Promise.reject(error);
  }
  return new Promise<T>((resolve, reject) => {
    const rejectLimit = (delay: number, daily: boolean, source: OpenMeteoLimitSource) => {
      if (request) logOpenMeteoUsage(source, request, { retryAfterMs: delay });
      reject(new OpenMeteoRateLimitError(delay, daily, source));
    };
    const remove = () => {
      const index = openMeteoPool.queue.indexOf(task);
      if (index < 0) return false;
      openMeteoPool.queue.splice(index, 1);
      task.detach();
      return true;
    };
    const abort = () => {
      if (!remove()) return;
      if (request) logOpenMeteoUsage("queue-canceled", request, {});
      reject(signal?.reason);
    };
    const timeout = setTimeout(() => {
      if (remove()) rejectLimit(1000, false, "local-queue");
    }, OPEN_METEO_QUEUE_WAIT_MS);
    const task: OpenMeteoSlot = {
      run, request, reservation: options.reservation, resolve: resolve as (value: unknown) => void, reject, rejectLimit,
      detach: () => {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
      },
    };
    openMeteoPool.queue.push(task);
    signal?.addEventListener("abort", abort, { once: true });
    drainOpenMeteoQueue();
  });
}

export async function requestOpenMeteo(url: string, init: RequestInit, attempt = 1, reservation?: OpenMeteoReservation) {
  const request = meteoRequest(url);
  const enqueuedAt = Date.now();
  return withOpenMeteoProviderSlot(async () => {
    const started = Date.now();
    let status: number | null = null;
    try {
      const response = await fetch(url, init);
      status = response.status ?? null;
      if (status === 429) {
        // Close admission before reading an asynchronously streamed reason.
        const retry = response.headers.get("Retry-After");
        noteOpenMeteoRateLimit(retry);
        const body = await response.json().catch(() => null) as { reason?: unknown } | null;
        throw noteOpenMeteoRateLimit(retry, typeof body?.reason === "string" ? body.reason : "");
      }
      // Keep the provider slot through body consumption, including a large batch.
      const data: unknown = response.ok ? await response.json() : await response.json().catch(() => null);
      return { status: response.status, ok: response.ok, data };
    } finally {
      logOpenMeteoUsage("http-attempt", request, { attempt, status, queueMs: started - enqueuedAt, latencyMs: Date.now() - started });
    }
  }, { signal: init.signal, request, reservation: attempt === 1 ? reservation : undefined });
}

export function noteOpenMeteoRateLimit(retryAfter: string | null, reason = ""): OpenMeteoRateLimitError {
  const dailyLimit = /daily.*limit|daily.*exceeded/i.test(reason);
  // Without an explicit reset timestamp, wait a full quota window rather than
  // repeatedly retrying an exhausted daily allowance every thirty seconds.
  const seconds = retryAfter?.trim() ? Number(retryAfter) : NaN;
  const resetDelay = Number.isFinite(seconds) ? seconds * 1000
    : retryAfter ? Date.parse(retryAfter) - Date.now() : NaN;
  const dailyDelay = Number.isFinite(resetDelay) && resetDelay > 0
    ? Math.min(24 * 60 * 60_000, Math.max(1000, resetDelay)) : 24 * 60 * 60_000;
  const delay = dailyLimit ? dailyDelay : openMeteoRetryAfterMs(retryAfter);
  const pool = openMeteoPool;
  const now = Date.now();
  if (pool.cooldownUntil <= now) pool.dailyLimit = false;
  if (dailyLimit) pool.dailyLimit = true;
  pool.cooldownUntil = Math.max(pool.cooldownUntil, now + delay);
  if (quotaDiskEnabled && pool.dailyLimit) {
    try {
      fs.mkdirSync(path.dirname(quotaFile!), { recursive: true });
      const temporary = quotaFile + "." + process.pid + "." + now + ".tmp";
      fs.writeFileSync(temporary, JSON.stringify({ version: 1, until: pool.cooldownUntil, dailyLimit: true }));
      fs.renameSync(temporary, quotaFile!);
    } catch { /* Persistence is optional. */ }
  }
  return new OpenMeteoRateLimitError(pool.cooldownUntil - now, pool.dailyLimit, "upstream-429");
}
