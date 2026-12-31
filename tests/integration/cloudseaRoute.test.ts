import { mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { providerUnits } from "../fixtures/providerUnits";
import { PROVIDER_VALIDATION_VERSION } from "@/lib/providerWeatherIntegrity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLOUD_SEA_SITES } from "@/lib/cloudseaSites";
import { PRESSURE_LEVELS } from "@/lib/pressure";

const TIME = [
  "2026-09-06T05:00",
  "2026-09-06T06:00",
  "2026-09-06T07:00",
  "2026-09-06T08:00",
  "2026-09-06T17:00",
  "2026-09-06T18:00",
  "2026-09-06T19:00",
];

function fixtureTimes(date = "2026-09-06") {
  return TIME.map((time) => `${date}${time.slice(10)}`);
}
function hourlyEntry(date = "2026-09-06") {
  return {
    latitude: 30, longitude: 120, timezone: "Asia/Shanghai", utc_offset_seconds: 28800,
    hourly_units: providerUnits(),
    hourly: {
      time: fixtureTimes(date),
      cloud_cover_low: [75, 78, 80, 76, 75, 78, 80],
      cloud_cover_mid: [10, 10, 8, 8, 10, 10, 8],
      cloud_cover_high: [5, 5, 5, 5, 5, 5, 5],
      relative_humidity_2m: [88, 90, 89, 86, 88, 90, 89],
      precipitation: [0, 0, 0, 0, 0, 0, 0],
      wind_speed_10m: [1.5, 1.7, 1.8, 2.0, 1.5, 1.7, 1.8],
    },
  };
}

const HEIGHTS: Record<number, number> = {
  1000: 100,
  975: 300,
  950: 500,
  925: 750,
  900: 1000,
  875: 1250,
  850: 1500,
  825: 1750,
  800: 2000,
  775: 2250,
  750: 2500,
  725: 2750,
  700: 3000,
  650: 3600,
  600: 4200,
  500: 5600,
};

function pressureEntry(date = "2026-09-06") {
  const times = fixtureTimes(date);
  const hourly: Record<string, unknown> = {
    time: times.map(time => Date.parse(time + ":00+08:00") / 1000),
    temperature_2m: times.map(() => 10),
  };
  for (const pressure of PRESSURE_LEVELS) {
    const cloudy = [950, 925].includes(pressure);
    const temperature =
      pressure === 950
        ? 8
        : pressure === 925
          ? 10
          : 12 - (1000 - pressure) * 0.012;
    hourly[`cloud_cover_${pressure}hPa`] = times.map(() => (cloudy ? 82 : 10));
    hourly[`relative_humidity_${pressure}hPa`] = times.map(() =>
      cloudy ? 92 : 55,
    );
    hourly[`temperature_${pressure}hPa`] = times.map(() => temperature);
    hourly[`geopotential_height_${pressure}hPa`] = times.map(
      () => HEIGHTS[pressure],
    );
  }
  return {
    elevation: 400,
    latitude: 30,
    longitude: 120,
    timezone: "Asia/Shanghai",
    utc_offset_seconds: 28800,
    hourly_units: providerUnits("unixtime"),
    hourly,
  };
}

function combinedEntry(date = "2026-09-06") {
  const pressure = pressureEntry(date);
  return { ...pressure, hourly: { ...hourlyEntry(date).hourly, ...pressure.hourly } };
}

function missingPressureEntry(date = "2026-09-06") {
  const entry = combinedEntry(date);
  for (const level of PRESSURE_LEVELS) {
    Object.assign(entry.hourly, { [`cloud_cover_${level}hPa`]: TIME.map(() => null) });
  }
  return entry;
}

function coordinateCount(url: URL): number {
  return (url.searchParams.get("latitude") ?? "")
    .split(",")
    .filter(Boolean).length;
}

function request(query: string) {
  return new NextRequest(`http://localhost/api/cloudsea/snapshot?${query}`);
}

function successfulFetch(requested?: URL[]) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input));
    requested?.push(url);
    const count = coordinateCount(url);
    const date = url.searchParams.get("start_date") ?? "2026-09-06";
    const payload = Array.from({ length: count }, () => combinedEntry(date));
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("GET /api/cloudsea/snapshot", () => {
  it("does not dispatch estimates or a refresh planned on a prior Shanghai day", async () => {
    const provider = vi.fn();
    vi.stubGlobal("fetch", provider);
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const get = (query: string) => GET(new NextRequest("http://localhost/api/cloudsea/snapshot?model=gfs&" + query));
    expect(await (await get("budget_days=2")).json()).toEqual({ units: 918, delays: [0, 60000] });
    expect((await get("budget_days=100")).status).toBe(400);
    expect((await get("batch_day=2020-01-01&refresh=1")).status).toBe(409);
    expect(provider).not.toHaveBeenCalled();
  });
  it.each([183, 3243, 4589, 4590])("checks the whole GFS day against %i remaining tenths before dispatch", async left => {
    const directory = await mkdtemp(path.join(tmpdir(), "whole-cloud-"));
    const ledger = path.join(directory, "weather-quota-ledger-v1.json");
    const now = Date.parse("2026-12-29T04:00:00Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    vi.stubEnv("OBSERVING_SNAPSHOT_DIR", directory);
    vi.stubEnv("FINDER_ENABLE_DISK_CACHE", "1");
    const used = 70000 - left;
    await writeFile(ledger, JSON.stringify({ version: 1, updatedAt: now, month: "2026-12", monthWeight: used,
      dispatched: [{ at: now - 7200000, weight: used }] }));
    const provider = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const surface = url.searchParams.get("models") === "ncep_gfs013";
      return Response.json(Array.from({ length: coordinateCount(url) }, () =>
        surface ? combinedEntry("2026-12-30") : pressureEntry("2026-12-30")));
    });
    vi.stubGlobal("fetch", provider);
    try {
      const { GET } = await import("@/app/api/cloudsea/snapshot/route");
      const response = await GET(new NextRequest("http://localhost/api/cloudsea/snapshot?date=2026-12-30&model=gfs&refresh=1"));
      expect(provider).toHaveBeenCalledTimes(left < 4590 ? 0 : 6);
      expect(response.status).toBe(left < 4590 ? 429 : 200);
      if (left < 4590) {
        expect(response.headers.get("Retry-After")).toBe("79200");
        expect(response.headers.get("X-Weather-Limit-Source")).toBe("local-budget");
      }
      expect(JSON.parse(await readFile(ledger, "utf8")).monthWeight).toBe(left < 4590 ? used : 70000);
    } finally {
      vi.unstubAllEnvs();
      await unlink(ledger);
      await rmdir(directory);
    }
  });

  it("coalesces 20 page, manual and prewarm requests with two provider bodies in flight", async () => {
    const date = "2026-09-19";
    const query = "date=" + date + "&model=gfs";
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    let bodies = 0;
    let peak = 0;
    const appLatencies: number[] = [];
    const releaseBodies: Array<() => void> = [];
    const provider = vi.fn(async (input: string | URL | Request) => {
      const size = coordinateCount(new URL(String(input)));
      return {
        ok: true, status: 200,
        json: async () => {
          bodies += 1;
          peak = Math.max(peak, bodies);
          await new Promise<void>(resolve => releaseBodies.push(resolve));
          bodies -= 1;
          return Array.from({ length: size }, () => combinedEntry(date));
        },
      };
    });
    vi.stubGlobal("fetch", provider);
    const makeRequest = (suffix: string, signal?: AbortSignal, userAgent?: string) => new NextRequest(
      "http://localhost/api/cloudsea/snapshot?" + query + suffix,
      { signal, headers: userAgent ? { "User-Agent": userAgent } : undefined },
    );
    const start = performance.now();
    const resourceStart = process.resourceUsage();
    const controller = new AbortController();
    const owner = GET(makeRequest("&refresh=1", controller.signal));
    await vi.waitFor(() => expect(releaseBodies).toHaveLength(2));
    const waiting = Array.from({ length: 19 }, (_, i) => {
      const kind = i % 3;
      const initiated = performance.now();
      return GET(makeRequest(kind === 1 ? "&refresh=1" : "", undefined,
        kind === 2 ? "star-weather-snapshot-worker/0.3.1" : "browser")).then(response => {
        appLatencies.push(performance.now() - initiated);
        return response;
      });
    });
    controller.abort();
    expect((await owner).status).toBe(499);
    const cacheMiss = await GET(makeRequest("&cache_only=1"));
    expect(cacheMiss.headers.get("X-Cloudsea-Cache")).toBe("cache-only-miss");
    expect(provider).toHaveBeenCalledTimes(2);
    releaseBodies.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(releaseBodies).toHaveLength(1));
    releaseBodies.splice(0).forEach(release => release());
    const results = await Promise.all(waiting);
    expect(results.every(r => r.ok && r.headers.get("X-Cloudsea-Work") === "joined")).toBe(true);
    expect(await results[0].json()).toMatchObject({ date, surface: { availableSites: 54 } });
    expect(provider).toHaveBeenCalledTimes(3);
    expect(peak).toBe(2);
    const cached = await GET(makeRequest(""));
    expect(["memory", "degraded-reuse"]).toContain(cached.headers.get("X-Cloudsea-Cache"));
    const cooling = await GET(makeRequest("&refresh=1"));
    expect(cooling.headers.get("X-Weather-Limit-Source")).toBe("local-refresh");
    expect(provider).toHaveBeenCalledTimes(3);
    if (process.env.STARPHOTO_OPEN_METEO_METRICS === "1") {
      appLatencies.sort((a, b) => a - b);
      const resources = process.resourceUsage();
      console.info("[cloudsea-fixture]", JSON.stringify({
        callers: 20, accepted: results.length, providerAttempts: provider.mock.calls.length, peak,
        elapsedMs: performance.now() - start,
        p50Ms: appLatencies[Math.ceil(appLatencies.length * 0.50) - 1],
        p95Ms: appLatencies[Math.ceil(appLatencies.length * 0.95) - 1],
        cpuUserMs: (resources.userCPUTime - resourceStart.userCPUTime) / 1_000,
        maxRssKiB: resources.maxRSS,
      }));
    }
  });


  it("restores same-date degraded data after a restart without promoting it to cache-only", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "cloudsea-disk-"));
    const date = "2026-09-21";
    const file = path.join(directory, "cloudsea-" + date + "-icon.json");
    vi.stubEnv("STARPHOTO_CLOUDSEA_SNAPSHOT_DIR", directory);
    vi.useFakeTimers({ toFake: ["Date"] });
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const rows = Array.from({ length: coordinateCount(url) }, () => combinedEntry(date));
      if (url.searchParams.get("latitude")?.split(",")[0] === String(CLOUD_SEA_SITES[0].latitude)) {
        rows[0] = missingPressureEntry(date);
      }
      return Response.json(rows);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const query = "date=" + date + "&model=icon";
      const { GET: firstProcess } = await import("@/app/api/cloudsea/snapshot/route");
      const first = await firstProcess(request(query));
      expect(first.headers.get("X-Cloudsea-Cache")).toBe("degraded");
      const fetched = await first.json();
      expect(fetched.pressure.availableSites).toBeLessThan(CLOUD_SEA_SITES.length);
      const memoryOptIn = await firstProcess(request(query + "&cache_only=1&allow_partial=1"));
      expect(memoryOptIn.status).toBe(200);
      expect(memoryOptIn.headers.get("X-Cloudsea-Cache")).toBe("cache-only-partial-memory");
      const saved = JSON.parse(await readFile(file, "utf8"));
      expect(saved.provenance).toEqual(fetched.provenance);

      vi.resetModules();
      const { GET: restarted } = await import("@/app/api/cloudsea/snapshot/route");
      const cached = await restarted(request(query));
      expect(cached.headers.get("X-Cloudsea-Cache")).toBe("degraded-disk");
      expect(cached.headers.get("Cache-Control")).toBe("no-store");
      const restored = await cached.json();
      expect(restored.generatedAt).toBe(fetched.generatedAt);
      expect(restored.provenance).toEqual(fetched.provenance);
      expect(restored.pressure).toEqual(fetched.pressure);
      expect(restored.sites).toEqual(fetched.sites);
      const withoutQualification = await restarted(request(query + "&cache_only=1"));
      expect(withoutQualification.status).toBe(429);
      expect(withoutQualification.headers.get("X-Cloudsea-Cache")).toBe("cache-only-miss");
      const diskOptIn = await restarted(request(query + "&cache_only=1&allow_partial=1"));
      expect(diskOptIn.status).toBe(200);
      expect(diskOptIn.headers.get("X-Cloudsea-Cache")).toBe("cache-only-partial-disk");
      expect(diskOptIn.headers.has("Retry-After")).toBe(false);
      expect((await diskOptIn.json()).stale).toBe(false);
      const otherModel = await restarted(request("date=" + date + "&model=best_match&cache_only=1&allow_partial=1"));
      expect(otherModel.status).toBe(429);
      expect(fetchMock).toHaveBeenCalledTimes(3);

      vi.advanceTimersByTime(31 * 60_000);
      const oldOptIn = await restarted(request(query + "&cache_only=1&allow_partial=1"));
      expect(oldOptIn.headers.get("X-Cloudsea-Cache")).toBe("cache-only-partial-disk");
      expect((await oldOptIn.json()).stale).toBe(true);
      const failingProvider = vi.fn(async () => Response.json({ reason: "provider cooldown" }, {
        status: 429, headers: { "Retry-After": "34" },
      }));
      vi.stubGlobal("fetch", failingProvider);
      const fallback = await restarted(request(query));
      expect(failingProvider).toHaveBeenCalled();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get("Retry-After")).toBe("34");
      expect(fallback.headers.get("X-Cloudsea-Cache")).toBe("degraded-stale-on-error");
      const old = await fallback.json();
      expect(old).toMatchObject({ stale: true, generatedAt: fetched.generatedAt, pressure: fetched.pressure,
        sites: fetched.sites, provenance: fetched.provenance });
      expect(old.refreshError).toContain("部分真实数据");

      vi.advanceTimersByTime(6 * 60 * 60_000);
      const expired = await restarted(request(query + "&cache_only=1&allow_partial=1"));
      expect(expired.status).toBe(429);
      expect(expired.headers.get("X-Cloudsea-Cache")).toBe("cache-only-miss");
    } finally {
      vi.unstubAllEnvs();
      await unlink(file).catch(() => undefined);
      await rmdir(directory);
    }
  });

  it("preserves the better real snapshot when a later GFS refresh loses whole batches", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "cloudsea-regression-"));
    const date = "2026-12-05";
    const file = path.join(directory, "cloudsea-" + date + "-gfs.json");
    const query = "date=" + date + "&model=gfs";
    vi.stubEnv("STARPHOTO_CLOUDSEA_SNAPSHOT_DIR", directory);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T16:53:19Z"));
    let degraded = false;
    const provider = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const firstLatitude = url.searchParams.get("latitude")?.split(",")[0];
      const batch = [0, 18, 36].findIndex(index => firstLatitude === String(CLOUD_SEA_SITES[index].latitude));
      const surfaceFallback = url.searchParams.get("models") === "ncep_gfs013";
      if (degraded && (batch === 2 || surfaceFallback)) return Response.json({}, { status: 503 });
      const rows = Array.from({ length: coordinateCount(url) }, (_, index) => {
        if (degraded && batch === 0) return pressureEntry(date);
        return batch === 0 && index === 0 ? missingPressureEntry(date) : combinedEntry(date);
      });
      return Response.json(rows);
    });
    vi.stubGlobal("fetch", provider);
    try {
      const { GET } = await import("@/app/api/cloudsea/snapshot/route");
      const original = await (await GET(request(query))).json();
      expect(original.surface.availableSites).toBe(54);
      expect(original.pressure.receivedSites).toBe(53);
      expect(original.pressure.availableSites).toBeLessThan(54);
      expect(original.provenance.sourcesBySite[CLOUD_SEA_SITES[1].id][0]).toMatchObject({
        transport: "open-meteo-api", timeZone: "Asia/Shanghai", providerRunAt: null,
        nativeGrid: { providerModel: "ncep_gfs025", latitude: 30, longitude: 120, elevationM: 400 },
        effectiveTimes: fixtureTimes(date),
      });

      // Exercise the disk candidate and its original source age after a process restart.
      vi.resetModules();
      vi.advanceTimersByTime(35 * 60_000);
      const { GET: restarted } = await import("@/app/api/cloudsea/snapshot/route");
      degraded = true;
      const refresh = await restarted(request(query + "&refresh=1"));
      expect(refresh.headers.get("X-Cloudsea-Cache")).toBe("coverage-regression");
      expect(refresh.headers.get("Retry-After")).toBeNull();
      const retained = await refresh.json();
      expect(retained).toMatchObject({
        stale: true,
        generatedAt: original.generatedAt,
        coverageFallback: { surfaceAvailableSites: 18, pressureReceivedSites: 36, pressureCompleteSites: 18,
          cause: "天气接口部分地点缺少可用数据" },
      });
      expect(retained.provenance).toEqual(original.provenance);
      expect(retained.sites).toEqual(original.sites);
      expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
        stale: false, generatedAt: original.generatedAt, coverageFallback: retained.coverageFallback,
      });
      const cooling = await restarted(request(query + "&refresh=1"));
      expect(cooling.headers.get("X-Cloudsea-Cache")).toBe("refresh-cooldown");
      expect((await cooling.json()).coverageFallback).toEqual(retained.coverageFallback);

      vi.resetModules();
      const { GET: secondRestart } = await import("@/app/api/cloudsea/snapshot/route");
      const retainedAfterRestart = await secondRestart(request(query + "&cache_only=1&allow_partial=1"));
      expect(await retainedAfterRestart.json()).toMatchObject({ stale: true, coverageFallback: retained.coverageFallback });
      const callsBeforeCooldownRead = provider.mock.calls.length;
      const ordinaryCooldownRead = await secondRestart(request(query));
      expect(await ordinaryCooldownRead.json()).toMatchObject({ stale: true, coverageFallback: retained.coverageFallback });
      expect(provider).toHaveBeenCalledTimes(callsBeforeCooldownRead);

      degraded = false;
      vi.advanceTimersByTime(61_000);
      const recovered = await (await secondRestart(request(query))).json();
      expect(recovered.generatedAt).not.toBe(original.generatedAt);
      expect(recovered.coverageFallback).toBeUndefined();
      expect(recovered.stale).toBe(false);
      expect(recovered.surface.availableSites).toBe(54);

      // Once the old batch has genuinely expired, disclose the current partial response.
      degraded = true;
      vi.advanceTimersByTime(6 * 60 * 60_000 + 1000);
      const current = await secondRestart(request(query + "&refresh=1"));
      expect(current.headers.get("X-Cloudsea-Cache")).toBe("degraded");
      expect(await current.json()).toMatchObject({ stale: false, surface: { availableSites: 18 } });
    } finally {
      vi.unstubAllEnvs();
      await unlink(file).catch(() => undefined);
      await rmdir(directory);
    }
  });

  it("retains 36 morning scores when a new batch only scores 10 with unchanged coverage totals", async () => {
    const date = "2026-12-05";
    const query = `date=${date}&model=gfs`;
    const directory = await mkdtemp(path.join(tmpdir(), "cloudsea-window-regression-"));
    vi.stubEnv("STARPHOTO_CLOUDSEA_SNAPSHOT_DIR", directory);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T16:53:19Z"));
    const siteIndices = [
      0, 1, 2, 3, 4, 5, 6, 9, 10, 12, 13, 14, 15, 16, 18, 19, 20, 21,
      22, 23, 24, 25, 26, 27, 28, 31, 32, 34, 35, 36, 37, 38, 39, 40, 41, 42,
    ];
    let morningCount = 36;
    let strongerWind = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const firstLatitude = url.searchParams.get("latitude")?.split(",")[0];
      const start = [0, 18, 36].find(index => String(CLOUD_SEA_SITES[index].latitude) === firstLatitude);
      if (start === undefined) throw new Error("Unexpected GFS batch");
      return Response.json(Array.from({ length: coordinateCount(url) }, (_, index) => {
        const row = combinedEntry(date);
        const indexInCoverage = siteIndices.indexOf(start + index);
        const morning = indexInCoverage >= 0 && indexInCoverage < morningCount;
        const evening = morningCount === 10 && indexInCoverage >= 10;
        Object.assign(row.hourly, {
          cloud_cover_low: [...(morning ? [75, 78, 80, 76] : [null, null, null, 76]),
            ...(evening ? [75, 78, 80] : [null, null, null])],
        });
        if (strongerWind) Object.assign(row.hourly, { wind_speed_10m: TIME.map(() => 5) });
        return row;
      }));
    }));
    const countMorning = (snapshot: { sites: Record<string, { morning: { score: number | null } }> }) =>
      Object.values(snapshot.sites).filter(site => Number.isFinite(site.morning.score)).length;
    try {
      const { GET } = await import("@/app/api/cloudsea/snapshot/route");
      const previous = await (await GET(request(query))).json();
      expect(countMorning(previous)).toBe(36);
      expect(previous).toMatchObject({
        surface: { availableSites: 0 },
        pressure: { receivedSites: 54, availableSites: 0 },
      });

      morningCount = 10;
      vi.advanceTimersByTime(61_000);
      const refresh = await GET(request(query + "&refresh=1"));
      expect(refresh.headers.get("X-Cloudsea-Cache")).toBe("coverage-regression");
      const retained = await refresh.json();
      expect(retained).toMatchObject({
        stale: true, generatedAt: previous.generatedAt, provenance: previous.provenance,
        coverageFallback: { scoredSites: { morning: 10, evening: 26 } },
      });
      expect(retained.sites).toEqual(previous.sites);

      morningCount = 36;
      strongerWind = true;
      vi.advanceTimersByTime(61_000);
      const recovered = await (await GET(request(query + "&refresh=1"))).json();
      expect(countMorning(recovered)).toBe(36);
      expect(recovered.coverageFallback).toBeUndefined();
      expect(recovered.generatedAt).not.toBe(previous.generatedAt);
      expect(CLOUD_SEA_SITES.some(({ id }) =>
        Number.isFinite(previous.sites[id].morning.score) &&
        Number.isFinite(recovered.sites[id].morning.score) &&
        recovered.sites[id].morning.score < previous.sites[id].morning.score)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      await unlink(path.join(directory, `cloudsea-${date}-gfs.json`)).catch(() => undefined);
      await rmdir(directory);
    }
  });

  it("does not replace the same-date disk batch when a pressure receipt gain masks lost ground coverage", async () => {
    const date = "2026-12-05";
    const query = `date=${date}&model=gfs`;
    const directory = await mkdtemp(path.join(tmpdir(), "cloudsea-crossed-coverage-"));
    vi.stubEnv("STARPHOTO_CLOUDSEA_SNAPSHOT_DIR", directory);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T16:53:19Z"));
    let crossed = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (crossed && url.searchParams.get("models") === "ncep_gfs013") {
        return Response.json({}, { status: 503 });
      }
      const firstLatitude = url.searchParams.get("latitude")?.split(",")[0];
      const batch = [0, 18, 36].findIndex(index => firstLatitude === String(CLOUD_SEA_SITES[index].latitude));
      const rows = Array.from({ length: coordinateCount(url) }, (_, index) => {
        if (crossed && batch < 2) return pressureEntry(date);
        return !crossed && batch === 0 && index === 0 ? missingPressureEntry(date) : combinedEntry(date);
      });
      return Response.json(rows);
    }));
    try {
      const { GET } = await import("@/app/api/cloudsea/snapshot/route");
      const previous = await (await GET(request(query))).json();
      expect(previous).toMatchObject({ surface: { availableSites: 54 }, pressure: { receivedSites: 53 } });

      crossed = true;
      vi.advanceTimersByTime(61_000);
      vi.resetModules();
      const { GET: restarted } = await import("@/app/api/cloudsea/snapshot/route");
      const refresh = await restarted(request(query + "&refresh=1"));
      expect(refresh.headers.get("X-Cloudsea-Cache")).toBe("coverage-regression");
      const retained = await refresh.json();
      expect(retained).toMatchObject({
        stale: true, generatedAt: previous.generatedAt, provenance: previous.provenance,
        coverageFallback: { surfaceAvailableSites: 18, pressureReceivedSites: 54 },
      });
      expect(retained.sites).toEqual(previous.sites);
    } finally {
      vi.unstubAllEnvs();
      await unlink(path.join(directory, `cloudsea-${date}-gfs.json`)).catch(() => undefined);
      await rmdir(directory);
    }
  });

  it("accepts a physically ambiguous new profile when the underlying hours remain complete", async () => {
    const date = "2026-12-05";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T16:53:19Z"));
    let clearProfile = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      return Response.json(Array.from({ length: coordinateCount(url) }, () => {
        const row = combinedEntry(date);
        if (clearProfile) for (const level of PRESSURE_LEVELS) {
          Object.assign(row.hourly, { [`cloud_cover_${level}hPa`]: TIME.map(() => 10) });
        }
        return row;
      }));
    }));
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const query = `date=${date}&model=icon`;
    const before = await (await GET(request(query))).json();
    const id = CLOUD_SEA_SITES[0].id;
    expect(before.sites[id].morning.score).not.toBeNull();
    clearProfile = true;
    vi.advanceTimersByTime(61_000);
    const independent = await (await GET(request(`date=${date}&model=gfs`))).json();
    expect(independent.sites[id].morning.coverage).toMatchObject({ surfaceValidHours: 4, pressureHours: 4, scoreableHours: 0 });
    expect(independent.sites[id].morning.score).toBeNull();
    vi.advanceTimersByTime(61_000);
    const response = await GET(request(query + "&refresh=1"));
    const after = await response.json();
    expect(after.surface.availableSites).toBe(before.surface.availableSites);
    expect(after.pressure.availableSites).toBe(before.pressure.availableSites);
    expect(after.sites[id].morning.coverage.surfaceValidHours).toBe(4);
    expect(after.sites[id].morning.coverage.pressureHours).toBe(4);
    expect(after.sites[id].morning.score).toBeNull();
    expect(after.coverageFallback).toBeUndefined();
  });

  it("keeps a real zero score when its site's new surface window loses data", async () => {
    const date = "2026-12-05";
    const id = CLOUD_SEA_SITES[0].id;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T16:53:19Z"));
    let missing = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const first = url.searchParams.get("latitude")?.split(",")[0] === String(CLOUD_SEA_SITES[0].latitude);
      return Response.json(Array.from({ length: coordinateCount(url) }, (_, index) => {
        const row = combinedEntry(date);
        if (missing && first && index === 0) {
          Object.assign(row.hourly, { cloud_cover_low: [null, null, null, 76, 75, 78, 80] });
        }
        return row;
      }));
    }));
    const cloudsea = await import("@/lib/cloudsea");
    const build = cloudsea.buildCloudSeaSnapshot;
    vi.spyOn(cloudsea, "buildCloudSeaSnapshot").mockImplementation((...args) => {
      const snapshot = build(...args);
      const morning = snapshot.sites[id].morning;
      if (morning.score !== null) snapshot.sites[id].morning = { ...morning, score: 0 };
      return snapshot;
    });
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const query = `date=${date}&model=icon`;
    const before = await (await GET(request(query))).json();
    expect(before.sites[id].morning.score).toBe(0);
    missing = true;
    vi.advanceTimersByTime(61_000);
    const response = await GET(request(query + "&refresh=1"));
    const retained = await response.json();
    expect(response.headers.get("X-Cloudsea-Cache")).toBe("coverage-regression");
    expect(retained.sites[id].morning.score).toBe(0);
    expect(retained.provenance).toEqual(before.provenance);
    expect(retained.generatedAt).toBe(before.generatedAt);
  });

  it("keeps the complete disk snapshot when all locations return but a pressure window loses valid evidence", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "cloudsea-complete-"));
    const date = "2026-12-05";
    const file = path.join(directory, "cloudsea-" + date + "-gfs.json");
    const query = "date=" + date + "&model=gfs";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubEnv("STARPHOTO_CLOUDSEA_SNAPSHOT_DIR", directory);
    vi.stubGlobal("fetch", successfulFetch());
    try {
      const { GET } = await import("@/app/api/cloudsea/snapshot/route");
      const full = await (await GET(request(query))).json();
      expect(full.pressure.availableSites).toBe(54);
      const cloudsea = await import("@/lib/cloudsea");
      const build = cloudsea.buildCloudSeaSnapshot;
      vi.spyOn(cloudsea, "buildCloudSeaSnapshot").mockImplementationOnce((...args) => {
        const result = build(...args);
        const id = CLOUD_SEA_SITES[0].id;
        const morning = { ...result.sites[id].morning };
        const evening = { ...result.sites[id].evening };
        delete (morning as Partial<typeof morning>).pressureStatus;
        delete (evening as Partial<typeof evening>).pressureStatus;
        return { ...result, sites: { ...result.sites, [id]: { morning, evening } } };
      });
      vi.advanceTimersByTime(61_000);
      const refreshed = await GET(request(query + "&refresh=1"));
      expect(refreshed.headers.get("X-Cloudsea-Cache")).toBe("coverage-regression");
      expect(await refreshed.json()).toMatchObject({
        stale: true, coverageFallback: { surfaceAvailableSites: 54, pressureReceivedSites: 54, pressureCompleteSites: 53 },
      });
      vi.resetModules();
      const { GET: restarted } = await import("@/app/api/cloudsea/snapshot/route");
      const cacheOnly = await restarted(request(query + "&cache_only=1"));
      expect(cacheOnly.headers.get("X-Cloudsea-Cache")).toBe("cache-only");
      expect(await cacheOnly.json()).toMatchObject({
        stale: true, pressure: full.pressure, provenance: full.provenance,
      });
    } finally {
      vi.unstubAllEnvs();
      await unlink(file).catch(() => undefined);
      await rmdir(directory);
    }
  });

  it("reports GFS surface fallback rate limiting if pressure arrived but no site has surface weather", async () => {
    const date = "2026-12-05";
    const provider = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (url.searchParams.get("models") === "ncep_gfs013") {
        return Response.json({ reason: "rate limit" }, { status: 429, headers: { "Retry-After": "22" } });
      }
      return Response.json(Array.from({ length: coordinateCount(url) }, () => pressureEntry(date)));
    });
    vi.stubGlobal("fetch", provider);
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=" + date + "&model=gfs"));
    expect(response.status).toBe(429);
    expect(response.headers.get("X-Weather-Limit")).toBe("temporary");
    expect(response.headers.get("Retry-After")).toBe("22");
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("天气上游限流") });
  });

  it("takes surface and pressure from the same native-grid response without a separate surface request", async () => {
    const requested: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      requested.push(url);
      const count = coordinateCount(url);
      const date = url.searchParams.get("start_date") ?? "2026-09-06";
      return Response.json(Array.from({ length: count }, () => combinedEntry(date)));
    }));
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-06&model=icon"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.surface.availableSites).toBe(CLOUD_SEA_SITES.length);
    expect(body.pressure.availableSites).toBe(CLOUD_SEA_SITES.length);
    const [surfaceSource, pressureSource] = body.provenance.sourcesBySite[CLOUD_SEA_SITES[0].id];
    expect(surfaceSource).toMatchObject({
      provider: "Open-Meteo", model: "icon", dataset: "surface", transport: "open-meteo-api",
      nativeGrid: { providerModel: "icon_global", latitude: 30, longitude: 120, elevationM: 400 },
      timeZone: "Asia/Shanghai", effectiveTimes: fixtureTimes("2026-09-06"), providerRunAt: null,
    });
    expect(pressureSource).toMatchObject({
      provider: "Open-Meteo", model: "icon", dataset: "pressure", transport: "open-meteo-api",
      nativeGrid: { providerModel: "icon_global", latitude: 30, longitude: 120, elevationM: 400 },
      timeZone: "Asia/Shanghai", effectiveTimes: fixtureTimes("2026-09-06"), providerRunAt: null,
    });
    expect(requested).toHaveLength(3);
    for (const id of ["cs-taizijian", "cs-qianniugang", "cs-longwangshan", "cs-guniujiang", "cs-lushan", "cs-donglingshan"]) {
      const site = CLOUD_SEA_SITES.find(item => item.id === id)!;
      expect(requested.some(url => {
        const latitudes = url.searchParams.get("latitude")?.split(",") ?? [];
        const longitudes = url.searchParams.get("longitude")?.split(",") ?? [];
        return latitudes.some((latitude, index) => latitude === String(site.latitude) && longitudes[index] === String(site.longitude));
      })).toBe(true);
    }
    for (const url of requested) {
      expect(url.searchParams.get("elevation")).toBe(Array(coordinateCount(url)).fill("nan").join(","));
      expect(url.searchParams.get("hourly")).toContain("relative_humidity_2m");
      expect(url.searchParams.get("hourly")).toContain("geopotential_height_925hPa");
    }
  });
  it.each(["missing-unit", "wrong-unit", "range"])("does not publish provider surface data with %s", async fault => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const rows = Array.from({ length: coordinateCount(url) }, () => {
        const entry = combinedEntry(url.searchParams.get("start_date") ?? "2026-09-06");
        if (fault === "missing-unit") delete entry.hourly_units.wind_speed_10m;
        if (fault === "wrong-unit") entry.hourly_units.wind_speed_10m = "km/h";
        if (fault === "range") entry.hourly.cloud_cover_low = TIME.map(() => 999);
        return entry;
      });
      return Response.json(rows);
    }));
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-21&model=icon"));
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.sites).toBeUndefined();
  });
  it.each(["timezone", "offset", "coordinate"])("rejects an untrustworthy fixed-Beijing provider identity (%s)", async fault => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      return Response.json(Array.from({ length: coordinateCount(url) }, () => {
        const entry = combinedEntry(url.searchParams.get("start_date") ?? "2026-09-06");
        if (fault === "timezone") entry.timezone = "UTC";
        if (fault === "offset") entry.utc_offset_seconds = 0;
        if (fault === "coordinate") entry.latitude = 91;
        return entry;
      }));
    }));
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    expect((await GET(request("date=2026-09-21&model=icon"))).status).toBe(502);
  });
  it("keeps valid surface weather when only pressure fields have invalid units", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const count = coordinateCount(url);
      const date = url.searchParams.get("start_date") ?? "2026-09-06";
      return Response.json(Array.from({ length: count }, () => {
        const entry = combinedEntry(date);
        entry.hourly_units.geopotential_height_925hPa = "ft";
        return entry;
      }));
    }));

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-06&model=gfs"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.surface.status).toBe("available");
    expect(body.pressure.status).toBe("unavailable");
    expect(body.pressure.availableSites).toBe(0);
    expect(body.inputFailures.pressure["cs-taizijian"]).toBe("unit");
    expect(body.sites["cs-taizijian"].morning.score).toBeNull();
    expect(body.sites["cs-taizijian"].morning.pressureStatus).toBe("unavailable");
    expect(response.headers.get("X-Cloudsea-Cache")).toBe("degraded");
  });

  it("defaults to GFS so every catalog site uses one pressure model with third-day coverage", async () => {
    const requested: URL[] = [];
    vi.stubGlobal("fetch", successfulFetch(requested));

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-21"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.model).toBe("gfs");
    expect(body.providerValidationVersion).toBe(PROVIDER_VALIDATION_VERSION);
    expect(requested.length).toBeGreaterThan(0);
    expect(
      requested.every((url) => url.searchParams.get("models") === "ncep_gfs025"),
    ).toBe(true);
    expect(body.pressure.availableSites).toBe(CLOUD_SEA_SITES.length);
  });

  it("bounds pressure fan-out to two batches while completing all catalog sites", async () => {
    let activePressureRequests = 0;
    let maxPressureRequests = 0;
    let pressureRequests = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input));
        const count = coordinateCount(url);
        const date = url.searchParams.get("start_date") ?? "2026-09-06";
        pressureRequests += 1;
        activePressureRequests += 1;
        maxPressureRequests = Math.max(maxPressureRequests, activePressureRequests);
        await new Promise((resolve) => setTimeout(resolve, 20));
        activePressureRequests -= 1;
        return new Response(
          JSON.stringify(Array.from({ length: count }, () => combinedEntry(date))),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-21&model=icon"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(pressureRequests).toBe(3);
    expect(maxPressureRequests).toBe(2);
    expect(body.pressure.availableSites).toBe(CLOUD_SEA_SITES.length);
  });

  it("keeps AIFS surface and profile facts but withholds scores without a proven native pressure grid", async () => {
    const requested: URL[] = [];
    vi.stubGlobal("fetch", successfulFetch(requested));

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-06&model=aifs"));
    const body = await response.json();

    expect(response.status).toBe(200);
    const pressureUrls = requested.filter((url) =>
      (url.searchParams.get("hourly") ?? "").includes("geopotential_height_"),
    );
    expect(pressureUrls).toHaveLength(3);
    expect(pressureUrls[0]?.searchParams.get("models")).toBe(
      "ecmwf_aifs025_single",
    );
    const surfaceFields = (pressureUrls[0]?.searchParams.get("hourly") ?? "").split(",");
    expect(surfaceFields).toContain("relative_humidity_2m");
    expect(surfaceFields).not.toContain("visibility");
    expect(surfaceFields).not.toContain("cloud_cover");
    expect(pressureUrls.length).toBeGreaterThan(0);
    expect(
      pressureUrls.every(
        (url) =>
          url.searchParams.get("models") === "ecmwf_aifs025_single",
      ),
    ).toBe(true);
    expect(pressureUrls[0]?.searchParams.get("hourly")).toContain(
      "geopotential_height_925hPa",
    );

    expect(body.source).toContain("pressure-level");
    expect(body.pressure.status).toBe("available");
    expect(body.pressure.availableSites).toBe(CLOUD_SEA_SITES.length);
    const first = Object.values(body.sites)[0] as {
      morning: {
        humidity: number | null;
        conditionLabel: string | null;
        cloudTopM: number | null;
        pressureStatus: string;
        coverage: { scoreableHours: number; pressureHours: number };
      };
    };
    expect(first.morning.humidity).toBeGreaterThan(80);
    expect(first.morning.conditionLabel).toBeNull();
    expect(first.morning.cloudTopM).toBeNull();
    expect(first.morning.pressureStatus).toBe("available");
    expect(first.morning.coverage).toEqual(expect.objectContaining({ scoreableHours: 0, pressureHours: 4 }));
  });

  it("withholds an old-coordinate snapshot at the API and does not reuse it as fresh", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fetchMock = successfulFetch();
    vi.stubGlobal("fetch", fetchMock);
    const cloudsea = await import("@/lib/cloudsea");
    const build = cloudsea.buildCloudSeaSnapshot;
    vi.spyOn(cloudsea, "buildCloudSeaSnapshot").mockImplementationOnce((...args) => {
      const snapshot = build(...args);
      const site = snapshot.sites["cs-taizijian"];
      return { ...snapshot, scoreVersion: "cloudsea-native-conservative-v3", sites: { ...snapshot.sites,
        "cs-taizijian": { ...site, morning: { ...site.morning, score: 94, peakScore: 94, lowCloud: 85 } } } };
    });
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const first = await GET(request("date=2026-09-06&model=icon"));
    expect(first.headers.get("X-Cloudsea-Cache")).toBe("degraded");
    const firstWindow = (await first.json()).sites["cs-taizijian"].morning;
    expect(firstWindow).toMatchObject({ score: null, peakScore: null, lowCloud: null });
    expect(firstWindow.summary).toBe("旧快照使用旧坐标，当前机位天气与评分待刷新。");
    expect(firstWindow.summary).not.toContain("超过 6 小时");
    const firstCalls = fetchMock.mock.calls.length;
    vi.advanceTimersByTime(61_000);
    const second = await GET(request("date=2026-09-06&model=icon"));
    expect(fetchMock.mock.calls.length).toBeGreaterThan(firstCalls);
    expect(second.headers.get("X-Cloudsea-Cache")).toBe("fresh");
    expect((await second.json()).scoreVersion).toBe(cloudsea.CLOUD_SEA_SCORE_VERSION);
  });

  it("retires six-hour-old API scores while an old-coordinate summit keeps its own reason", async () => {
    const fetchMock = successfulFetch();
    vi.stubGlobal("fetch", fetchMock);
    const cloudsea = await import("@/lib/cloudsea");
    const build = cloudsea.buildCloudSeaSnapshot;
    const ancient = new Date(Date.now() - 6 * 60 * 60_000 - 1).toISOString();
    vi.spyOn(cloudsea, "buildCloudSeaSnapshot").mockImplementationOnce((...args) => {
      const snapshot = build(...args);
      const provenance = snapshot.provenance!;
      const damaged = provenance.sourcesBySite["cs-damingshan"];
      expect(damaged?.length).toBeGreaterThan(0);
      return {
        ...snapshot,
        scoreVersion: "cloudsea-native-conservative-v3",
        provenance: { version: 1, sourcesBySite: {
          ...provenance.sourcesBySite,
          "cs-damingshan": damaged.map(source => ({ ...source, sourceFetchedAt: ancient })),
        } },
      };
    });
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-06&model=icon"));
    const body = await response.json();
    expect(body.sites["cs-taizijian"].morning.summary).toBe("旧快照使用旧坐标，当前机位天气与评分待刷新。");
    expect(body.sites["cs-taizijian"].morning.score).toBeNull();
    expect(body.sites["cs-damingshan"].morning.summary).toBe("评分基于超过 6 小时前的原始采集，已退出显示；气象事实仅作历史参考。");
    expect(body.sites["cs-damingshan"].morning.score).toBeNull();
    expect(body.scoresExpired).toBe(true);
  });

  it("repairs a retained current-version legacy snapshot on the API and cache-only path", async () => {
    const fetchMock = successfulFetch();
    vi.stubGlobal("fetch", fetchMock);
    const cloudsea = await import("@/lib/cloudsea");
    const build = cloudsea.buildCloudSeaSnapshot;
    let retained: ReturnType<typeof build> | undefined;
    vi.spyOn(cloudsea, "buildCloudSeaSnapshot").mockImplementationOnce((...args) => {
      const snapshot = build(...args);
      const site = snapshot.sites["cs-damingshan"];
      const legacy = { ...site.evening, cloudPosition: "in" as const, positionLabel: "山顶处于云层内",
        cloudBaseM: 1550, cloudTopM: 1550, cloudTopUpperM: 2070, score: 22, peakScore: 22,
        summary: "数值模式压力剖面显示山顶海拔（1489m）落在低层云 deck（1550–1550m）内，存在云雾包裹风险。 窗口 3/3 个目标时次参与平均条件指数。" };
      retained = { ...snapshot, sites: { ...snapshot.sites, "cs-damingshan": { ...site, evening: legacy } } };
      return retained;
    });
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const fresh = await GET(request("date=2026-09-06&model=gfs"));
    expect(fresh.headers.get("X-Cloudsea-Cache")).toBe("fresh");
    const freshWindow = (await fresh.json()).sites["cs-damingshan"].evening;
    const calls = fetchMock.mock.calls.length;
    const cached = await GET(request("date=2026-09-06&model=gfs&cache_only=1"));
    expect(cached.headers.get("X-Cloudsea-Cache")).toBe("cache-only");
    const cachedWindow = (await cached.json()).sites["cs-damingshan"].evening;
    expect(cachedWindow).toEqual(freshWindow);
    expect(cachedWindow).toMatchObject({ cloudPosition: "in", score: 22, peakScore: 22,
      cloudBaseM: 1550, cloudTopM: 1550, cloudTopUpperM: 2070, positionLabel: "山顶接近或可能处于云层" });
    expect(cachedWindow.summary).toContain("上下各150m余量");
    expect(cachedWindow.summary).toContain("窗口 3/3");
    expect(cachedWindow.summary).not.toContain("落在低层云 deck");
    expect(retained!.sites["cs-damingshan"].evening.summary).toContain("落在低层云 deck");
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it("does not cache a complete-looking legacy pressure snapshot without quality provenance", async () => {
    vi.stubGlobal("fetch", successfulFetch());
    const cloudsea = await import("@/lib/cloudsea");
    const build = cloudsea.buildCloudSeaSnapshot;
    vi.spyOn(cloudsea, "buildCloudSeaSnapshot").mockImplementationOnce((...args) => {
      const legacy = { ...build(...args) };
      delete legacy.pressureQualitySchema;
      delete legacy.pressureQualityValidatorVersion;
      legacy.pressure = {
        status: "available",
        receivedSites: CLOUD_SEA_SITES.length,
        availableSites: CLOUD_SEA_SITES.length,
        partialSites: 0,
        totalSites: CLOUD_SEA_SITES.length,
        failedSites: 0,
      };
      return legacy;
    });
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");

    const fresh = await GET(request("date=2026-09-06&model=gfs"));
    expect(fresh.headers.get("X-Cloudsea-Cache")).toBe("degraded");
    expect((await fresh.json()).refreshError).toMatch(/压力层|质量/);

    const cacheOnly = await GET(request("date=2026-09-06&model=gfs&cache_only=1"));
    expect(cacheOnly.status).toBe(429);
    expect(cacheOnly.headers.get("X-Cloudsea-Cache")).toBe("cache-only-miss");
  });

  it("does not cache complete-looking counts when window pressure status is missing", async () => {
    vi.stubGlobal("fetch", successfulFetch());
    const cloudsea = await import("@/lib/cloudsea");
    const build = cloudsea.buildCloudSeaSnapshot;
    vi.spyOn(cloudsea, "buildCloudSeaSnapshot").mockImplementationOnce((...args) => {
      const snapshot = build(...args);
      const site = snapshot.sites["cs-damingshan"];
      const morning = { ...site.morning };
      const evening = { ...site.evening };
      delete (morning as Partial<typeof morning>).pressureStatus;
      delete (evening as Partial<typeof evening>).pressureStatus;
      return { ...snapshot, sites: { ...snapshot.sites, "cs-damingshan": { morning, evening } } };
    });
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");

    const response = await GET(request("date=2026-09-06&model=gfs"));
    const body = await response.json();
    expect(response.headers.get("X-Cloudsea-Cache")).toBe("degraded");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.pressure).toMatchObject({ receivedSites: CLOUD_SEA_SITES.length, availableSites: CLOUD_SEA_SITES.length - 1, partialSites: 1 });
    expect(body.refreshError).toContain("压力层");
    const cacheOnly = await GET(request("date=2026-09-06&model=gfs&cache_only=1"));
    expect(cacheOnly.status).toBe(429);
    expect(cacheOnly.headers.get("X-Cloudsea-Cache")).toBe("cache-only-miss");
  });

  it("requests ground wind in the m/s units used by CloudSea scoring and UI", async () => {
    const requested: URL[] = [];
    vi.stubGlobal("fetch", successfulFetch(requested));

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-06&model=icon"));

    expect(response.status).toBe(200);
    expect(requested).toHaveLength(3);
    expect(requested.every(url => url.searchParams.get("wind_speed_unit") === "ms")).toBe(true);
  });

  it("never promotes a pressure-degraded snapshot, reuses it briefly, then recovers", async () => {
    let pressureAvailable = false;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const count = coordinateCount(url);
      const date = url.searchParams.get("start_date") ?? "2026-09-06";
      return new Response(
        JSON.stringify(Array.from({ length: count }, () => pressureAvailable ? combinedEntry(date) : missingPressureEntry(date))),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ toFake: ["Date"] });

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const first = await GET(request("date=2026-09-21&model=icon"));
    const firstBody = await first.json();
    expect(first.status).toBe(200);
    expect(firstBody.pressure.status).toBe("unavailable");
    expect(first.headers.get("X-Cloudsea-Cache")).toBe("degraded");

    pressureAvailable = true;
    const callsAfterDegradedResponse = fetchMock.mock.calls.length;
    const second = await GET(request("date=2026-09-21&model=icon"));
    const secondBody = await second.json();
    expect(second.headers.get("X-Cloudsea-Cache")).toBe("degraded-reuse");
    expect(secondBody.stale).toBe(true);
    expect(secondBody.pressure.status).toBe("unavailable");
    expect(secondBody.refreshError).toContain("未重复请求上游");
    expect(fetchMock.mock.calls.length).toBe(callsAfterDegradedResponse);

    vi.advanceTimersByTime(61_000);
    const third = await GET(request("date=2026-09-21&model=icon"));
    const thirdBody = await third.json();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterDegradedResponse);
    expect(third.headers.get("X-Cloudsea-Cache")).toBe("fresh");
    expect(thirdBody.pressure.status).toBe("available");
    expect(thirdBody.pressure.availableSites).toBe(CLOUD_SEA_SITES.length);
  });

  it("marks partial surface coverage degraded and does not cache it as fresh", async () => {
    let surfaceRecovered = false;
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const count = coordinateCount(url);
      const date = url.searchParams.get("start_date") ?? "2026-09-06";
      const rows = Array.from({ length: count }, () => combinedEntry(date));
      if (!surfaceRecovered && rows[0] && url.searchParams.get("latitude")?.split(",")[0] === String(CLOUD_SEA_SITES[0].latitude)) {
        rows[0].hourly.wind_speed_10m = Array(TIME.length).fill(null);
      }
      return new Response(JSON.stringify(rows), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers({ toFake: ["Date"] });

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const first = await GET(request("date=2026-09-21&model=icon"));
    const firstBody = await first.json();
    expect(first.status).toBe(200);
    expect(firstBody.surface.status).toBe("partial");
    expect(firstBody.surface.availableSites).toBe(CLOUD_SEA_SITES.length - 1);
    expect(firstBody.refreshError).toContain("地面天气");
    expect(first.headers.get("X-Cloudsea-Cache")).toBe("degraded");
    expect(first.headers.get("Cache-Control")).toBe("no-store");

    const callsAfterPartial = fetchMock.mock.calls.length;
    surfaceRecovered = true;
    const second = await GET(request("date=2026-09-21&model=icon"));
    const secondBody = await second.json();
    expect(second.headers.get("X-Cloudsea-Cache")).toBe("degraded-reuse");
    expect(secondBody.surface.status).toBe("partial");
    expect(fetchMock.mock.calls.length).toBe(callsAfterPartial);

    vi.advanceTimersByTime(61_000);
    const third = await GET(request("date=2026-09-21&model=icon"));
    const thirdBody = await third.json();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterPartial);
    expect(thirdBody.surface.status).toBe("available");
    expect(thirdBody.surface.availableSites).toBe(CLOUD_SEA_SITES.length);
    expect(third.headers.get("X-Cloudsea-Cache")).toBe("fresh");
  });

  it("falls back to the retained partial snapshot when the provider later fails", async () => {
    let fail = false;
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (fail) throw new Error("上游限流");
      const count = coordinateCount(url);
      const date = url.searchParams.get("start_date") ?? "2026-09-06";
      return Response.json(Array.from({ length: count }, () => missingPressureEntry(date)));
    }));
    vi.useFakeTimers({ toFake: ["Date"] });

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const first = await GET(request("date=2026-09-23&model=gfs"));
    expect(first.headers.get("X-Cloudsea-Cache")).toBe("degraded");

    fail = true;
    vi.advanceTimersByTime(31_000);
    const response = await GET(request("date=2026-09-23&model=gfs"));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Cloudsea-Cache")).toBe("degraded-stale-on-error");
    expect(body.stale).toBe(true);
    expect(body.refreshError).toContain("沿用");
    expect(Object.keys(body.sites)).toHaveLength(CLOUD_SEA_SITES.length);
  });

  it("returns every declared cloudsea field for both windows at every catalog site", async () => {
    vi.stubGlobal("fetch", successfulFetch());
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-21&model=icon"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.pressure).toEqual({
      status: "available",
      receiptCountsVerified: true,
      availableSites: CLOUD_SEA_SITES.length,
      receivedSites: CLOUD_SEA_SITES.length,
      partialSites: 0,
      totalSites: CLOUD_SEA_SITES.length,
      failedSites: 0,
    });
    expect(Object.keys(body.sites)).toHaveLength(CLOUD_SEA_SITES.length);

    const numericFields = [
      "score",
      "cloudBaseM",
      "cloudTopM",
      "altitudeDiffM",
      "lowCloud",
      "midCloud",
      "highCloud",
      "humidity",
      "windSpeed",
    ];
    const textFields = [
      "conditionLevel",
      "conditionLabel",
      "probabilityLevel",
      "probabilityLabel",
      "cloudPosition",
      "positionLabel",
      "peakTime",
      "pressureTime",
      "pressureStatus",
      "pressureConfidence",
      "summary",
    ];

    for (const site of CLOUD_SEA_SITES) {
      const siteScore = body.sites[site.id];
      expect(siteScore).toBeDefined();
      for (const phase of ["morning", "evening"] as const) {
        const window = siteScore[phase];
        for (const field of numericFields) {
          expect(window, `${site.id}.${phase}.${field}`).toHaveProperty(field);
          if (["lowCloud", "midCloud", "highCloud", "humidity", "windSpeed"].includes(field)) {
            expect(window[field]).toEqual(expect.any(Number));
          } else {
            expect(window[field] === null || Number.isFinite(window[field]), `${site.id}.${phase}.${field}`).toBe(true);
          }
        }
        for (const field of textFields) {
          expect(window, `${site.id}.${phase}.${field}`).toHaveProperty(field);
          expect(window[field] === null || typeof window[field] === "string", `${site.id}.${phase}.${field}`).toBe(true);
        }
        if (window.score === null) {
          expect(window.conditionLabel).toBeNull();
          expect(window.probabilityLabel).toBeNull();
          expect(window.cloudPosition).toBe("unknown");
        }
        expect(window.inversion, `${site.id}.${phase}.inversion`).toEqual(
          expect.objectContaining({ status: expect.any(String) }),
        );
      }
    }
  });

  it("returns an upstream error instead of fabricated surface weather when Open-Meteo fails", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("provider unavailable");
    });
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-07&model=icon"));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.sites).toBeUndefined();
    expect(String(body.error)).toContain("provider unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(3); // Three weighted attempts fit in this minute.
  });

  it("does not retry a provider 429 and forwards its Retry-After cooldown", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json(
      { reason: "Daily API request limit exceeded" },
      { status: 429, headers: { "Retry-After": "600" } },
    ));
    vi.stubGlobal("fetch", fetchMock);

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-07&model=icon"));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("600");
    expect(fetchMock).toHaveBeenCalledTimes(2); // Two in-flight workers, neither retries or starts a third batch.
    expect(new Set(fetchMock.mock.calls.map(call => String(call[0]))).size).toBe(2);
  });

  it("preserves an active provider cooldown when a concurrent request fails with 502", async () => {
    const { noteOpenMeteoRateLimit } = await import("@/lib/forecast");
    const fetchMock = vi.fn(async () => {
      noteOpenMeteoRateLimit("600");
      throw new Error("provider HTTP 502");
    });
    vi.stubGlobal("fetch", fetchMock);

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-08&model=icon"));

    expect(response.status).toBe(502);
    expect(response.headers.get("Retry-After")).toBe("600");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("keeps real surface data but fails vertical cloud-sea conclusions closed when pressure is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input));
        return new Response(
          JSON.stringify(Array.from({ length: coordinateCount(url) }, () => missingPressureEntry())),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }),
    );

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const response = await GET(request("date=2026-09-06&model=icon"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.pressure.status).toBe("unavailable");
    expect(body.pressure.availableSites).toBe(0);
    expect(body.source).toContain("pressure-level model profile unavailable");
    const first = Object.values(body.sites)[0] as {
      morning: {
        humidity: number | null;
        score: number | null;
        cloudTopM: number | null;
        pressureStatus: string;
      };
    };
    expect(first.morning.humidity).toBeGreaterThan(80);
    expect(first.morning.score).toBeNull();
    expect(first.morning.cloudTopM).toBeNull();
    expect(first.morning.pressureStatus).toBe("unavailable");
  });

  it("keeps the last complete batch when the managed channel times out", async () => {
    const date = "2026-12-05";
    const query = `date=${date}&model=gfs`;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T16:53:19Z"));
    const fetchMock = successfulFetch();
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const first = await (await GET(request(query))).json();
    expect(first.pressure.availableSites).toBe(CLOUD_SEA_SITES.length);

    fetchMock.mockImplementation(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    vi.advanceTimersByTime(31 * 60_000);
    const response = await GET(request(query));
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Cloudsea-Cache")).toBe("stale-on-error");
    const retained = await response.json();
    expect(retained).toMatchObject({
      stale: true, generatedAt: first.generatedAt, pressure: first.pressure, sites: first.sites,
    });
    expect(retained.refreshError).toMatch(/超时|abort/i);
  });

  it("does not serve an arbitrarily old in-memory snapshot after upstream failure", async () => {
    let now = Date.parse("2026-09-06T00:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchMock = successfulFetch();
    vi.stubGlobal("fetch", fetchMock);

    const { GET } = await import("@/app/api/cloudsea/snapshot/route");
    const first = await GET(request("date=2026-09-06&model=icon"));
    expect(first.status).toBe(200);

    now += 6 * 60 * 60_000 + 1;
    fetchMock.mockImplementation(async () => {
      throw new Error("provider unavailable after stale ttl");
    });

    const second = await GET(request("date=2026-09-06&model=icon"));
    const body = await second.json();
    expect(second.status).toBe(502);
    expect(body.sites).toBeUndefined();
    expect(String(body.error)).toContain("provider unavailable after stale ttl");
  });
});
