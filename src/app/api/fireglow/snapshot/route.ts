import { snapshotTransport } from "@/lib/snapshotProvenance";
import { currentOpenMeteoRateLimit, OpenMeteoRateLimitError, openMeteoRateLimitHeaders } from "@/lib/forecast";
import { DEFAULT_FORECAST_MODEL } from "@/lib/forecastPolicy";
import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getShanghaiDate } from "@/data/observingSites/catalog";
import { buildFireGlowSnapshot, FIRE_GLOW_SCORE_VERSION } from "@/lib/fireglow";
import { countFireGlowDataSites } from "@/lib/fireglowWindowStatus";
import { FIRE_GLOW_FRESH_MS, FIRE_GLOW_RENEW_MS, FIRE_GLOW_REFRESH_COOLDOWN_MS, fireGlowSourceAgeMs } from "@/lib/fireglowQuality";
import { PROVIDER_VALIDATION_VERSION } from "@/lib/providerWeatherIntegrity";
import type { FireGlowSnapshot } from "@/lib/fireglow";
import {
  fetchFireGlowWeather,
  isFinderDateAllowed,
} from "@/lib/stargazingFinderWeather";
import type { ForecastModel } from "@/lib/types";

export const dynamic = "force-dynamic";
function snapshotJson(value: unknown, init?: ResponseInit) {
  if (value && typeof value === "object" && "sites" in value && "generatedAt" in value) {
    const snapshot = value as FireGlowSnapshot;
    const sourceAgeMs = fireGlowSourceAgeMs(snapshot.provenance);
    const sourceExpired = !Number.isFinite(sourceAgeMs) || sourceAgeMs > TTL_MS;
    const stale = Boolean(snapshot.stale) || sourceExpired;
    const quality = snapshot.sourceQuality;
    // Fallbacks are snapshot-wide. A pre-existing, unexplained stale flag must
    // never become site-scoped merely because a source also happens to be old.
    const staleScope = snapshot.refreshError || quality?.staleScope === "snapshot" || (snapshot.stale && quality?.staleScope !== "site")
      ? "snapshot" : sourceExpired ? "site" : quality?.staleScope;
    return NextResponse.json(snapshotTransport({
      ...snapshot,
      stale,
      ...(quality?.version === 1 ? { sourceQuality: { ...quality, staleScope: staleScope ?? "snapshot" } } : {}),
    }), init);
  }
  return NextResponse.json(value, init);
}


const VALID_MODELS = new Set<ForecastModel>(["best_match", "icon", "gfs", "aifs"]);
const TTL_MS = FIRE_GLOW_FRESH_MS;
const TIMEOUT_MS = 120_000;
/** Forced refreshes per date|model are throttled so page retries and the
 * worker cannot stampede the upstream quota. */
const RETENTION_MS = 6 * 60 * 60_000;

// Compare input coverage, not just the number of sites with a positive forecast.
// A real low score from a complete observation must not be replaced by an old high.
function lostSourceSites(previous: FireGlowSnapshot | null | undefined, incoming: FireGlowSnapshot) {
  const before = previous?.sourceQuality?.bySite;
  const after = incoming.sourceQuality?.bySite;
  if (!before || !after) return false;
  return Object.entries(before).some(([id, record]) =>
    (record?.status === "available" || record?.status === "stale") &&
    after[id]?.status !== "available" && after[id]?.status !== "stale");
}

// This path is intentionally runtime-configurable because production mounts a
// persistent volume at OBSERVING_SNAPSHOT_DIR. The turbopackIgnore annotations
// below prevent build-time tracing from treating that runtime path as a reason
// to include the whole repository in the server output.
const SNAPSHOT_DIRECTORY =
  process.env.OBSERVING_SNAPSHOT_DIR ??
  path.join(process.cwd(), "data", "snapshots");

function fireglowDiskPath(date: string, model: string): string {
  return path.join(SNAPSHOT_DIRECTORY, `fireglow-source-v2-${date}-${model}.json`);
}

function saveFireglowToDisk(date: string, model: string, snapshot: FireGlowSnapshot) {
  if (process.env.NODE_ENV === "test") return;
  try {
    const newCount = countFireGlowDataSites(snapshot);
    if (newCount === 0) return;
    const existing = readUsableFireglowDiskSnapshot(date, model);
    const existingCount = countFireGlowDataSites(existing);

    // Snapshot armor: never overwrite valid disk snapshot with degraded/empty 429 results
    if (lostSourceSites(existing, snapshot) || (existingCount > 0 && newCount < existingCount * 0.7)) {
      return;
    }

    if (!fs.existsSync(/*turbopackIgnore: true*/ SNAPSHOT_DIRECTORY)) {
      fs.mkdirSync(/*turbopackIgnore: true*/ SNAPSHOT_DIRECTORY, { recursive: true });
    }
    const finalPath = fireglowDiskPath(date, model);
    const tempPath = `${finalPath}.tmp.${Date.now()}`;
    fs.writeFileSync(/*turbopackIgnore: true*/ tempPath, JSON.stringify(snapshot), "utf-8");
    fs.renameSync(
      /*turbopackIgnore: true*/ tempPath,
      /*turbopackIgnore: true*/ finalPath,
    );
  } catch {
    // Ignore error
  }
}

function readFireglowFromDisk(date: string, model: string): FireGlowSnapshot | null {
  if (process.env.NODE_ENV === "test") return null;
  try {
    const currentPath = fireglowDiskPath(date, model);
    const legacyPath = path.join(SNAPSHOT_DIRECTORY, `fireglow-snapshot-${date}-${model}.json`);
    const filePath = fs.existsSync(/*turbopackIgnore: true*/ currentPath) ? currentPath : legacyPath;
    if (!fs.existsSync(/*turbopackIgnore: true*/ filePath)) return null;
    const content = fs.readFileSync(/*turbopackIgnore: true*/ filePath, "utf-8");
    const snapshot = JSON.parse(content) as FireGlowSnapshot;
    return snapshot?.date === date && snapshot.model === model &&
      snapshot.scoreModelVersion === FIRE_GLOW_SCORE_VERSION && snapshot.providerValidationVersion === PROVIDER_VALIDATION_VERSION &&
      snapshot.sites && typeof snapshot.sites === "object" ? snapshot : null;
  } catch {
    return null;
  }
}

function fireglowSnapshotAgeMs(snapshot: FireGlowSnapshot): number {
  const generatedAt = Date.parse(snapshot.generatedAt);
  if (!Number.isFinite(generatedAt)) return Number.POSITIVE_INFINITY;
  return Math.max(0, Date.now() - generatedAt, fireGlowSourceAgeMs(snapshot.provenance));
}

function readUsableFireglowDiskSnapshot(date: string, model: string): FireGlowSnapshot | null {
  const snapshot = readFireglowFromDisk(date, model);
  return snapshot && countFireGlowDataSites(snapshot) > 0 && fireglowSnapshotAgeMs(snapshot) <= RETENTION_MS
    ? snapshot
    : null;
}

const cache = new Map<string, { snapshot: FireGlowSnapshot; at: number }>();
const inFlight = new Map<string, { manual: boolean; promise: Promise<FireGlowSnapshot> }>();
const lastForceAt = new Map<string, number>();
const CACHE_MAX_ENTRIES = 32;

function rememberSnapshot(key: string, date: string, model: string, snapshot: FireGlowSnapshot) {
  const newCount = countFireGlowDataSites(snapshot);
  if (newCount === 0) return;
  const existingMemory = cache.get(key)?.snapshot;
  const existingCount = countFireGlowDataSites(existingMemory);

  // Keep existing memory snapshot if new one is mostly empty
  if (lostSourceSites(existingMemory, snapshot) || (existingCount > 0 && newCount < existingCount * 0.7)) {
    return;
  }

  cache.set(key, { snapshot, at: Date.now() });
  saveFireglowToDisk(date, model, snapshot);
  // Insertion-ordered map: drop the oldest entries past the cap.
  while (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const date = params.get("date") ?? getShanghaiDate();
  const model = (params.get("model") ?? DEFAULT_FORECAST_MODEL) as ForecastModel;
  const forceRefresh = params.get("refresh") === "1";

  if (!isFinderDateAllowed(date) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return snapshotJson(
      { error: "date 必须是当前日期附近的合法日期" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!VALID_MODELS.has(model)) {
    return snapshotJson(
      { error: "model 必须是 best_match、icon、gfs 或 aifs" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const key = `source-v2|${date}|${model}`;
  const inMemory = cache.get(key);
  if (inMemory && fireglowSnapshotAgeMs(inMemory.snapshot) > RETENTION_MS) cache.delete(key);
  const diskCached = readUsableFireglowDiskSnapshot(date, model);
  if (params.get("cache_only") === "1") {
    const retained = cache.get(key)?.snapshot ?? diskCached;
    if (!retained) return snapshotJson({ error: "cache-only-miss" }, { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "60", "X-Fireglow-Cache": "cache-only-miss" } });
    return snapshotJson(retained, { headers: { "Cache-Control": "no-store", "X-Fireglow-Cache": "cache-only" } });
  }
  const pending = inFlight.get(key);
  if (forceRefresh && !pending?.manual) {
    const last = lastForceAt.get(key) ?? 0;
    const elapsed = Date.now() - last;
    if (elapsed < FIRE_GLOW_REFRESH_COOLDOWN_MS) {
      const localRetryAfterSeconds = Math.ceil(
        (FIRE_GLOW_REFRESH_COOLDOWN_MS - elapsed) / 1000,
      );
      const cached = cache.get(key);
      const cooldownFallback = cached?.snapshot ?? diskCached;
      if (cooldownFallback) {
        return snapshotJson(
          { ...cooldownFallback, stale: true, refreshError: "强制刷新冷却中" },
          {
            headers: {
              "Cache-Control": "no-store",
              "X-Fireglow-Cache": "refresh-cooldown",
              ...openMeteoRateLimitHeaders(localRetryAfterSeconds),
              "X-Weather-Limit-Source": "local-refresh",
            },
          },
        );
      }
      return snapshotJson(
        { error: "火烧云强制刷新处于冷却保护，请稍后重试" },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            "X-Fireglow-Cache": "refresh-cooldown",
            ...openMeteoRateLimitHeaders(localRetryAfterSeconds),
            "X-Weather-Limit-Source": "local-refresh",
          },
        },
      );
    } else {
      lastForceAt.set(key, Date.now());
    }
  }

  const cached = cache.get(key);
  if (cached && fireglowSnapshotAgeMs(cached.snapshot) < FIRE_GLOW_RENEW_MS && !forceRefresh) {
    return snapshotJson(cached.snapshot, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600",
        "X-Fireglow-Cache": "memory",
      },
    });
  }

  if (!cached && diskCached && !forceRefresh && fireglowSnapshotAgeMs(diskCached) < FIRE_GLOW_RENEW_MS) {
    const ageMs = fireglowSnapshotAgeMs(diskCached);
    cache.set(key, { snapshot: diskCached, at: Date.now() - ageMs });
    return snapshotJson(diskCached, {
      headers: {
        "Cache-Control": "public, max-age=0, s-maxage=300, stale-while-revalidate=600",
        "X-Fireglow-Cache": "disk",
      },
    });
  }

  let activeTask = forceRefresh && !pending?.manual ? undefined : pending?.promise;
  if (!activeTask) {
    activeTask = (async () => {
      // A normal read may be satisfied by an old raw cache. Never present
      // it as the user's refresh or race its write with the newer result.
      if (pending) await pending.promise.catch(() => undefined);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const weather = await fetchFireGlowWeather(date, controller.signal, Boolean(forceRefresh), model);
        const weatherByDate = { [date]: weather.data };
        const snapshot = {
          ...buildFireGlowSnapshot(date, model, weatherByDate),
          scoreModelVersion: FIRE_GLOW_SCORE_VERSION,
          providerValidationVersion: PROVIDER_VALIDATION_VERSION,
        };
        if (countFireGlowDataSites(snapshot) === 0) {
          const providerError = Object.values(weather.data)
            .map((record) => record.error)
            .find((message): message is string => Boolean(message));
          throw new Error(providerError ?? "上游未返回有效火烧云评分");
        }
        return snapshot;
      } finally {
        clearTimeout(timeout);
      }
    })();
    inFlight.set(key, { manual: forceRefresh, promise: activeTask });
    activeTask.finally(() => {
      if (inFlight.get(key)?.promise === activeTask) inFlight.delete(key);
    }).catch(() => undefined);
  }

  try {
    const snapshot = await activeTask;
    const newCount = countFireGlowDataSites(snapshot);
    const memoryFallback = cache.get(key)?.snapshot;
    const latestDisk = readUsableFireglowDiskSnapshot(date, model);
    const diskFallback =
      memoryFallback && countFireGlowDataSites(memoryFallback) > 0
        ? memoryFallback
        : diskCached ?? latestDisk;
    const diskCount = countFireGlowDataSites(diskFallback);

    if (newCount === 0) {
      if (diskCount > 0) {
        return snapshotJson(
          {
            ...diskFallback!,
            stale: true,
            refreshError: "上游未返回有效火烧云评分，已保留最近成功快照",
          },
          {
            headers: {
              "Cache-Control": "no-store",
              ...openMeteoRateLimitHeaders(),
              "X-Fireglow-Cache": "empty-protected-fallback",
            },
          },
        );
      }
      const limit = currentOpenMeteoRateLimit();
      if (limit) return snapshotJson({ error: limit.message }, { status: 429, headers: { "Cache-Control": "no-store", ...openMeteoRateLimitHeaders() } });
      return snapshotJson(
        { error: "上游未返回有效火烧云评分，请稍后重试" },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }

    if (forceRefresh && snapshot.stale && diskFallback && diskCount > 0) {
      return snapshotJson({ ...diskFallback, stale: true, refreshError: "部分原始天气更新失败，保留最近成功快照" }, {
        headers: { "Cache-Control": "no-store", "X-Fireglow-Cache": "stale-fallback", ...openMeteoRateLimitHeaders() },
      });
    }

    if (lostSourceSites(diskFallback, snapshot) || (diskCount > 0 && newCount < diskCount * 0.7)) {
      return snapshotJson(
        {
          ...diskFallback!,
          stale: true,
          refreshError: "上游限流或响应不足，已保留有效离线快照",
        },
        {
          headers: {
            "Cache-Control": "no-store",
              ...openMeteoRateLimitHeaders(),
            "X-Fireglow-Cache": "disk-protected-fallback",
          },
        },
      );
    }

    rememberSnapshot(key, date, model, snapshot);
    return snapshotJson(snapshot, {
      headers: {
        "Cache-Control": forceRefresh || snapshot.stale ? "no-store" : "public, max-age=0, s-maxage=300, stale-while-revalidate=600",
        "X-Fireglow-Cache": snapshot.stale ? "degraded" : forceRefresh ? "forced-fresh" : "fresh",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "火烧云上游请求失败";
    const caught = error instanceof OpenMeteoRateLimitError ? error : undefined;
    const fallback = cache.get(key)?.snapshot ?? diskCached;
    if (fallback) {
      const timedOut =
        error instanceof Error &&
        (error.name === "AbortError" || /aborted|timeout|超时/i.test(error.message));
      return snapshotJson(
        {
          ...fallback,
          stale: true,
          refreshError: timedOut
            ? "强制刷新超时，展示最近成功快照"
            : `强制刷新失败：${message}；展示最近成功快照`,
        },
        {
          headers: {
            "Cache-Control": "no-store",
            ...openMeteoRateLimitHeaders(null, caught),
            "X-Fireglow-Cache": "stale-fallback",
          },
        },
      );
    }
    const timedOut =
      error instanceof Error &&
      (error.name === "AbortError" || /aborted|timeout|超时/i.test(error.message));
    const limit = caught ?? currentOpenMeteoRateLimit();
    if (limit) return snapshotJson({ error: limit.message }, {
      status: 429, headers: { "Cache-Control": "no-store", ...openMeteoRateLimitHeaders(null, limit) },
    });
    const providerMessage =
      error instanceof Error ? error.message : "火烧云上游请求失败";
    return snapshotJson(
      {
        error: timedOut
          ? "火烧云快照请求超时"
          : `火烧云数据不可用：${providerMessage}`,
      },
      { status: timedOut ? 504 : 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
