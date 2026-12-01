// @vitest-environment jsdom
import { createElement, Fragment } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CloudGridData, Location, LocationForecast } from "@/lib/types";
import { evaluateNight } from "@/lib/scoring";

const { requestForecastResponse } = vi.hoisted(() => ({ requestForecastResponse: vi.fn() }));
vi.mock("@/lib/forecastClient", async (original) => ({ ...await original<object>(), requestForecastResponse }));
import { forecastCacheKey, StoreProvider, useStore } from "@/lib/store";
import ForecastAvailability from "@/components/workspace/ForecastAvailability";

let current: ReturnType<typeof useStore>;
function Probe() { current = useStore(); return null; }

afterEach(() => { cleanup(); localStorage.clear(); requestForecastResponse.mockReset(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("expires retained point, cache and grid data without a new request or changing source times", async () => {
  vi.useFakeTimers();
  // Isolate expiry from the existing visible-tab five-minute weather recheck.
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const now = Date.parse("2026-11-28T12:00:00Z");
  vi.setSystemTime(now);
  const fetchedAt = new Date(now).toISOString();
  const sourceFetchedAt = new Date(now - 4 * 60 * 60_000).toISOString();
  const gridSource = new Date(now - 5 * 60 * 60_000).toISOString();
  const location: Location = { id: "site", name: "机位", latitude: 40, longitude: 116, elevation: 1000, source: "搜索" };
  const forecast: LocationForecast = {
    locationId: location.id, requestedLatitude: 40, requestedLongitude: 116,
    modelLatitude: 40, modelLongitude: 116, modelElevation: 1000, timezone: "Asia/Shanghai", utcOffsetSeconds: 28800, fetchedAt,
    metadata: { source: "Open-Meteo", model: "gfs", fetchedAt, sourceFetchedAt, stale: false, units: {} },
    hourly: Array.from({ length: 10 }, (_, index) => ({
      time: index < 4 ? `2026-11-28T${20 + index}:00` : `2026-11-29T0${index - 4}:00`,
      temperature: 15, humidity: 60, dewPoint: 8, precipitationProbability: 0, precipitation: 0,
      weatherCode: 0, cloudCover: 10, cloudLow: 5, cloudMid: 5, cloudHigh: 5, visibility: 20000, windSpeed: 2, windGust: 4,
    })),
  };
  const grid: CloudGridData = { samples: [], bounds: { north: 40, south: 40, east: 116, west: 116 }, forecasts: [forecast], nightKeys: ["2026-11-28"], fetchedAt, sourceFetchedAt: gridSource, stale: false, model: "gfs" };
  const requestTimes: number[] = [];
  requestForecastResponse.mockImplementation(async () => {
    requestTimes.push(Date.now());
    return { data: { locations: [forecast], metadata: forecast.metadata }, stale: false };
  });
  render(createElement(StoreProvider, { initialNow: fetchedAt, children: createElement(Fragment, null, createElement(Probe), createElement(ForecastAvailability)) }));
  await act(async () => {
    current.setCloud({ model: "gfs" });
    await current.selectLocation(location, "gfs");
    current.cacheForecast(location.id, forecast);
    current.setCloudGrid(grid);
  });

  expect(current.state.forecast?.metadata?.stale).toBe(false);
  expect(current.state.cloudGrid?.stale).toBe(false);
  expect(evaluateNight(current.state.forecast!, location, "2026-11-28")).not.toBeNull();
  const initialCalls = requestForecastResponse.mock.calls.length;
  const initialCache = current.state.forecastCache;

  act(() => { vi.advanceTimersByTime(60 * 60_000); });
  expect(current.state.cloudGrid?.stale).toBe(false);
  act(() => { vi.advanceTimersByTime(1); });
  expect(current.state.cloudGrid?.stale).toBe(true);
  expect(current.state.cloudGrid?.sourceFetchedAt).toBe(gridSource);
  expect(current.state.forecast?.metadata?.stale).toBe(false);

  act(() => { vi.advanceTimersByTime(60 * 60_000 - 1); });
  expect(current.state.forecast?.metadata?.stale).toBe(false);
  act(() => { vi.advanceTimersByTime(1); });
  expect(current.state.forecast?.metadata?.stale).toBe(true);
  expect(current.state.forecastAvailability).toMatchObject({ freshnessStatus: "expired", error: null });
  expect(screen.getByTestId("forecast-availability").textContent).toContain("天气资料已过期");
  expect(screen.getByTestId("forecast-availability").textContent).not.toContain("刷新失败");
  expect(screen.getByTestId("forecast-availability").textContent).not.toContain("使用最近成功数据");
  expect(current.state.forecast?.metadata?.sourceFetchedAt).toBe(sourceFetchedAt);
  expect(current.state.forecast?.fetchedAt).toBe(fetchedAt);
  expect(current.state.forecastCache).not.toBe(initialCache);
  expect(current.state.forecastCache.get(forecastCacheKey(location.id, "gfs"))?.metadata?.stale).toBe(true);
  expect(evaluateNight(current.state.forecast!, location, "2026-11-28")).toBeNull();
  expect(forecast.metadata?.stale).toBe(false);
  expect(forecast.metadata?.sourceFetchedAt).toBe(sourceFetchedAt);
  expect(requestTimes.map((time) => time - now)).toEqual(Array(initialCalls).fill(0));
});

it("does not fetch when a visible point crosses its source deadline", async () => {
  vi.useFakeTimers();
  const now = Date.parse("2026-11-28T12:00:00Z");
  vi.setSystemTime(now);
  const fetchedAt = new Date(now).toISOString();
  const sourceFetchedAt = new Date(now - 6 * 60 * 60_000 + 30_000).toISOString();
  const location: Location = { id: "site", name: "机位", latitude: 40, longitude: 116, elevation: 1000, source: "搜索" };
  const forecast: LocationForecast = { locationId: location.id, modelLatitude: 40, modelLongitude: 116, modelElevation: 1000,
    timezone: "Asia/Shanghai", utcOffsetSeconds: 28800, fetchedAt,
    metadata: { source: "Open-Meteo", model: "gfs", fetchedAt, sourceFetchedAt, stale: false, units: {} }, hourly: [] };
  requestForecastResponse.mockResolvedValue({ data: { locations: [forecast], metadata: forecast.metadata }, stale: false });
  render(createElement(StoreProvider, { initialNow: fetchedAt, children: createElement(Probe) }));
  await act(async () => { current.setCloud({ model: "gfs" }); await current.selectLocation(location, "gfs"); });
  const initialCalls = requestForecastResponse.mock.calls.length;
  act(() => { vi.advanceTimersByTime(30_001); });
  expect(current.state.forecast?.metadata?.stale).toBe(true);
  expect(current.state.forecast?.metadata?.sourceFetchedAt).toBe(sourceFetchedAt);
  expect(requestForecastResponse).toHaveBeenCalledTimes(initialCalls);
});

it.each(["missing-source", "missing-metadata"] as const)("keeps %s unknown and preserves the existing error", async (missing) => {
  vi.useFakeTimers();
  const now = Date.parse("2026-11-28T12:00:00Z");
  vi.setSystemTime(now);
  const fetchedAt = new Date(now).toISOString();
  const location: Location = { id: "site", name: "机位", latitude: 40, longitude: 116, elevation: 1000, source: "搜索" };
  // Older or malformed responses can contain null despite the current static type.
  const metadata = missing === "missing-source"
    ? { source: "Open-Meteo" as const, model: "icon" as const, fetchedAt, sourceFetchedAt: null as unknown as string, stale: false, units: {} }
    : undefined;
  const forecast: LocationForecast = { locationId: location.id, modelLatitude: 40, modelLongitude: 116, modelElevation: 1000,
    timezone: "Asia/Shanghai", utcOffsetSeconds: 28800, fetchedAt, metadata, hourly: [] };
  requestForecastResponse.mockResolvedValue({ data: { locations: [forecast], metadata }, stale: false });
  render(createElement(StoreProvider, { initialNow: fetchedAt, children: createElement(Fragment, null, createElement(Probe), createElement(ForecastAvailability)) }));
  await act(async () => { current.setCloud({ model: "gfs" }); await current.selectLocation(location, "gfs"); });
  expect(current.state.forecastAvailability.error).toContain(missing === "missing-source" ? "模型与当前选择不一致" : "缺少模型身份");
  expect(current.state.forecastAvailability.staleInUse).toBe(true);
  expect(current.state.forecastAvailability.freshnessStatus).toBe("unknown");
  expect(screen.getByTestId("forecast-availability").textContent).toContain("天气来源时间待核");
  expect(screen.getByTestId("forecast-availability").textContent).not.toContain("使用最近成功数据");
  if (missing === "missing-source") {
    expect(current.state.forecast?.metadata).toMatchObject({ sourceFetchedAt: null, stale: true });
  } else {
    expect(current.state.forecast?.metadata).toBeUndefined();
  }
  expect(evaluateNight(current.state.forecast!, location, "2026-11-28")).toBeNull();
});
