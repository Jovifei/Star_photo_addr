// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_CLOUD_STATE } from "@/lib/constants";
const { evidence, state, setCloud } = vi.hoisted(() => ({ evidence: vi.fn(), state: { current: {} as Record<string, unknown> }, setCloud: vi.fn() }));
vi.mock("@/lib/store", () => ({ useStore: () => ({ state: state.current, setCloud, selectNight: vi.fn() }) }));
vi.mock("@/hooks/useNightEvidence", () => ({ useNightEvidence: evidence }));
import CloudTimeline from "@/components/CloudTimeline";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); evidence.mockReset(); setCloud.mockReset(); });

function setup() {
  const location = { id: "point", name: "太子尖", latitude: 30.1755988, longitude: 118.899697, elevation: 1500 };
  const forecast = { locationId: "point", timezone: "Asia/Shanghai", utcOffsetSeconds: 28800, fetchedAt: new Date().toISOString(), metadata: { model: "gfs", source: "Open-Meteo", fetchedAt: new Date().toISOString(), stale: false }, hourly: [{ time: "2026-11-29T17:00", cloudCover: 20, precipitation: 0, windSpeed: 3 }] };
  state.current = { cloudState: { ...DEFAULT_CLOUD_STATE, model: "gfs", activeForecastTime: "2026-11-29T16:00", enabled: true }, selectedNight: "2026-11-29", nightKeys: ["2026-11-29"], forecastWindowStart: "2026-11-29T17:00", cloudGrid: null, forecast, selectedLocation: location, satelliteFrames: [], mapWorkspace: "tonight" };
  evidence.mockReturnValue({ evaluation: null, astronomyFacts: null, loading: false, error: false });
  return { location, forecast };
}

it("keeps the hidden clock controller while loading details only when its view becomes visible", async () => {
  const { location, forecast } = setup();
  const fetch = vi.fn().mockImplementation(async () => ({ ok: true, json: async () => ({ hourly: [], frames: [] }) }));
  vi.stubGlobal("fetch", fetch);
  const view = render(createElement(CloudTimeline, { hidden: true }));
  expect(evidence).toHaveBeenLastCalledWith(null, location, "gfs", expect.any(String));
  expect(fetch).not.toHaveBeenCalled();
  expect(view.container.querySelector(".cloud-timeline[hidden]")).not.toBeNull();
  expect(setCloud).toHaveBeenCalledWith(expect.objectContaining({ activeForecastTime: "2026-11-29T17:00" }), "auto");
  view.rerender(createElement(CloudTimeline, { hidden: false }));
  expect(evidence).toHaveBeenLastCalledWith(forecast, location, "gfs", expect.any(String));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls.map(call => call[0])).toEqual(expect.arrayContaining(["/api/air-quality?lat=30.1755988&lng=118.899697&days=2", "/api/space-weather/kp"]));
});

it("never exposes the previous point's auxiliary values or accepts an aborted response after hide and restore", async () => {
  const { location, forecast } = setup();
  state.current.cloudState = { ...DEFAULT_CLOUD_STATE, model: "gfs", activeForecastTime: "2026-11-29T17:00", enabled: true };
  const pending: Array<(value: unknown) => void> = [];
  vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise(resolve => pending.push(resolve))));
  const view = render(createElement(CloudTimeline, { initiallySelected: true }));
  const text = () => view.container.querySelector(".cloud-summary-card")?.textContent;
  const finish = async (offset: number, aqi: number, kp: number) => act(async () => {
    pending[offset]({ ok: true, json: async () => ({ hourly: [{ time: "2026-11-29T17:00", usAqi: aqi }] }) });
    pending[offset + 1]({ ok: true, json: async () => ({ frames: [{ time: "2026-11-29T09:00Z", kp }] }) });
  });
  await finish(0, 42, 2);
  await waitFor(() => expect(text()).toContain("AQI42"));
  for (const id of ["point-b", "point-c"]) {
    view.rerender(createElement(CloudTimeline, { hidden: true, initiallySelected: true }));
    state.current = { ...state.current, selectedLocation: { ...location, id, latitude: id === "point-b" ? 31 : 32 }, forecast: { ...forecast, locationId: id } };
    view.rerender(createElement(CloudTimeline, { initiallySelected: true }));
    expect(text()).toContain("AQI—");
    expect(text()).toContain("Kp—");
  }
  await finish(2, 61, 3);
  expect(text()).toContain("AQI—");
  await finish(4, 27, 1);
  expect(text()).toContain("AQI27");
  expect(text()).toContain("Kp1.0");
});

it("leaves AQI unknown when only a different source hour is available", async () => {
  setup();
  state.current.cloudState = { ...DEFAULT_CLOUD_STATE, model: "gfs", activeForecastTime: "2026-11-29T18:00", enabled: true };
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => ({ ok: true, json: async () => ({ hourly: [{ time: "2026-11-29T17:00", usAqi: 99 }], frames: [{ time: "2026-11-29T09:00Z", kp: 2 }] }) })));
  const view = render(createElement(CloudTimeline, { initiallySelected: true }));
  const text = () => view.container.querySelector(".cloud-summary-card")?.textContent;
  await waitFor(() => expect(text()).toContain("Kp2.0"));
  expect(text()).toContain("AQI—");
  expect(text()).not.toContain("AQI99");
});
