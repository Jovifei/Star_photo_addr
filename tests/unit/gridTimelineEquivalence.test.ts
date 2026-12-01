import { describe, expect, it } from "vitest";
import { buildGridTimelineHours } from "@/components/CloudTimeline";
import { normalizeEpochHours, resolveWallHour } from "@/lib/absoluteForecastTime";
import { aggregateForecastHour } from "@/lib/cloudGrid";
import type { CloudGridData, HourWeather } from "@/lib/types";

// Preserve the prior independent algorithm as the numerical/clock oracle.
function previous(grid: CloudGridData | null, timeZone?: string): HourWeather[] {
  const source = grid?.forecasts[0];
  if (!grid || !source || !timeZone) return [];
  if (source.metadata?.timeAxisVersion === "epoch-v1") {
    if (grid.forecasts.some(f => f.metadata?.timeAxisVersion !== "epoch-v1")) return [];
    try {
      const clocks = grid.forecasts.map(f => ({ timezone: f.timezone, hours: normalizeEpochHours(f.hourly.map(h => h.epochSeconds!), timeZone) }));
      const clock = clocks.find(c => c.timezone === timeZone) ?? clocks.find(c => c.hours.length && c.hours.every(h => h.time.endsWith(":00")));
      return (clock?.hours ?? []).map(c => ({ ...aggregateForecastHour(grid.forecasts.map(f => f.hourly.find(h => h.epochSeconds === c.epochSeconds)), c.time), ...c }));
    } catch { return []; }
  }
  if (source.metadata?.timeAxisVersion !== undefined || source.timezone !== timeZone ||
      grid.forecasts.some(f => f.metadata?.timeAxisVersion !== undefined || f.timezone !== timeZone || f.utcOffsetSeconds !== source.utcOffsetSeconds)) return [];
  return source.hourly.map(h => aggregateForecastHour(grid.forecasts.map(f => resolveWallHour(f.hourly, h.time) ?? undefined), h.time) ?? { time: h.time });
}

function fixture(count = 25, hours = 168): CloudGridData {
  const epochs = Array.from({ length: hours }, (_, i) => Date.parse("2026-10-31T00:00:00Z") / 1000 + i * 3600);
  return {
    model: "gfs", samples: [], bounds: { north: 40, south: 30, east: 120, west: 110 }, nightKeys: [], fetchedAt: "2026-10-31T00:00:00Z",
    forecasts: Array.from({ length: count }, (_, i) => ({
      locationId: String(i), timezone: i % 2 ? "Asia/Tokyo" : "Asia/Shanghai", utcOffsetSeconds: i % 2 ? 32400 : 28800,
      modelLatitude: 35, modelLongitude: 115, modelElevation: 0, fetchedAt: "2026-10-31T00:00:00Z",
      metadata: { source: "Open-Meteo", model: "gfs", timeAxisVersion: "epoch-v1", fetchedAt: "2026-10-31T00:00:00Z", stale: false, units: {} },
      hourly: epochs.map((epochSeconds, j) => ({ time: "unused", epochSeconds, cloudCover: j % 9 ? (i + j) % 101 : null, windDirection: (i * 37 + j) % 360, temperature: i - j / 10 })),
    })),
  };
}

describe("grid timeline derivation equivalence", () => {
  it("preserves legacy gaps, repeated wall clocks and changed source data", () => {
    const grid = fixture(25, 168);
    for (const forecast of grid.forecasts) {
      delete forecast.metadata!.timeAxisVersion;
      forecast.timezone = "Asia/Shanghai";
      forecast.utcOffsetSeconds = 28800;
      forecast.hourly = normalizeEpochHours(forecast.hourly.map(h => h.epochSeconds!), "Asia/Shanghai")
        .map((clock, i) => ({ ...forecast.hourly[i], ...clock }));
      forecast.hourly.splice(5, 0, { ...forecast.hourly[4], temperature: 99 });
    }
    grid.forecasts[1].hourly.splice(8, 3);
    const before = structuredClone(grid);
    expect(buildGridTimelineHours(grid, "Asia/Shanghai")).toStrictEqual(previous(grid, "Asia/Shanghai"));
    expect(grid).toStrictEqual(before);
    grid.forecasts[3].hourly[4].temperature = 17;
    expect(buildGridTimelineHours(grid, "Asia/Shanghai")).toStrictEqual(previous(grid, "Asia/Shanghai"));
    grid.forecasts[2].utcOffsetSeconds = 0;
    expect(buildGridTimelineHours(grid, "Asia/Shanghai")).toStrictEqual([]);
  });

  it("preserves every value, clock and source when equal axes share normalization", () => {
    const grid = fixture(); const before = structuredClone(grid);
    for (const zone of ["Asia/Shanghai", "America/New_York", "Asia/Kolkata"]) expect(buildGridTimelineHours(grid, zone)).toStrictEqual(previous(grid, zone));
    expect(grid).toStrictEqual(before);
    grid.forecasts[3].hourly[5].cloudCover = 17;
    expect(buildGridTimelineHours(grid, "Asia/Shanghai")).toStrictEqual(previous(grid, "Asia/Shanghai"));
  });

  it("keeps uneven, missing and malformed absolute axes fail-closed", () => {
    const uneven = fixture(4, 8); uneven.forecasts[1].hourly = uneven.forecasts[1].hourly.slice(2);
    expect(buildGridTimelineHours(uneven, "Asia/Shanghai")).toStrictEqual(previous(uneven, "Asia/Shanghai"));
    for (const value of [undefined, null, NaN, Infinity, "1793404800", 1793404800, -1e20]) {
      const grid = fixture(3, 3); grid.forecasts[1].hourly[1].epochSeconds = value as number;
      expect(buildGridTimelineHours(grid, "Asia/Shanghai")).toStrictEqual(previous(grid, "Asia/Shanghai"));
    }
    const zero = fixture(2, 1); zero.forecasts[0].timezone = "Asia/Tokyo";
    zero.forecasts[1].timezone = "Asia/Shanghai";
    zero.forecasts[0].hourly[0].epochSeconds = -0; zero.forecasts[1].hourly[0].epochSeconds = 0;
    expect(buildGridTimelineHours(zero, "Asia/Shanghai")).toStrictEqual(previous(zero, "Asia/Shanghai"));
  });
});
