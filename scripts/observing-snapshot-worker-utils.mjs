import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const RECEIPT_DAYS = 14;
const SOURCE_FRESH_MS = 30 * 60_000;

function validTimestamp(value) {
  if (typeof value !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) || !Number.isFinite(Date.parse(value))) return null;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T/i.exec(value);
  if (!parts) return null;
  const [, year, month, day] = parts.map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? value : null;
}

function sourceFreshness(value, now) {
  const timestamp = validTimestamp(value);
  if (!timestamp) return "unknown";
  const age = now - Date.parse(timestamp);
  if (age < -5 * 60_000) return "unknown";
  return age > SOURCE_FRESH_MS ? "expired" : "fresh";
}

export function cacheStatus(value) {
  return typeof value === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(value) ? value : null;
}

export function topicPayloadHealthy(payload, date, model, product = "fireglow", now = Date.now()) {
  if (payload?.date !== date || payload?.model !== model || payload?.stale !== false
    || payload?.refreshError || payload?.provenance?.version !== 1) return false;
  const groups = payload.provenance.sourcesBySite;
  if (!groups || typeof groups !== "object" || Array.isArray(groups)) return false;
  const values = Object.values(groups);
  if (values.some((group) => !Array.isArray(group))) return false;
  const sources = values.flat();
  const required = product === "cloudsea" ? ["surface", "pressure"] : ["surface"];
  const hasCompleteSite = values.some((group) => required.every((dataset) =>
    group.some((source) => source?.dataset === dataset)));
  return hasCompleteSite && sources.every((source) => source?.provider === "Open-Meteo"
    && source?.model === model && ["surface", "pressure"].includes(source?.dataset)
    && sourceFreshness(source?.sourceFetchedAt, now) === "fresh");
}

export function topicReceipt(product, requestedDate, requestedModel, response, payload, expectedIds = null, now = Date.now()) {
  const identityMatches = payload?.date === requestedDate && payload?.model === requestedModel;
  const groups = identityMatches && payload?.provenance?.version === 1 && payload.provenance.sourcesBySite
    && typeof payload.provenance.sourcesBySite === "object" ? payload.provenance.sourcesBySite : {};
  const siteIds = new Set([
    ...Object.keys(groups),
    ...(identityMatches && payload?.sites && typeof payload.sites === "object" ? Object.keys(payload.sites) : []),
    ...(expectedIds ?? []),
  ]);
  const sites = Object.fromEntries([...siteIds].map((id) => {
    const sources = Array.isArray(groups[id]) ? groups[id] : [];
    const requiredDatasets = product === "cloudsea" ? ["surface", "pressure"] : ["surface"];
    const sourceStatus = requiredDatasets.every((dataset) => sources.some((source) =>
      source?.dataset === dataset && source?.provider === "Open-Meteo" && source?.model === requestedModel
      && validTimestamp(source?.sourceFetchedAt))) ? "present" : "unknown";
    const requiredSources = sources.filter((source) => requiredDatasets.includes(source?.dataset)
      && source?.provider === "Open-Meteo" && source?.model === requestedModel);
    const freshness = requiredSources.map((source) => sourceFreshness(source.sourceFetchedAt, now));
    return [id, {
      siteEntryPresent: identityMatches && payload?.sites && typeof payload.sites === "object"
        ? Object.hasOwn(payload.sites, id) : null,
      sourceStatus,
      sourceFreshness: sourceStatus !== "present" || freshness.includes("unknown") ? "unknown"
        : freshness.includes("expired") ? "expired" : "fresh",
      sources: sources.map((source) => ({
        dataset: ["surface", "pressure"].includes(source?.dataset) ? source.dataset : null,
        provider: source?.provider === "Open-Meteo" ? source.provider : null,
        model: source?.model === requestedModel ? source.model : null,
        sourceFetchedAt: source?.provider === "Open-Meteo" && source?.model === requestedModel
          ? validTimestamp(source.sourceFetchedAt) : null,
        providerRunAt: source?.provider === "Open-Meteo" && source?.model === requestedModel
          ? validTimestamp(source.providerRunAt) : null,
      })),
    }];
  }));
  return {
    product, requestedDate, requestedModel, catalogStatus: expectedIds ? "verified" : "unknown",
    sourceCompleteness: !expectedIds ? "unknown" : expectedIds.every((id) => sites[id]?.sourceStatus === "present")
      ? "complete" : expectedIds.some((id) => sites[id]?.sourceStatus === "present") ? "partial" : "unknown",
    httpStatus: response?.status ?? null,
    cacheStatus: cacheStatus(response?.headers?.get(`X-${product === "fireglow" ? "Fireglow" : "Cloudsea"}-Cache`)),
    responseDate: identityMatches ? payload.date : null,
    responseModel: identityMatches ? payload.model : null,
    generatedAt: identityMatches ? validTimestamp(payload.generatedAt) : null,
    servedAt: identityMatches ? validTimestamp(payload.transport?.servedAt) : null,
    responseStale: identityMatches && typeof payload.stale === "boolean" ? payload.stale : null,
    sites,
  };
}

function isWorkerReceipt(path) {
  if (!lstatSync(path).isFile()) return false;
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(1024);
    const first = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8");
    return first.startsWith('{"schemaVersion":1,"writer":"star-weather-snapshot-worker",')
      || first.startsWith('{"schemaVersion":1,"writer":"star-weather-snapshot-worker"}');
  } finally {
    closeSync(fd);
  }
}

function needsLineBreak(path) {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    if (!size) return false;
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 10;
  } finally {
    closeSync(fd);
  }
}

export function appendWorkerReceipt(snapshotDir, entry) {
  if (!snapshotDir) throw new Error("OBSERVING_SNAPSHOT_DIR is not configured");
  const dir = join(snapshotDir, "worker-receipts");
  const day = new Date().toISOString().slice(0, 10);
  mkdirSync(dir, { recursive: true });
  const current = join(dir, `natural-worker-${day}.jsonl`);
  const exists = existsSync(current);
  if (exists && !isWorkerReceipt(current)) throw new Error("receipt path belongs to another file");
  const receipt = Object.assign({ schemaVersion: 1, writer: "star-weather-snapshot-worker" }, entry, {
    schemaVersion: 1, writer: "star-weather-snapshot-worker",
  });
  appendFileSync(current, `${exists && needsLineBreak(current) ? "\n" : ""}${JSON.stringify(receipt)}\n`, "utf8");
  try {
    const files = readdirSync(dir).filter((name) => {
      if (!/^natural-worker-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) return false;
      return isWorkerReceipt(join(dir, name));
    }).sort();
    for (const file of files.slice(0, -RECEIPT_DAYS)) unlinkSync(join(dir, file));
    return true;
  } catch {
    return false;
  }
}

export function resolveSnapshotModel(model) {
  return ["best_match", "icon", "gfs", "aifs"].includes(model) ? model : "best_match";
}

export function snapshotHealth(payload, expectedModel, expectedDate, now = Date.now()) {
  const hasSourceFetchedAt =
    typeof payload?.sourceFetchedAt === "string" &&
    Number.isFinite(Date.parse(payload.sourceFetchedAt)) &&
    /(?:Z|[+-]\d{2}:\d{2})$/.test(payload.sourceFetchedAt);
  const stale =
    payload?.stale !== false ||
    payload?.integrityVersion !== "weather-integrity-v3" ||
    !hasSourceFetchedAt ||
    sourceFreshness(payload?.sourceFetchedAt, now) !== "fresh" ||
    (expectedModel !== undefined && payload?.model !== expectedModel) ||
    (expectedDate !== undefined && payload?.date !== expectedDate);
  return {
    stale,
    logLabel: stale ? "stale" : "fresh",
    shouldPrewarm: !stale,
  };
}

export function retryAfterDelay(value, now = Date.now()) {
  if (!value?.trim()) return 0;
  const seconds = Number(value);
  const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(delay) ? Math.max(0, Math.min(24 * 60 * 60_000, delay)) : 0;
}


/** Shanghai early-morning hours belong to the previous observing night. */
export function observingContext(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const calendarDate = `${values.year}-${values.month}-${values.day}`;
  let date = calendarDate;
  if (Number(values.hour) <= 5) {
    const previous = new Date(`${calendarDate}T12:00:00Z`);
    previous.setUTCDate(previous.getUTCDate() - 1);
    date = previous.toISOString().slice(0, 10);
  }
  return { date, calendarDate, time: `${calendarDate}T${values.hour}:00` };
}

// Queue short, local reservations only. Provider and storage limits stay terminal.
export function cloudBudgetWait(response, attempt, now = Date.now()) {
  if (attempt >= 2 || ![200, 429].includes(response.status) ||
      response.headers.get("X-Weather-Limit-Source") !== "local-budget" ||
      response.headers.has("X-Weather-Limit")) return 0;
  const ms = retryAfterDelay(response.headers.get("Retry-After"), now);
  return ms > 0 && ms <= 60_000 ? ms : 0;
}

export function cloudTargets(day, count) {
  return (count === 3 ? [1, 2, 0] : [0]).map(offset => {
    const d = new Date(day + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  });
}
