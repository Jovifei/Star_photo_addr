import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCloudSeaSnapshot } from "@/lib/cloudsea";
import { CLOUD_SEA_SITES } from "@/lib/cloudseaSites";
import { selectCloudSeaWindow } from "@/lib/cloudseaWindowSelection";
import * as pressure from "@/lib/pressure";
import { providerUnits } from "../fixtures/providerUnits";

const dates = ["2026-12-05", "2026-12-06", "2026-12-07"];
const locations = [
  { id: "ridge", latitude: 30.27, longitude: 119.31 },
  { id: "peak", latitude: 29.82, longitude: 118.24 },
];
const hour = (date: string) => Date.parse(date + "T00:00:00+08:00") / 1000;

function row(series: number[], lowCloud: Array<number | null>, elevation = 775) {
  const hourly: Record<string, Array<number | null>> = {
    time: series,
    cloud_cover_low: lowCloud,
    cloud_cover_mid: series.map(() => 15),
    cloud_cover_high: series.map(() => 5),
    relative_humidity_2m: series.map(() => 85),
    wind_speed_10m: series.map(() => 2),
    precipitation: series.map(() => 0),
  };
  for (const level of pressure.PRESSURE_LEVELS) {
    hourly["cloud_cover_" + level + "hPa"] = series.map(() => 10);
    hourly["relative_humidity_" + level + "hPa"] = series.map(() => 50);
    hourly["temperature_" + level + "hPa"] = series.map(() => 5);
    hourly["geopotential_height_" + level + "hPa"] = series.map(() => 100 + (1000 - level) * 10);
  }
  return {
    latitude: 30.25,
    longitude: 119.25,
    elevation,
    timezone: "Asia/Shanghai",
    utc_offset_seconds: 28800,
    hourly,
    hourly_units: providerUnits("unixtime"),
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("opt-in CloudSea GFS date-range acquisition", () => {
  it("requires explicit experimental opt-in before dispatch", async () => {
    vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    expect(pressure.fetchCloudSeaPressureBatchByDate).toEqual(expect.any(Function));
    await expect(pressure.fetchCloudSeaPressureBatchByDate(locations, dates)).rejects.toThrow(/实验未启用/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("splits at Shanghai midnight and repairs only the site-day missing an entire surface field", async () => {
    vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "1");
    vi.stubEnv("STARPHOTO_OPEN_METEO_METRICS", "1");
    const usageLog = vi.spyOn(console, "info").mockImplementation(() => {});
    const [first, middle, last] = dates.map(hour);
    const series = [first, middle - 3600, middle, last - 3600, last];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input)).searchParams;
      if (params.get("models") === "ncep_gfs013") {
        expect(params.get("latitude")).toBe("30.27");
        expect(params.get("start_date")).toBe(dates[1]);
        expect(params.get("end_date")).toBe(dates[1]);
        return Response.json(row([middle, last - 3600], [81, 82], 791));
      }
      expect(params.get("models")).toBe("ncep_gfs025");
      expect(params.get("start_date")).toBe(dates[0]);
      expect(params.get("end_date")).toBe(dates[2]);
      expect(params.get("timeformat")).toBe("unixtime");
      expect(params.get("wind_speed_unit")).toBe("ms");
      expect(params.get("elevation")).toBe("nan,nan");
      return Response.json([
        row(series, [11, 12, null, null, 31]),
        row(series, [41, 42, 43, 44, 45]),
      ]);
    });
    vi.stubGlobal("fetch", fetcher);

    const result = await pressure.fetchCloudSeaPressureBatchByDate(locations, dates);
    expect(Object.keys(result)).toEqual(dates);
    expect(result[dates[0]].surface?.ridge.cloud_cover_low).toEqual([11, 12]);
    expect(result[dates[1]].surface?.ridge).toMatchObject({
      cloud_cover_low: [81, 82],
      sourceGrid: { providerModel: "ncep_gfs013", elevation: 791 },
    });
    expect(result[dates[1]].surface?.peak).toMatchObject({
      cloud_cover_low: [43, 44],
      sourceGrid: { providerModel: "ncep_gfs025", elevation: 775 },
    });
    expect(result[dates[2]].surface?.ridge.cloud_cover_low).toEqual([31]);
    for (const date of dates) {
      expect(result[date].data.ridge).toMatchObject({ nativeGridElevationM: 775, providerModel: "ncep_gfs025" });
      expect(result[date].data.ridge.hourly.map((entry) => entry.time)).toEqual(
        date === dates[2] ? [date + "T00:00"] : [date + "T00:00", date + "T23:00"],
      );
    }
    expect(fetcher).toHaveBeenCalledTimes(2);
    const dispatched = usageLog.mock.calls.map(([, payload]) => JSON.parse(String(payload)))
      .filter((usage) => usage.event === "http-attempt");
    expect(dispatched).toEqual([
      expect.objectContaining({ model: "ncep_gfs025", days: 3, estimatedWeight: 45 }),
      expect.objectContaining({ model: "ncep_gfs013", days: 1, estimatedWeight: 1 }),
    ]);
  });

  it("keeps neighboring dates usable when a middle day has no usable pressure profile or ground row", async () => {
    vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "1");
    const [first, , last] = dates.map(hour);
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).searchParams.get("models") === "ncep_gfs013") {
        return Response.json({ reason: "surface unavailable" }, { status: 400 });
      }
      return Response.json(row([first, last], [10, 20]));
    });
    vi.stubGlobal("fetch", fetcher);
    const result = await pressure.fetchCloudSeaPressureBatchByDate([locations[0]], dates);

    expect(result[dates[0]].data.ridge).toBeDefined();
    expect(result[dates[1]].data.ridge).toBeUndefined();
    expect(result[dates[1]].errors.ridge).toMatch(/日期/);
    expect(result[dates[1]].surfaceErrors?.ridge).toEqual(expect.any(String));
    expect(result[dates[2]].data.ridge).toBeDefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    { invalid: [] },
    { invalid: ["2026-12-05", "2026-12-07"] },
    { invalid: ["2026-12-05", "2026-12-05"] },
    { invalid: ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"] },
    { invalid: ["2026-02-30"] },
  ])("rejects invalid dates $invalid before dispatch", async ({ invalid }) => {
    vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "1");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    await expect(pressure.fetchCloudSeaPressureBatchByDate(locations, invalid)).rejects.toThrow(/日期/);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("withholds misaligned pressure while retaining surface, even if the field length matches one day", async () => {
    vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "1");
    const broken = row(dates.map(hour), [11, 21, 31]);
    broken.hourly.cloud_cover_1000hPa = [77];
    const fetcher = vi.fn(async () => Response.json(broken));
    vi.stubGlobal("fetch", fetcher);
    const result = await pressure.fetchCloudSeaPressureBatchByDate([locations[0]], dates);

    for (const date of dates) {
      expect(result[date].data.ridge).toBeUndefined();
      expect(result[date].errors.ridge).toMatch(/cloud_cover_1000hPa.*时间轴无效/);
      expect(result[date].surface?.ridge).toBeDefined();
    }
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([{ invalid: [hour(dates[0]), hour(dates[0])] }, { invalid: [hour("2026-12-04"), hour(dates[0])] }])(
    "withholds invalid rows when the source sends duplicate epochs or an unrequested Shanghai date",
    async ({ invalid }) => {
      vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "1");
      const fetcher = vi.fn(async () => Response.json(row(invalid, [10, 20])));
      vi.stubGlobal("fetch", fetcher);
      const result = await pressure.fetchCloudSeaPressureBatchByDate([locations[0]], [dates[0]]);

      expect(result[dates[0]].data.ridge).toBeUndefined();
      expect(result[dates[0]].surface?.ridge).toBeUndefined();
      expect(result[dates[0]].errors.ridge).toMatch(/时间轴|日期/);
    },
  );

  it("replays all 324 catalog windows and three-day rankings from the same mocked GFS fields", async () => {
    vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "1");
    vi.stubEnv("STARPHOTO_OPEN_METEO_METRICS", "1");
    vi.stubEnv("OBSERVING_SNAPSHOT_DIR", "");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T12:00:00+08:00"));
    const usageLog = vi.spyOn(console, "info").mockImplementation(() => {});
    const catalog = new Map(CLOUD_SEA_SITES.map((site, index) =>
      [site.latitude + "|" + site.longitude, index]
    ));
    expect(catalog.size).toBe(54);

    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const params = new URL(String(input)).searchParams;
      const model = params.get("models");
      expect(["ncep_gfs025", "ncep_gfs013"]).toContain(model);
      const from = dates.indexOf(params.get("start_date") ?? "");
      const end = dates.indexOf(params.get("end_date") ?? "");
      expect(from).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThanOrEqual(from);
      const latitudes = params.get("latitude")!.split(",");
      const longitudes = params.get("longitude")!.split(",");
      const series = dates.slice(from, end + 1).flatMap(date =>
        Array.from({ length: 24 }, (_, index) => hour(date) + index * 3600),
      );
      return Response.json(latitudes.map((latitude, index) => {
        const siteIndex = catalog.get(latitude + "|" + longitudes[index]);
        expect(siteIndex).toBeDefined();
        const lowCloud = series.map((_, offset) => {
          const dayIndex = from + Math.floor(offset / 24);
          const localHour = offset % 24;
          if (siteIndex === 0 && dayIndex === 0) return 0;
          if (siteIndex === 1 && dayIndex === 1 && model === "ncep_gfs025") return null;
          if (siteIndex === 2 && dayIndex === 2 && localHour >= 17) return null;
          return (siteIndex! + dayIndex * 7 + Math.floor(localHour / 12) * 3) % 20;
        });
        return {
          ...row(series, lowCloud, model === "ncep_gfs025" ? 775 : 791),
          latitude: Number(latitude),
          longitude: Number(longitudes[index]),
        };
      }));
    });
    vi.stubGlobal("fetch", fetcher);

    const replay = async (ranged: boolean) => {
      const start = usageLog.mock.calls.length;
      const byDate = Object.fromEntries(dates.map(date => [date, { data: {}, surface: {}, errors: {} }]));
      for (let offset = 0; offset < CLOUD_SEA_SITES.length; offset += 18) {
        // Isolate quota history while keeping every source and snapshot at the same test instant.
        vi.resetModules();
        const loader = await import("@/lib/pressure");
        const chunk = CLOUD_SEA_SITES.slice(offset, offset + 18);
        const range = ranged ? await loader.fetchCloudSeaPressureBatchByDate(chunk, dates) : null;
        for (const date of dates) {
          const batch = range?.[date] ?? await loader.fetchPressureForecastBatch(chunk, date, undefined, "gfs", true);
          Object.assign(byDate[date].data, batch.data);
          Object.assign(byDate[date].surface, batch.surface);
          Object.assign(byDate[date].errors, batch.errors);
        }
      }
      const usage = usageLog.mock.calls.slice(start).map(([, payload]) => JSON.parse(String(payload)))
        .filter(entry => entry.event === "http-attempt");
      return {
        snapshots: dates.map(date => buildCloudSeaSnapshot(
          date, "gfs", { [date]: byDate[date].surface }, byDate[date].data, byDate[date].errors,
        )),
        gets: usage.length,
        estimatedWeight: usage.reduce((sum, entry) => sum + entry.estimatedWeight, 0),
      };
    };

    const daily = await replay(false);
    const range = await replay(true);
    expect(fetcher).toHaveBeenCalledTimes(daily.gets + range.gets);
    expect([daily.gets, range.gets]).toEqual([10, 4]);
    expect([daily.estimatedWeight, range.estimatedWeight]).toEqual([1216, 1216]);
    expect(range.snapshots).toEqual(daily.snapshots);

    const phases = ["morning", "evening"] as const;
    const rank = (snapshots: typeof range.snapshots, phase: typeof phases[number]) =>
      CLOUD_SEA_SITES.map(({ id }) => {
        const best = selectCloudSeaWindow(snapshots.map(({ date, sites }) => ({ date, window: sites[id][phase] })))!;
        return { id, date: best.date, score: best.window.score };
      }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    for (const phase of phases) {
      const ranked = rank(range.snapshots, phase);
      expect(ranked).toHaveLength(54);
      expect(ranked).toEqual(rank(daily.snapshots, phase));
      expect(new Set(ranked.map(item => item.score)).size).toBeGreaterThan(1);
    }

    const windows = range.snapshots.flatMap(({ sites }) =>
      Object.values(sites).flatMap(site => phases.map(phase => site[phase])),
    );
    expect(windows).toHaveLength(324);
    expect(windows.every(window => window.coverage)).toBe(true);
    expect(windows.filter(window => window.score !== null)).toHaveLength(293);
    expect(windows.filter(window => window.score === null)).toHaveLength(31);
    const [zero, repaired, missing] = CLOUD_SEA_SITES;
    expect(range.snapshots[0].sites[zero.id].morning).toMatchObject({
      lowCloud: 0, score: 8, coverage: { expectedHours: 4, surfaceValidHours: 4, pressureHours: 4, scoreableHours: 4 },
    });
    expect(range.snapshots[1].provenance?.sourcesBySite[repaired.id]?.map(source => source.nativeGrid))
      .toEqual([expect.objectContaining({ providerModel: "ncep_gfs013", elevationM: 791 }),
        expect.objectContaining({ providerModel: "ncep_gfs025", elevationM: 775 })]);
    expect(range.snapshots[2].sites[missing.id].evening).toMatchObject({
      lowCloud: null, score: null, coverage: { expectedHours: 3, surfaceValidHours: 0, pressureHours: 0, scoreableHours: 0 },
    });
  });
  it("keeps P2's typed GFS013 cooldown receipt on the affected date without retrying", async () => {
    vi.stubEnv("STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT", "1");
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (new URL(String(input)).searchParams.get("models") === "ncep_gfs013") {
        return Response.json({ reason: "Too many requests" }, { status: 429, headers: { "Retry-After": "60" } });
      }
      return Response.json(row(dates.map(hour), [11, null, 31]));
    });
    vi.stubGlobal("fetch", fetcher);
    const result = await pressure.fetchCloudSeaPressureBatchByDate([locations[0]], dates);

    expect(result[dates[1]].surfaceLimit).toMatchObject({
      name: "OpenMeteoRateLimitError",
      limitSource: "upstream-429",
      retryAfterMs: expect.any(Number),
    });
    expect(result[dates[1]].surfaceErrors?.ridge).toMatch(/冷却/);
    expect(result[dates[1]].data.ridge).toBeDefined();
    expect(result[dates[0]].surfaceLimit).toBeUndefined();
    expect(result[dates[2]].surfaceLimit).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
