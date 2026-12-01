// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Location, LocationForecast } from "@/lib/types";

vi.mock("@/lib/scoring", () => { throw new Error("unavailable module"); });
vi.mock("@/lib/nightAstronomyFacts", () => ({ nightAstronomyFacts: vi.fn() }));
import { useNightEvidence } from "@/hooks/useNightEvidence";

it("withholds the score and reports a calculation failure when a module cannot load", async () => {
  const fetchedAt = new Date().toISOString();
  const location: Location = { id: "a", name: "a", latitude: 30, longitude: 120, elevation: null, source: "搜索" };
  const forecast: LocationForecast = { locationId: "a", modelLatitude: 30, modelLongitude: 120, modelElevation: 0, timezone: "Asia/Shanghai", utcOffsetSeconds: 28800, fetchedAt,
    metadata: { source: "Open-Meteo", model: "gfs", fetchedAt, stale: false, units: {} }, hourly: [] };
  const { result } = renderHook(() => useNightEvidence(forecast, location, "gfs", "2026-11-28"));
  await waitFor(() => expect(result.current.error).toBe(true));
  expect(result.current).toMatchObject({ evaluation: null, astronomyFacts: null, loading: false });
});
