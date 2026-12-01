// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { useLayoutEffect, useMemo } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forecastExpiryDeadlines, useDataExpiry } from "@/hooks/useDataExpiry";
import { MAX_FORECAST_AGE_MS } from "@/lib/forecastIntegrity";
import type { LocationForecast } from "@/lib/types";

const NOW = Date.parse("2026-11-28T00:00:00Z");
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("rechecks a source that expires between render and passive effect installation", () => {
  const deadlines = [NOW + 101];
  const fetch = vi.spyOn(globalThis, "fetch");
  const hook = renderHook(() => {
    const revision = useDataExpiry(deadlines);
    const status = useMemo(() => Date.now() >= deadlines[0] ? "expired" : "fresh", [revision]);
    useLayoutEffect(() => { vi.setSystemTime(NOW + 101); }, []);
    return { revision, status };
  });
  expect(hook.result.current.status).toBe("expired");
  expect(hook.result.current.revision).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
  hook.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("re-evaluates only at successive deadlines and on visible resume, without fetching", () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const deadlines = [NOW + 101, NOW + 201, NaN, NOW - 1];
  const hook = renderHook(() => useDataExpiry(deadlines));
  expect(hook.result.current).toBe(0);
  act(() => vi.advanceTimersByTime(100));
  expect(hook.result.current).toBe(0);
  act(() => vi.advanceTimersByTime(1));
  expect(hook.result.current).toBe(1);
  act(() => vi.advanceTimersByTime(100));
  expect(hook.result.current).toBe(2);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(hook.result.current).toBe(3);
  expect(fetch).not.toHaveBeenCalled();
  hook.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("re-arms a previously consumed deadline after the clock moves back on resume", () => {
  const deadlines = [NOW + 101];
  const hook = renderHook(() => useDataExpiry(deadlines));
  act(() => vi.advanceTimersByTime(101));
  expect(hook.result.current).toBe(1);
  vi.setSystemTime(NOW);
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(hook.result.current).toBe(2);
  act(() => vi.advanceTimersByTime(101));
  expect(hook.result.current).toBe(3);
  hook.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("reports a newly supplied expired deadline once without a timer loop", () => {
  const future = [NOW + 1_000];
  const old = [NOW - 1];
  const hook = renderHook(({ deadlines }) => useDataExpiry(deadlines), { initialProps: { deadlines: future } });
  hook.rerender({ deadlines: old });
  expect(hook.result.current).toBe(1);
  act(() => vi.advanceTimersByTime(60_000));
  expect(hook.result.current).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});

it("preserves all three forecast source clocks and ignores invalid timestamps", () => {
  const forecast = { fetchedAt: "2026-11-28T00:00:00Z", metadata: {
    fetchedAt: "2026-11-27T23:00:00Z", sourceFetchedAt: "2026-11-27T22:00:00Z",
  } } as LocationForecast;
  expect(forecastExpiryDeadlines([forecast, null])).toEqual([
    NOW + MAX_FORECAST_AGE_MS + 1,
    NOW - 3_600_000 + MAX_FORECAST_AGE_MS + 1,
    NOW - 7_200_000 + MAX_FORECAST_AGE_MS + 1,
  ]);
  expect(forecastExpiryDeadlines([{ ...forecast, fetchedAt: "2026-11-28T00:00:00", metadata: undefined }])).toEqual([]);
});
