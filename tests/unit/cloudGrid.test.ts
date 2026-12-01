import { afterEach, describe, expect, it, vi } from "vitest";
import {
  averageLayer,
  aggregateForecastHour,
  bilinearInterpolate,
  cloudLayerValueToColor,
  forecastDaysForNight,
  generateGridBounds,
  getValuesAtTime,
  getCloudCoverAtTime,
  idwInterpolate,
  fetchCloudGrid,
} from "@/lib/cloudGrid";
import type { CloudGridData } from "@/lib/types";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Preserve the pre-optimization contract independently of the implementation.
function originalBilinear(u: number, v: number, values: Array<number | null | undefined>, rows: number, cols: number): number | null {
  if (rows < 1 || cols < 1 || values.length < rows * cols) return null;
  if (rows === 1 && cols === 1) return values[0] ?? null;
  const x = Math.max(0, Math.min(cols - 1, u)), y = Math.max(0, Math.min(rows - 1, v));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(cols - 1, x0 + 1), y1 = Math.min(rows - 1, y0 + 1);
  const tx = x - x0, ty = y - y0;
  const corners = [
    { value: values[y0 * cols + x0], weight: (1 - tx) * (1 - ty) },
    { value: values[y0 * cols + x1], weight: tx * (1 - ty) },
    { value: values[y1 * cols + x0], weight: (1 - tx) * ty },
    { value: values[y1 * cols + x1], weight: tx * ty },
  ].filter((corner) => typeof corner.value === "number" && Number.isFinite(corner.value));
  if (!corners.length) return null;
  const totalWeight = corners.reduce((sum, corner) => sum + corner.weight, 0);
  return totalWeight > 0 ? corners.reduce((sum, corner) => sum + (corner.value as number) * corner.weight, 0) / totalWeight : null;
}

describe("云图网格与时间轴", () => {
  it("为高、中、低云使用可区分的颜色并限制比例范围", () => {
    expect(cloudLayerValueToColor("high", 50)).toContain("121, 207, 226");
    expect(cloudLayerValueToColor("mid", 50)).toContain("212, 178, 115");
    expect(cloudLayerValueToColor("low", 50)).toContain("169, 155, 247");
    expect(cloudLayerValueToColor("high", -10)).toMatch(/, 0\.000\)$/);
    expect(cloudLayerValueToColor("high", 120)).toMatch(/, 0\.750\)$/);
  });

  it("IDW 在采样点返回原值，在中点平滑插值", () => {
    const points = [
      { x: 0, y: 0, value: 0 },
      { x: 10, y: 0, value: 100 },
    ];
    expect(idwInterpolate(0, 0, points)).toBe(0);
    expect(idwInterpolate(10, 0, points)).toBe(100);
    expect(idwInterpolate(5, 0, points)).toBeCloseTo(50);
  });

  it("双线性插值保持连续并跳过缺失角点", () => {
    expect(bilinearInterpolate(0.5, 0.5, [0, 100, 100, 0], 2, 2)).toBeCloseTo(50);
    expect(bilinearInterpolate(0.5, 0.5, [null, 100, null, null], 2, 2)).toBe(100);
    expect(bilinearInterpolate(0.5, 0.5, [null, null, null, null], 2, 2)).toBeNull();
  });

  it("与原始插值逐值一致，包括缺失角、极值和退化网格", () => {
    const cases = [NaN, Infinity, -Infinity, -1, -0, 0, 0.125, 0.5, 1, 1.999, 2, 4, 1e100];
    const values: Array<number | null | undefined> = [null, undefined, NaN, Infinity, -Infinity, -0, 0, 0.1, -37.25, 100, 1e200, -1e200];
    let seed = 0x18f31;
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; };
    for (const [rows, cols] of [[0, 2], [1, 1], [1, 2], [2, 1], [2, 2], [3, 5]]) {
      for (let sample = 0; sample < 80; sample += 1) {
        const length = sample % 7 === 0 ? Math.max(0, rows * cols - 1) : rows * cols;
        const grid = Array.from({ length }, () => values[Math.floor(random() * values.length)]);
        for (let index = 0; index < cases.length; index += 1) {
          const u = cases[index], v = sample % 2 ? cases[(index * 7 + sample) % cases.length] : random() * 6 - 2;
          expect(Object.is(bilinearInterpolate(u, v, grid, rows, cols), originalBilinear(u, v, grid, rows, cols))).toBe(true);
        }
      }
    }
    expect(Number.isNaN(bilinearInterpolate(0, 0, [NaN], 1, 1))).toBe(true);
    expect(bilinearInterpolate(0, 0, [null, 5, null, null], 2, 2)).toBeNull();
    for (const [rows, cols] of [[NaN, 2], [2, NaN], [Infinity, 2], [2, Infinity], [-Infinity, 2], [2, -Infinity]]) {
      expect(Object.is(bilinearInterpolate(0.25, 0.75, [1, 2, 3, 4], rows, cols), originalBilinear(0.25, 0.75, [1, 2, 3, 4], rows, cols))).toBe(true);
    }
  });

  it("支持 20:00 到次日 05:00 的第 10 档，并计算三层平均值", () => {
    const hourly = Array.from({ length: 10 }, (_, index) => ({
      time: index < 4
        ? `2026-08-12T${20 + index}:00`
        : `2026-08-13T0${index - 4}:00`,
      cloudHigh: index * 10,
      cloudMid: index * 5,
      cloudLow: 100 - index * 10,
    }));
    const grid = {
      samples: [{ latitude: 30, longitude: 120 }],
      bounds: { north: 30, south: 30, east: 120, west: 120 },
      nightKeys: ["2026-08-12"],
      forecasts: [{
        locationId: "test",
        modelLatitude: 30,
        modelLongitude: 120,
        modelElevation: 0,
        timezone: "Asia/Shanghai",
        utcOffsetSeconds: 28800,
        fetchedAt: "2026-08-07T00:00:00Z",
        hourly,
      }],
      fetchedAt: "2026-08-07T00:00:00Z",
      model: "icon",
    } satisfies CloudGridData;

    const finalTick = getValuesAtTime(grid, "2026-08-13T05:00");
    expect(finalTick).toEqual({ high: [90], mid: [45], low: [10] });
    expect(getCloudCoverAtTime(grid, "2026-08-13T05:00")).toEqual([null]);
    expect(averageLayer([10, 20, 30])).toBe(20);
    expect(averageLayer([null, undefined])).toBeNull();
  });

  it("网格回退小时保留矩阵需要的全部地面参数和缺失值", () => {
    const hour = aggregateForecastHour([
      {
        time: "2026-08-09T20:00",
        temperature: 28,
        dewPoint: 24,
        precipitation: 0.4,
        visibility: 18000,
        windSpeed: 2.2,
        windDirection: 350,
        cloudCover: 60,
      },
      {
        time: "2026-08-09T20:00",
        temperature: 30,
        dewPoint: 26,
        precipitation: 0.6,
        visibility: 22000,
        windSpeed: 1.8,
        windDirection: 10,
        cloudCover: 80,
      },
    ], "2026-08-09T20:00");

    expect(hour).toMatchObject({
      temperature: 29,
      dewPoint: 25,
      precipitation: 0.5,
      visibility: 20000,
      windSpeed: 2,
      cloudCover: 70,
    });
    expect(hour?.windDirection).toBeCloseTo(0);
    expect(aggregateForecastHour([undefined], "2026-08-09T20:00")).toBeNull();
  });

  it("远期夜晚会自动请求足够天数且不超过预报上限", () => {
    const now = new Date("2026-08-07T04:00:00Z");
    expect(forecastDaysForNight("2026-08-07", now)).toBe(2);
    expect(forecastDaysForNight("2026-08-12", now)).toBe(7);
    expect(forecastDaysForNight("2026-09-30", now)).toBe(16);
  });

  it("地图被拖到日期变更线外时，采样经度仍归一化到 [-180,180]", () => {
    // Simulate a Leaflet bounds whose east exceeds 180 (worldCopyJump disabled).
    const bounds = {
      getNorth: () => 60,
      getSouth: () => 20,
      getEast: () => 233,
      getWest: () => 80,
    };
    const { samples } = generateGridBounds(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      bounds as any,
      3,
      4,
    );
    for (const sample of samples) {
      expect(sample.longitude).toBeGreaterThanOrEqual(-180);
      expect(sample.longitude).toBeLessThanOrEqual(180);
      expect(sample.latitude).toBeGreaterThanOrEqual(-90);
      expect(sample.latitude).toBeLessThanOrEqual(90);
    }
    // The easternmost column should wrap, not be 233 which Open-Meteo rejects.
    const lons = samples.map((s) => s.longitude);
    expect(Math.max(...lons)).toBeLessThanOrEqual(180);
  });

  it("云图网格保留响应源时间和 stale，不用客户端当前时间洗新", async () => {
    const sourceFetchedAt = new Date(Date.now() - 2 * 60_000).toISOString();
    const metadata = { source: "Open-Meteo" as const, model: "icon" as const, fetchedAt: sourceFetchedAt, sourceFetchedAt, stale: false, units: {} };
    const forecast = {
      locationId: "grid-0", modelLatitude: 30, modelLongitude: 120, modelElevation: 0,
      requestedLatitude: 30, requestedLongitude: 120,
      timezone: "Asia/Shanghai", utcOffsetSeconds: 28_800, fetchedAt: sourceFetchedAt, metadata,
      hourly: [{ time: "2026-09-13T20:00", cloudCover: 8, cloudLow: 0, cloudMid: 3, cloudHigh: 4 }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ metadata, locations: [forecast] }, { headers: { "X-Data-Stale": "true" } })));
    const grid = await fetchCloudGrid([{ latitude: 30, longitude: 120 }], ["2026-09-13"], 1, "icon", 1, 1);
    expect(grid.fetchedAt).toBe(sourceFetchedAt);
    expect(grid.sourceFetchedAt).toBe(sourceFetchedAt);
    expect(grid.stale).toBe(true);
  });
});
