import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import {
  appendWorkerReceipt, cacheStatus, cloudBudgetWait, cloudTargets, observingContext, resolveSnapshotModel,
  retryAfterDelay, snapshotHealth, topicPayloadHealthy, topicReceipt,
} from "./observing-snapshot-worker-utils.mjs";

const baseUrl = (
  process.env.SNAPSHOT_BASE_URL || "http://127.0.0.1:3000"
).replace(/\/$/, "");

function boundedNumber(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(parsed)));
}

const intervalMs = boundedNumber(
  process.env.SNAPSHOT_INTERVAL_MS,
  3 * 60 * 60 * 1000, // 3 hours (weather models only update every 6 hours)
  60_000,
  24 * 60 * 60 * 1000,
);
const requestTimeoutMs = boundedNumber(
  process.env.SNAPSHOT_WORKER_REQUEST_TIMEOUT_MS,
  150_000,
  10_000,
  5 * 60_000,
);
const daysValue = Number(process.env.SNAPSHOT_DAYS);
const days = [1, 3, 5, 7].includes(daysValue) ? daysValue : 3;
// Extra GFS pressure dates are opt-in because each date consumes a full reservation.
const cloudDays = process.env.SNAPSHOT_CLOUDSEA_DAYS === "3" ? 3 : 1;
const model = resolveSnapshotModel(process.env.SNAPSHOT_MODEL);

let stopped = false;
let timer = null;
let activeController = null;
let lastErrorWasRateLimit = false;
let lastRefreshWasStale = false;
let providerRetryUntil = 0;
let receiptWriteFailed = false;
const workerBuildRevision = /^[a-f0-9]{7,64}$/i.test(process.env.NEXT_PUBLIC_BUILD_REVISION ?? "")
  ? process.env.NEXT_PUBLIC_BUILD_REVISION : null;

function record(entry) {
  try {
    const appBuildRevision = entry.buildRevision ?? null;
    const revisionMatch = appBuildRevision && workerBuildRevision
      ? appBuildRevision.toLowerCase() === workerBuildRevision.toLowerCase() ? "match" : "mismatch"
      : "unknown";
    const retained = appendWorkerReceipt(process.env.OBSERVING_SNAPSHOT_DIR, {
      recordedAt: new Date().toISOString(), ...entry, appBuildRevision, workerBuildRevision, revisionMatch,
    });
    if (!retained) console.error("[snapshot-worker] receipt retention failed");
  } catch {
    receiptWriteFailed = true;
    console.error("[snapshot-worker] receipt_write_failed");
  }
}

async function siteCatalog(buildRevision) {
  if (!buildRevision) return null;
  try {
    const response = await fetch(`${baseUrl}/api/acceptance-capabilities`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    const payload = await response.json();
    const catalog = payload?.siteCatalog;
    const valid = (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= 5000
      && ids.every((id) => typeof id === "string" && /^[a-z0-9][a-z0-9-]{0,100}$/.test(id))
      && new Set(ids).size === ids.length;
    return response.ok && payload?.app === "star-weather-planner" && payload.buildRevision === buildRevision
      && payload.cacheOnlyVersion === 1 && catalog?.version === 1 && valid(catalog.fireglow) && valid(catalog.cloudsea)
      ? { fireglow: catalog.fireglow, cloudsea: catalog.cloudsea } : null;
  } catch {
    return null;
  }
}

async function runningBuildRevision() {
  try {
    const response = await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
    const health = await response.json();
    return response.ok && health?.app === "star-weather-planner" && typeof health.buildRevision === "string"
      && /^[a-f0-9]{7,64}$/i.test(health.buildRevision) ? health.buildRevision : null;
  } catch {
    return null;
  }
}

function topicSkipReason() {
  if (stopped) return "stopped";
  if (lastErrorWasRateLimit || providerRetryUntil > Date.now()) return "provider-cooldown";
  if (lastRefreshWasStale) return "provider-stale";
  return null;
}

function errorLabel(error, limited) {
  if (activeController?.signal.aborted || (error instanceof Error && /aborted|timeout/i.test(error.message))) return "request timeout";
  return limited ? "rate limited" : "request failed";
}

async function refresh(runId, buildRevision) {
  lastRefreshWasStale = false;
  lastErrorWasRateLimit = false;
  const { date, time } = observingContext();
  const params = new URLSearchParams({
    date,
    days: String(days),
    coverage: "outlook",
    model,
    time,
    refresh: "1",
  });
  activeController = new AbortController();
  const timeout = setTimeout(
    () => activeController?.abort(),
    requestTimeoutMs,
  );
  let recorded = false;
  try {
    const response = await fetch(
      `${baseUrl}/api/observing/snapshot?${params.toString()}`,
      {
        signal: activeController.signal,
        cache: "no-store",
        headers: {
          Accept: "application/json",
          "User-Agent": "star-weather-snapshot-worker/0.3.1",
        },
      },
    );
    const payload = await response.json().catch(() => null);
    const health = snapshotHealth(payload, model, date);
    const identityMatches = payload?.model === model && payload?.date === date;
    record({
      runId, buildRevision, event: "product", product: "observing", requestedDate: date, requestedModel: model, requestedDays: days,
      httpStatus: response.status, cacheStatus: cacheStatus(response.headers.get("X-Observation-Cache")),
      sourceFetchedAt: identityMatches && typeof payload?.sourceFetchedAt === "string"
        && /(?:Z|[+-]\d{2}:\d{2})$/.test(payload.sourceFetchedAt)
        && Number.isFinite(Date.parse(payload.sourceFetchedAt)) ? payload.sourceFetchedAt : null,
      responseStale: identityMatches && typeof payload?.stale === "boolean" ? payload.stale : null,
      health: health.logLabel,
    });
    recorded = true;
    providerRetryUntil = Math.max(providerRetryUntil, Date.now() + retryAfterDelay(response.headers.get("Retry-After")));
    if (response.status === 429) lastErrorWasRateLimit = true;
    if (!response.ok) {
      throw new Error(payload?.error || `HTTP ${response.status}`);
    }
    lastRefreshWasStale = health.stale;
    lastErrorWasRateLimit = false;
    console.log(`[snapshot-worker] observing ${date} ${model} ${params.get("time")} ${health.logLabel}`);
  } catch (error) {
    if (!recorded) record({ runId, buildRevision, event: "product", product: "observing", requestedDate: date, requestedModel: model, httpStatus: null, cacheStatus: null, sourceFetchedAt: null, responseStale: null, health: "unknown", error: "request-failed" });
    lastRefreshWasStale = true;
    const errText = error instanceof Error ? error.message : String(error);
    lastErrorWasRateLimit = lastErrorWasRateLimit || /429|limit exceeded|每日额度|限流/i.test(errText);
    console.error(`[snapshot-worker] refresh failed: ${errorLabel(error, lastErrorWasRateLimit)}`);
  } finally {
    clearTimeout(timeout);
    activeController = null;
  }
}

// Pre-warm today/+1/+2 fireglow snapshots so evening page loads hit memory
// instead of a cold 257-point upstream fan-out. Serial and non-fatal: a
// failed date must never block the observing snapshot or the other dates.
async function prewarmFireglow(runId, buildRevision, catalog) {
  const { calendarDate: date } = observingContext();
  for (let offset = 0; offset < 3; offset += 1) {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() + offset);
    const target = value.toISOString().slice(0, 10);
    const skipped = topicSkipReason();
    if (skipped) {
      record({ runId, buildRevision, event: "product", ...topicReceipt("fireglow", target, model, null, null, catalog?.fireglow), skipped });
      continue;
    }
    const params = new URLSearchParams({
      date: target,
      model,
    });
    activeController = new AbortController();
    const timeout = setTimeout(
      () => activeController?.abort(),
      requestTimeoutMs,
    );
    let recorded = false;
    try {
      const response = await fetch(
        `${baseUrl}/api/fireglow/snapshot?${params.toString()}`,
        {
          signal: activeController.signal,
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "User-Agent": "star-weather-snapshot-worker/0.3.1",
          },
        },
      );
      const payload = await response.json().catch(() => null);
      const receipt = topicReceipt("fireglow", target, model, response, payload, catalog?.fireglow);
      record({ runId, buildRevision, event: "product", ...receipt });
      recorded = true;
      providerRetryUntil = Math.max(providerRetryUntil, Date.now() + retryAfterDelay(response.headers.get("Retry-After")));
      if (response.status === 429) lastErrorWasRateLimit = true;
      if (!response.ok) {
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      if (!topicPayloadHealthy(payload, target, model, "fireglow")) lastRefreshWasStale = true;
      console.log(
        `[snapshot-worker] fireglow ${target} ${model} ${lastRefreshWasStale ? "stale" : receipt.sourceCompleteness}`,
      );
    } catch (error) {
      if (!recorded) record({ runId, buildRevision, event: "product", ...topicReceipt("fireglow", target, model, null, null, catalog?.fireglow), error: "request-failed" });
      if (!lastErrorWasRateLimit) lastRefreshWasStale = true;
      console.error(`[snapshot-worker] fireglow ${target} failed: ${errorLabel(error, lastErrorWasRateLimit)}`);
    } finally {
      clearTimeout(timeout);
      activeController = null;
    }
  }
}

async function prewarmTopic(runId, buildRevision, catalog, product, date, targetModel, batchDay) {
  const skipped = topicSkipReason();
  if (skipped) {
    record({ runId, buildRevision, event: "product", ...topicReceipt(product, date, targetModel, null, null, catalog?.[product]), skipped });
    return;
  }
  const params = new URLSearchParams({ date, model: targetModel });
  if (batchDay) params.set("batch_day", batchDay);
  activeController = new AbortController();
  const { signal } = activeController;
  try {
    let response, payload;
    for (let attempt = 0; ; attempt++) {
      if (batchDay && observingContext().calendarDate !== batchDay) {
        record({ runId, buildRevision, event: "product", ...topicReceipt(product, date, targetModel, null, null, catalog?.[product]), skipped: "day-changed" });
        return;
      }
      response = await fetch(`${baseUrl}/api/${product}/snapshot?${params}`, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]),
        cache: "no-store",
        headers: { Accept: "application/json", "User-Agent": "star-weather-snapshot-worker/0.3.1" },
      });
      payload = await response.json().catch(() => null);
      const waitMs = batchDay ? cloudBudgetWait(response, attempt) : 0;
      if (!waitMs) break;
      record({ runId, buildRevision, event: "budget-wait", product, requestedDate: date, waitMs, attempt: attempt + 1, httpStatus: response.status, limitSource: "local-budget" });
      await sleep(waitMs, undefined, { signal });
    }
    const retryMs = retryAfterDelay(response.headers.get("Retry-After"));
    providerRetryUntil = Math.max(providerRetryUntil, Date.now() + retryMs);
    if (response.status === 429) lastErrorWasRateLimit = true;
    const source = response.headers.get("X-Weather-Limit-Source");
    const limitSource = ["local-budget", "local-storage", "local-queue", "provider-cooldown", "upstream-429"].includes(source) ? source : null;
    const pressureFull17 = product === "cloudsea" && Number.isInteger(payload?.pressureFull17?.completeSites)
      ? payload.pressureFull17.completeSites : null;
    record({ runId, buildRevision, event: "product", ...topicReceipt(product, date, targetModel, response, payload, catalog?.[product]), retryMs, limitSource, pressureFull17 });
    // A valid, freshly delivered GFS batch can still have invalid pressure cells.
    // Keep that warning in the response. It must not cancel independent dates.
    const partialPressure = product === "cloudsea" && response.ok && !retryMs && !source &&
      !response.headers.has("X-Weather-Limit") && !payload?.coverageFallback &&
      ["degraded", "degraded-disk"].includes(response.headers.get("X-Cloudsea-Cache")) &&
      payload?.surface?.availableSites === 54 && payload?.pressure?.receivedSites > 0 &&
      payload.pressure.receiptCountsVerified === true &&
      (payload.pressure.partialSites > 0 || payload.pressure.receivedSites < 54) &&
      Object.values(payload.inputFailures?.pressure ?? {}).every(code => code === "unknown") &&
      topicPayloadHealthy({ ...payload, refreshError: undefined }, date, targetModel, product);
    if (!partialPressure && (!response.ok || !topicPayloadHealthy(payload, date, targetModel, product))) lastRefreshWasStale = true;
    console.log(`[snapshot-worker] ${product} ${date} ${targetModel} HTTP ${response.status}`);
  } catch (error) {
    lastRefreshWasStale = true;
    record({ runId, buildRevision, event: "product", ...topicReceipt(product, date, targetModel, null, null, catalog?.[product]), error: "request-failed" });
    console.error(`[snapshot-worker] ${product} ${date} failed: ${errorLabel(error, lastErrorWasRateLimit)}`);
  } finally {
    activeController = null;
  }
}

async function runLoop() {
  if (stopped) return;
  const runId = randomUUID();
  const { calendarDate } = observingContext();
  receiptWriteFailed = false;
  const buildRevision = await runningBuildRevision();
  const catalog = await siteCatalog(buildRevision);
  record({ runId, buildRevision, event: "start", startedAt: new Date().toISOString(), catalogStatus: catalog ? "verified" : "unknown" });
  if (!stopped) await refresh(runId, buildRevision);
  if (!stopped && !lastErrorWasRateLimit && !lastRefreshWasStale) {
    await prewarmFireglow(runId, buildRevision, catalog);
    if (model !== "best_match") await prewarmTopic(runId, buildRevision, catalog, "fireglow", calendarDate, "best_match");
    for (const date of cloudTargets(calendarDate, cloudDays)) {
      await prewarmTopic(runId, buildRevision, catalog, "cloudsea", date, "gfs", calendarDate);
    }
  } else {
    for (const [product, targetModel] of [["fireglow", "best_match"], ["cloudsea", "gfs"]]) {
      record({ runId, buildRevision, event: "product", ...topicReceipt(product, calendarDate, targetModel, null, null, catalog?.[product]), skipped: "observing-unavailable-or-stopped" });
    }
  }
  record({ runId, buildRevision, event: "end", endedAt: new Date().toISOString(), stopped, rateLimited: lastErrorWasRateLimit, receiptPersisted: !receiptWriteFailed });
  if (!stopped) {
    const nextWait = lastErrorWasRateLimit || lastRefreshWasStale
      ? Math.max(intervalMs, 2 * 60 * 60 * 1000)
      : intervalMs;
    timer = setTimeout(runLoop, Math.max(nextWait, providerRetryUntil - Date.now()));
  }
}

function stop() {
  stopped = true;
  if (timer) clearTimeout(timer);
  activeController?.abort();
}

process.once("SIGTERM", stop);
process.once("SIGINT", stop);

await runLoop();
