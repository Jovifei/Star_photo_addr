// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("leaflet", async () => ({ default: { divIcon: () => ({}), latLng: (await vi.importActual<typeof import("leaflet")>("leaflet")).latLng } }));
vi.mock("react-leaflet", () => ({
  Marker: ({ children }: { children: React.ReactNode }) => createElement("div", null, children),
  Tooltip: ({ children }: { children: React.ReactNode }) => createElement("span", null, children),
  useMap: () => ({ getContainer: () => document.getElementById("map") }),
}));
vi.mock("@/components/BortleFilterBar", () => ({ siteBortleColor: () => "black" }));
vi.mock("@/lib/store", () => ({ useStore: () => ({
  state: {
    cloudState: { model: "gfs", activeForecastTime: null }, selectedNight: "2026-11-28",
    dataRefreshRevision: 0, observingBortleLevels: [1], recommendedOnly: true,
    recommendationThreshold: 70, visibleRecommendationBands: ["priority"],
    selectedLocation: null, mapWorkspace: "tonight",
  }, selectLocation: vi.fn(),
}) }));
vi.mock("@/lib/observingSitePresentation", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/observingSitePresentation")>(),
  OBSERVING_SITES: [{ id: "site", name: "测试站点", latitude: 30, longitude: 120, bortle: 1 }],
}));

import ObservingSitesLayer from "@/components/ObservingSitesLayer";
import { MAX_FORECAST_AGE_MS, OBSERVATION_INTEGRITY_VERSION } from "@/lib/forecastIntegrity";

const NOW = Date.parse("2026-11-28T00:00:00Z");
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); document.body.innerHTML = '<div id="map"></div>'; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it.each(["generatedAt", "sourceFetchedAt"] as const)("withdraws a site when %s expires without requesting again", async (oldClock) => {
  const recent = new Date(NOW).toISOString();
  const older = new Date(NOW - MAX_FORECAST_AGE_MS + 60_000).toISOString();
  const snapshot = {
    date: "2026-11-28", model: "gfs", days: 1, generatedAt: recent, sourceFetchedAt: recent,
    integrityVersion: OBSERVATION_INTEGRITY_VERSION, stale: false, source: "local fixture",
    sites: { site: [{ score: 94, band: "priority", blockers: [] }] },
    [oldClock]: older,
  };
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => snapshot });
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => { render(createElement(ObservingSitesLayer)); });
  const map = document.getElementById("map")!;
  expect(map.dataset.observingSiteCount).toBe("1");
  expect(map.dataset.observingSnapshotStatus).toBe("available");
  expect(fetchMock).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(60_000));
  expect(map.dataset.observingSiteCount).toBe("1");
  act(() => vi.advanceTimersByTime(1));
  expect(map.dataset.observingSiteCount).toBe("0");
  expect(map.dataset.observingSnapshotStatus).toBe("degraded");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
