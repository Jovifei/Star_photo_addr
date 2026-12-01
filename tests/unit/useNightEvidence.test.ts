// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Location, LocationForecast } from "@/lib/types";

const pending = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return { gate, release, loads: 0, evaluated: [] as string[] };
});
vi.mock("@/lib/scoring", async () => {
  pending.loads += 1;
  await pending.gate;
  return { evaluateNight: (_forecast: LocationForecast, location: Location) => { pending.evaluated.push(location.id); if (location.id === "throw") throw new Error("calculation failed"); return { score: location.id === "b" ? 83 : 22 }; } };
});
vi.mock("@/lib/nightAstronomyFacts", async () => {
  pending.loads += 1;
  await pending.gate;
  return { nightAstronomyFacts: (_forecast: LocationForecast, location: Location) => { if (location.id === "astro-throw") throw new Error("astronomy failed"); return { moonPhase: location.id }; } };
});

import { useNightEvidence } from "@/hooks/useNightEvidence";

const location = (id: string): Location => ({ id, name: id, latitude: 30, longitude: 120, elevation: null, source: "搜索" });
const forecast = (id: string): LocationForecast => {
  const fetchedAt = new Date().toISOString();
  return { locationId: id, modelLatitude: 30, modelLongitude: 120, modelElevation: 0, timezone: "Asia/Shanghai", utcOffsetSeconds: 28800, fetchedAt,
    metadata: { source: "Open-Meteo", model: "gfs", fetchedAt, stale: false, units: {} }, hourly: [] };
};

it("loads only for eligible point data and evaluates the latest point after a delayed import", async () => {
  const first = { forecast: null as LocationForecast | null, location: null as Location | null, model: "gfs" as const, night: "2026-11-28" };
  const { result, rerender } = renderHook((props) => useNightEvidence(props.forecast, props.location, props.model, props.night), { initialProps: first });
  await act(async () => { await Promise.resolve(); });
  expect(pending.loads).toBe(0);
  rerender({ ...first, forecast: forecast("a"), location: location("a") });
  await waitFor(() => expect(pending.loads).toBe(2));
  expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: true });
  rerender(first);
  expect(result.current.loading).toBe(false);
  const latest = forecast("b");
  rerender({ ...first, forecast: latest, location: location("b") });
  await act(async () => { pending.release(); await pending.gate; });
  await waitFor(() => expect(result.current.evaluation?.score).toBe(83));
  expect(result.current.astronomyFacts?.moonPhase).toBe("b");
  expect(pending.evaluated).not.toContain("a");

  rerender({ ...first, forecast: { ...latest, metadata: { ...latest.metadata!, stale: true } }, location: location("b") });
  expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: false });
  const expired = new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString();
  rerender({ ...first, forecast: { ...latest, fetchedAt: expired, metadata: { ...latest.metadata!, fetchedAt: expired } }, location: location("b") });
  expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: false });
  rerender({ ...first, forecast: latest, location: location("a") });
  expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: false });
  rerender({ ...first, forecast: { ...latest, metadata: { ...latest.metadata!, timeAxisVersion: "epoch-v1" } }, location: location("b") });
  expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: false });
  for (const id of ["throw", "astro-throw"]) {
    rerender({ ...first, forecast: forecast(id), location: location(id) });
    expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: false, error: true });
  }
  rerender({ ...first, forecast: latest, location: location("b") });
  expect(result.current).toMatchObject({ evaluation: { score: 83 }, error: false });

  vi.useFakeTimers();
  try {
    const now = Date.now();
    const fetchedAt = new Date(now).toISOString();
    const sourceFetchedAt = new Date(now - 4 * 60 * 60 * 1000).toISOString();
    const retained = { ...latest, fetchedAt, metadata: { ...latest.metadata!, fetchedAt, sourceFetchedAt } };
    rerender({ ...first, forecast: retained, location: location("b") });
    expect(result.current.evaluation?.score).toBe(83);
    act(() => { vi.advanceTimersByTime(2 * 60 * 60 * 1000); });
    expect(result.current.evaluation?.score).toBe(83);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: false });
  } finally {
    vi.useRealTimers();
  }
});
