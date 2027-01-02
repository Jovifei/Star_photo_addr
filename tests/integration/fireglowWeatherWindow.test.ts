import { providerUnits } from "../fixtures/providerUnits";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addFinderDays, FINDER_LOCATIONS, getShanghaiDate } from "@/data/observingSites/catalog";

let snapshotDirectory: string | undefined;

afterEach(() => {
  vi.doUnmock("@/lib/observingSitePresentation");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetModules();
  if (snapshotDirectory) fs.rmSync(snapshotDirectory, { recursive: true, force: true });
  snapshotDirectory = undefined;
});

describe("FireGlow calendar-day weather window", () => {
  it.each(["local-budget", "local-queue", "upstream-429"] as const)(
    "preserves %s as a 429 with the original delay through the real batch worker", async source => {
      vi.resetModules();
      snapshotDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "fireglow-limit-"));
      vi.stubEnv("OBSERVING_SNAPSHOT_DIR", snapshotDirectory);
      const quota = await import("@/lib/openMeteoQuota");
      const read = vi.spyOn(quota, "requestOpenMeteo")
        .mockRejectedValue(new quota.OpenMeteoRateLimitError(41100, false, source));
      try {
        const { GET } = await import("@/app/api/fireglow/snapshot/route");
        const date = addFinderDays(getShanghaiDate(), 2);
        const response = await GET(new NextRequest("http://localhost/api/fireglow/snapshot?date=" + date));
        expect(response.status).toBe(429);
        expect(response.headers.get("Retry-After")).toBe("42");
        expect(response.headers.get("X-Weather-Limit-Source")).toBe(source);
        expect(read.mock.calls.length).toBeLessThanOrEqual(2);
      } finally { read.mockRestore(); }
    },
  );

  it("warms three calendar nights at 03:00 and never fetches on cache-only reads", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T19:00:00Z"));
    snapshotDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "night-cross-day-"));
    vi.stubEnv("OBSERVING_SNAPSHOT_DIR", snapshotDirectory);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const p = new URL(String(input)).searchParams;
      const lng = p.get("longitude")!.split(",").map(Number);
      const time: string[] = [];
      for (let d = p.get("start_date")!; d <= p.get("end_date")!; d = addFinderDays(d, 1)) {
        for (let h = 0; h < 24; h++) time.push(d + "T" + String(h).padStart(2, "0") + ":00");
      }
      const values = (v: number) => time.map(() => v);
      return Response.json(p.get("latitude")!.split(",").map((lat, i) => ({
        latitude: Number(lat), longitude: lng[i], elevation: 1000, timezone: "Asia/Shanghai",
        utc_offset_seconds: 28800, hourly_units: providerUnits(),
        hourly: { time, relative_humidity_2m: values(55), dew_point_2m: values(7),
          precipitation_probability: values(0), weather_code: values(1), cloud_cover: values(20),
          cloud_cover_low: values(0), cloud_cover_mid: values(15), cloud_cover_high: values(5),
          precipitation: values(0), visibility: values(20000), wind_speed_10m: values(1),
          wind_gusts_10m: values(2), temperature_2m: values(14) },
      })));
    });
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("@/app/api/observing/snapshot/route");
    const read = (query: string) => GET(new NextRequest("http://localhost/api/observing/snapshot?model=best_match&" + query));
    const warm = await read("date=2026-12-31&days=3&coverage=outlook&time=2027-01-01T03:00&refresh=1");
    expect(warm.status).toBe(200);
    expect((await warm.json()).stale).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(12);
    for (const date of ["2027-01-01", "2027-01-02", "2027-01-03"]) {
      const daily = await (await read("cache_only=1&date=" + date)).json();
      expect(daily.date).toBe(date);
      expect(daily.focusTime).toBeUndefined();
      expect(Object.keys(daily.sites)).toHaveLength(282);
      const focus = await (await read("cache_only=1&date=" + date + "&time=" + date + "T20:00")).json();
      expect(focus.focusTime).toBe(date + "T20:00");
      expect(Object.keys(focus.focusScores)).toHaveLength(282);
      expect((await read("cache_only=1&date=" + date + "&time=" + date + "T21:00")).status).toBe(429);
    }
    vi.advanceTimersByTime(31 * 60_000);
    expect((await (await read("cache_only=1&date=2027-01-03")).json()).stale).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(12);
  });

  it.each([4, 5, 6])("carries D+%i dawn through the route and score without changing Finder's overnight window", async (forecastOffset) => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-18T00:00:00.000Z"));
    const today = getShanghaiDate();
    const date = addFinderDays(today, forecastOffset);
    const nextDate = addFinderDays(date, 1);
    snapshotDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "fireglow-window-"));
    vi.stubEnv("OBSERVING_SNAPSHOT_DIR", snapshotDirectory);
    // Keep the solar-time assertion deterministic while using a real catalog
    // identifier that is also returned by the live Finder weather pipeline.
    vi.doMock("@/lib/observingSitePresentation", () => ({
      OBSERVING_SITES: [{ id: FINDER_LOCATIONS[0]!.id, latitude: 30, longitude: 110 }],
    }));

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input)).searchParams;
      const latitudes = params.get("latitude")!.split(",").map(Number);
      const longitudes = params.get("longitude")!.split(",").map(Number);
      const startDate = params.get("start_date")!;
      const endDate = params.get("end_date")!;
      const times: string[] = [];
      for (let current = startDate; current <= endDate; current = addFinderDays(current, 1)) {
        for (let hour = 0; hour < 24; hour += 1) {
          times.push(`${current}T${String(hour).padStart(2, "0")}:00`);
        }
      }
      const isDawn = (time: string) => {
        const hour = Number(time.slice(11, 13));
        return hour >= 4 && hour <= 6;
      };
      const low = times.map((time) => {
        if (time.slice(0, 10) === date && isDawn(time)) return 5;
        if (time.slice(0, 10) === date && Number(time.slice(11, 13)) <= 9) return null;
        return 0;
      });
      const mid = times.map((time) => {
        if (time.slice(0, 10) === date && isDawn(time)) return 40;
        if (time.slice(0, 10) === date && Number(time.slice(11, 13)) <= 9) return null;
        return 0;
      });
      const high = times.map((time) => {
        if (time.slice(0, 10) === date && isDawn(time)) return 20;
        if (time.slice(0, 10) === date && Number(time.slice(11, 13)) <= 9) return null;
        if (time.slice(0, 10) === nextDate && isDawn(time)) return 90;
        return 0;
      });
      const values = (value: number) => times.map(() => value);
      return Response.json(latitudes.map((latitude, index) => ({
        latitude,
        longitude: longitudes[index],
        elevation: 1200,
        timezone: "Asia/Shanghai",
        utc_offset_seconds: 28_800, hourly_units: providerUnits(),
        hourly: {
          time: times,
          relative_humidity_2m: values(60),
          dew_point_2m: values(10),
          precipitation_probability: values(0),
          weather_code: values(1),
          cloud_cover: times.map((_, timeIndex) => (low[timeIndex] ?? 0) + (mid[timeIndex] ?? 0) + (high[timeIndex] ?? 0)),
          cloud_cover_low: low,
          cloud_cover_mid: mid,
          cloud_cover_high: high,
          precipitation: values(0),
          visibility: values(20_000),
          wind_speed_10m: values(1),
          wind_gusts_10m: values(2),
          temperature_2m: values(15),
        },
      })));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { GET } = await import("@/app/api/fireglow/snapshot/route");
    const response = await GET(new NextRequest(
      `http://localhost/api/fireglow/snapshot?date=${date}&model=icon`,
    ));
    const body = await response.json() as {
      date: string;
      sites: Record<string, { morning: { score: number | null; midCloud: number | null; highCloud: number | null; peakTime: string | null } }>;
    };

    expect(response.status).toBe(200);
    expect(body.date).toBe(date);
    const dawn = body.sites[FINDER_LOCATIONS[0]!.id]!.morning;
    expect(dawn.score).not.toBeNull();
    expect(dawn.midCloud).toBe(40);
    expect(dawn.highCloud).toBe(20);
    expect(["04:00", "05:00", "06:00"]).toContain(dawn.peakTime);
    const fireGlowFetchCount = fetchMock.mock.calls.length;
    expect(fireGlowFetchCount).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.slice(0, fireGlowFetchCount).every(([input]) =>
      new URL(String(input)).searchParams.get("end_date") === date,
    )).toBe(true);

    if (forecastOffset === 4) {
      const query = "http://localhost/api/fireglow/snapshot?date=" + date + "&model=icon";
      vi.advanceTimersByTime(26 * 60_000);
      expect((await GET(new NextRequest(query))).headers.get("X-Fireglow-Cache")).toBe("memory");
      vi.advanceTimersByTime(60_000);
      const old = await (await GET(new NextRequest(query + "&cache_only=1"))).json();
      expect(old.stale).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(fireGlowFetchCount);
      const renewed = await (await GET(new NextRequest(query))).json();
      expect(renewed.stale).toBe(false);
      expect(renewed.provenance).not.toEqual(old.provenance);
      expect(fetchMock).toHaveBeenCalledTimes(fireGlowFetchCount * 2);
    }
    const beforeFinder = fetchMock.mock.calls.length;
    const { fetchFinderWeatherRange } = await import("@/lib/stargazingFinderWeather");
    const finder = await fetchFinderWeatherRange([date], new AbortController().signal, true, "icon");
    const finderTimes = finder[date]!.data[FINDER_LOCATIONS[0]!.id]!.hourly!.time;
    expect(finderTimes[0]).toBe(`${date}T07:00`);
    expect(finderTimes.at(-1)).toBe(`${nextDate}T15:00`);
    expect(fetchMock.mock.calls.slice(beforeFinder).every(([input]) =>
      new URL(String(input)).searchParams.get("end_date") === nextDate,
    )).toBe(true);
  });
});
