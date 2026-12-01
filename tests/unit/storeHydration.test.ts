// @vitest-environment jsdom
import { createElement, Fragment } from "react";
import { renderToString } from "react-dom/server";
import * as nighttime from "@/lib/nighttime";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CityCandidate, LocationForecast } from "@/lib/types";
const { requestForecastResponse } = vi.hoisted(() => ({ requestForecastResponse: vi.fn() }));
vi.mock("@/lib/forecastClient", async (original) => ({ ...await original<object>(), requestForecastResponse }));
import { StoreProvider, useStore } from "@/lib/store";
import { SELECTED_LOCATION_STORAGE_KEY } from "@/lib/constants";
function Probe() { const { state } = useStore(); return createElement("div", { "data-testid": "state" }, `${state.loading}|${state.forecast?.locationId ?? "none"}`); }

const LA_LOCATION = { id: "la", name: "Los Angeles", latitude: 34.0522, longitude: -118.2437, elevation: null, source: "搜索" as const };
function laForecast(): LocationForecast {
  const fetchedAt = new Date().toISOString();
  return {
    locationId: LA_LOCATION.id,
    modelLatitude: LA_LOCATION.latitude,
    modelLongitude: LA_LOCATION.longitude,
    modelElevation: 90,
    timezone: "America/Los_Angeles",
    utcOffsetSeconds: -25_200,
    fetchedAt,
    metadata: { source: "Open-Meteo", model: "best_match", fetchedAt, sourceFetchedAt: fetchedAt, stale: false, units: {} },
    hourly: [{ time: "2026-10-06T22:00" }],
  };
}
function ClockProbe() {
  const store = useStore() as ReturnType<typeof useStore> & { selectCatalogCandidate?: (candidate: CityCandidate) => Promise<void> };
  const { state, selectLocation, selectNight, selectCatalogNight, setCloud, refreshData } = store;
  const extended = state as typeof state & {
    catalogSelectedNight?: string;
    catalogForecastTime?: string | null;
  };
  const clock = {
    pointNight: state.selectedNight,
    pointTime: state.cloudState.activeForecastTime,
    pointWindow: state.forecastWindowStart,
    catalogNight: extended.catalogSelectedNight ?? null,
    catalogTime: extended.catalogForecastTime ?? null,
    timezone: state.selectedLocation?.timezone ?? null,
    forecastId: state.forecast?.locationId ?? null,
  };
  return createElement(Fragment, null,
    createElement("output", { "data-testid": "clock" }, JSON.stringify(clock)),
    createElement("button", { onClick: () => void selectLocation(LA_LOCATION, "best_match") }, "select la"),
    createElement("button", { onClick: () => {
      selectNight("2026-10-08");
      setCloud({ activeForecastTime: "2026-10-08T20:00" });
    } }, "pin explicit"),
    createElement("button", { onClick: () => selectCatalogNight("2026-10-09") }, "choose catalog night"),
    createElement("button", { onClick: () => void refreshData() }, "refresh point"),
    createElement("button", { onClick: () => {
      const candidate = { ...LA_LOCATION, adcode: 1, province: "CA", city: "LA", bortle: 3, kind: "city", note: "test" };
      void (store.selectCatalogCandidate ? store.selectCatalogCandidate(candidate) : selectLocation(LA_LOCATION, "best_match"));
    } }, "open catalog candidate"),
  );
}
function ModelProbe() {
  const { state, selectLocation, setCloud } = useStore();
  return createElement(Fragment, null,
    createElement("output", { "data-testid": "model-state" }, `${state.cloudState.model}|${state.loading}|${state.forecast?.metadata?.model ?? "none"}`),
    createElement("button", { onClick: () => void selectLocation(LA_LOCATION) }, "select default"),
    createElement("button", { onClick: () => setCloud({ model: "icon" }) }, "switch to icon"),
    createElement("button", { onClick: () => setCloud({ model: "best_match" }) }, "switch back"));
}
afterEach(() => { cleanup(); localStorage.clear(); requestForecastResponse.mockReset(); vi.useRealTimers(); });
describe("server-derived initial clock", () => {
  it("reuses the serialized clock without repeating timezone work while rendering", () => {
    const night = vi.spyOn(nighttime, "currentNightKey");
    const forecastTime = vi.spyOn(nighttime, "initialForecastTime");
    try {
      const html = renderToString(createElement(StoreProvider, {
        initialNow: "2026-11-29T09:20:00Z",
        initialClock: { night: "2026-11-29", forecastTime: "2026-11-29T17:00" },
        children: createElement(ClockProbe),
      }));
      expect(html).toContain("2026-11-29T17:00");
      expect(night).not.toHaveBeenCalled();
      expect(forecastTime).not.toHaveBeenCalled();
    } finally { night.mockRestore(); forecastTime.mockRestore(); }
  });

  it("still reconciles a server clock that crossed the dawn boundary before hydration", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-28T22:00:01Z"));
    const night = vi.spyOn(nighttime, "currentNightKey");
    const forecastTime = vi.spyOn(nighttime, "initialForecastTime");
    try {
      render(createElement(StoreProvider, {
        initialNow: "2026-11-28T21:59:59Z",
        initialClock: { night: "2026-11-28", forecastTime: "2026-11-29T05:00" },
        children: createElement(ClockProbe),
      }));
      expect(JSON.parse(screen.getByTestId("clock").textContent!)).toMatchObject({
        pointNight: "2026-11-29", pointTime: "2026-11-29T06:00",
      });
      expect(night).toHaveBeenCalledTimes(1);
      expect(forecastTime).toHaveBeenCalledTimes(1);
    } finally { night.mockRestore(); forecastTime.mockRestore(); }
  });
});
describe("persisted selected weather hydration", () => {
  it("finishes after its loading dispatch rerenders the provider", async () => {
    localStorage.setItem(SELECTED_LOCATION_STORAGE_KEY, JSON.stringify({ id: "persisted", name: "保留地点", latitude: 30, longitude: 120, elevation: null }));
    let resolve!: (value: unknown) => void;
    requestForecastResponse.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(createElement(StoreProvider, { initialNow: new Date().toISOString(), children: createElement(Probe) }));
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("true|none"));
    expect(requestForecastResponse).toHaveBeenCalledTimes(1);
    const fetchedAt = new Date().toISOString();
    const forecast = { locationId: "persisted", fetchedAt, metadata: { model: "best_match", fetchedAt, sourceFetchedAt: fetchedAt, stale: false }, hourly: [] } as unknown as LocationForecast;
    await act(async () => { resolve({ data: { locations: [forecast] }, stale: false }); });
    await waitFor(() => expect(screen.getByTestId("state").textContent).toBe("false|persisted"));
    expect(requestForecastResponse).toHaveBeenCalledTimes(1);
  });
});


describe("selected point timezone clock", () => {
  const NOW = "2026-10-07T05:58:59.788Z";

  it("loads the newly selected model after a completed default-model request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    requestForecastResponse.mockImplementation(async (_locations, model: "best_match" | "icon") => {
      const forecast = laForecast();
      forecast.metadata = { ...forecast.metadata!, model };
      return { data: { locations: [forecast], metadata: forecast.metadata }, stale: false };
    });
    render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ModelProbe) }));
    fireEvent.click(screen.getByRole("button", { name: "select default" }));
    await waitFor(() => expect(screen.getByTestId("model-state").textContent).toBe("best_match|false|best_match"));
    fireEvent.click(screen.getByRole("button", { name: "switch to icon" }));
    await waitFor(() => expect(screen.getByTestId("model-state").textContent).toBe("icon|false|icon"));
    fireEvent.click(screen.getByRole("button", { name: "switch back" }));
    await waitFor(() => expect(screen.getByTestId("model-state").textContent).toBe("best_match|false|best_match"));
  });

  it("does not apply a late ICON response after switching back to Best Match", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    let resolveIcon!: (value: unknown) => void;
    requestForecastResponse.mockImplementation(async (_locations, model: "best_match" | "icon") => {
      const forecast = laForecast();
      forecast.metadata = { ...forecast.metadata!, model };
      const response = { data: { locations: [forecast], metadata: forecast.metadata }, stale: false };
      return model === "icon" ? new Promise(resolve => { resolveIcon = resolve; }) : response;
    });
    render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ModelProbe) }));
    fireEvent.click(screen.getByRole("button", { name: "select default" }));
    await waitFor(() => expect(screen.getByTestId("model-state").textContent).toBe("best_match|false|best_match"));
    fireEvent.click(screen.getByRole("button", { name: "switch to icon" }));
    await waitFor(() => expect(resolveIcon).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: "switch back" }));
    await waitFor(() => expect(screen.getByTestId("model-state").textContent).toBe("best_match|false|best_match"));
    const icon = laForecast();
    icon.metadata = { ...icon.metadata!, model: "icon" };
    await act(async () => resolveIcon({ data: { locations: [icon], metadata: icon.metadata }, stale: false }));
    expect(screen.getByTestId("model-state").textContent).toBe("best_match|false|best_match");
  });

  it("uses the selected forecast timezone while leaving the China catalog clock unchanged", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    const forecast = laForecast();
    requestForecastResponse.mockResolvedValue({ data: { locations: [forecast], metadata: forecast.metadata }, stale: false });
    render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ClockProbe) }));
    fireEvent.click(screen.getByRole("button", { name: "select la" }));
    await waitFor(() => {
      const clock = JSON.parse(screen.getByTestId("clock").textContent!);
      expect(clock).toMatchObject({
        pointNight: "2026-10-06",
        pointTime: "2026-10-06T22:00",
        pointWindow: "2026-10-06T22:00",
        catalogNight: "2026-10-07",
        catalogTime: "2026-10-07T13:00",
        timezone: "America/Los_Angeles",
        forecastId: "la",
      });
    });
  });

  it("does not overwrite an explicit point night/hour selected while forecast hydration is in flight", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    let resolve!: (value: unknown) => void;
    requestForecastResponse.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ClockProbe) }));
    fireEvent.click(screen.getByRole("button", { name: "select la" }));
    fireEvent.click(screen.getByRole("button", { name: "pin explicit" }));
    const forecast = laForecast();
    await act(async () => { resolve({ data: { locations: [forecast], metadata: forecast.metadata }, stale: false }); });
    await waitFor(() => {
      const clock = JSON.parse(screen.getByTestId("clock").textContent!);
      expect(clock).toMatchObject({
        pointNight: "2026-10-08",
        pointTime: "2026-10-08T20:00",
        pointWindow: "2026-10-06T22:00",
        catalogNight: "2026-10-07",
        catalogTime: "2026-10-07T13:00",
        timezone: "America/Los_Angeles",
        forecastId: "la",
      });
    });
  });

  it("preserves a point clock pinned before selecting a location, including cached re-selection", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    const forecast = laForecast();
    requestForecastResponse.mockResolvedValue({ data: { locations: [forecast], metadata: forecast.metadata }, stale: false });
    render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ClockProbe) }));
    fireEvent.click(screen.getByRole("button", { name: "pin explicit" }));
    fireEvent.click(screen.getByRole("button", { name: "select la" }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId("clock").textContent!).forecastId).toBe("la"));
    expect(JSON.parse(screen.getByTestId("clock").textContent!)).toMatchObject({
      pointNight: "2026-10-08",
      pointTime: "2026-10-08T20:00",
      timezone: "America/Los_Angeles",
      catalogNight: "2026-10-07",
    });
    fireEvent.click(screen.getByRole("button", { name: "select la" }));
    await waitFor(() => expect(requestForecastResponse).toHaveBeenCalledTimes(2));
    expect(JSON.parse(screen.getByTestId("clock").textContent!)).toMatchObject({
      pointNight: "2026-10-08", pointTime: "2026-10-08T20:00",
    });
  });

  it("hands the catalog's selected evening into point details instead of reverting to now", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    const forecast = laForecast();
    requestForecastResponse.mockResolvedValue({ data: { locations: [forecast], metadata: forecast.metadata }, stale: false });
    render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ClockProbe) }));
    fireEvent.click(screen.getByRole("button", { name: "choose catalog night" }));
    fireEvent.click(screen.getByRole("button", { name: "open catalog candidate" }));
    await waitFor(() => expect(JSON.parse(screen.getByTestId("clock").textContent!).forecastId).toBe("la"));
    expect(JSON.parse(screen.getByTestId("clock").textContent!)).toMatchObject({
      pointNight: "2026-10-09", pointTime: "2026-10-09T20:00", catalogNight: "2026-10-09",
    });
  });

  it("binds a coordinate-validated API record to the selected local point identity", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    const forecast = { ...laForecast(), locationId: "api-34.05220--118.24370" };
    requestForecastResponse.mockResolvedValue({ data: { locations: [forecast], metadata: forecast.metadata }, stale: false });
    render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ClockProbe) }));
    fireEvent.click(screen.getByRole("button", { name: "select la" }));
    await waitFor(() => expect(requestForecastResponse).toHaveBeenCalledOnce());
    await waitFor(() => expect(JSON.parse(screen.getByTestId("clock").textContent!).forecastId).toBe("la"));
  });

  for (const explicit of [false, true]) {
    it(`resolves the point clock after a stale first response recovers (explicit=${explicit})`, async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(NOW));
      const fresh = laForecast();
      const stale = { ...fresh, metadata: { ...fresh.metadata!, stale: true } };
      requestForecastResponse.mockResolvedValueOnce({ data: { locations: [stale], metadata: stale.metadata }, stale: true });
      requestForecastResponse.mockResolvedValue({ data: { locations: [fresh], metadata: fresh.metadata }, stale: false });
      render(createElement(StoreProvider, { initialNow: NOW, children: createElement(ClockProbe) }));
      if (explicit) fireEvent.click(screen.getByRole("button", { name: "pin explicit" }));
      fireEvent.click(screen.getByRole("button", { name: "select la" }));
      await waitFor(() => expect(JSON.parse(screen.getByTestId("clock").textContent!).forecastId).toBe("la"));
      fireEvent.click(screen.getByRole("button", { name: "refresh point" }));
      await waitFor(() => expect(requestForecastResponse).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(JSON.parse(screen.getByTestId("clock").textContent!)).toMatchObject({
        pointNight: explicit ? "2026-10-08" : "2026-10-06",
        pointTime: explicit ? "2026-10-08T20:00" : "2026-10-06T22:00",
      }));
    });
  }
});
