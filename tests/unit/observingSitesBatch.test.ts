// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  state: {
    cloudState: { model: "gfs", activeForecastTime: null }, selectedNight: "2026-11-28",
    dataRefreshRevision: 0, observingBortleLevels: [1], recommendedOnly: false,
    recommendationThreshold: 70, visibleRecommendationBands: ["priority"],
    selectedLocation: null as null | { id: string; source: string }, mapWorkspace: "tonight",
  },
  selectLocation: vi.fn(),
  markerRenders: vi.fn(),
  map: { getContainer: () => document.getElementById("map"), getZoom: () => 8, flyTo: vi.fn() },
}));
vi.mock("leaflet", async () => ({ default: { divIcon: () => ({}), latLng: (await vi.importActual<typeof import("leaflet")>("leaflet")).latLng } }));
vi.mock("react-leaflet", () => ({
  Marker: ({ children, title, eventHandlers }: { children: React.ReactNode; title: string; eventHandlers: {click:()=>void} }) => { fixture.markerRenders(); return createElement("div", { "data-testid": "site-marker", "data-title": title, onClick:eventHandlers.click }, children); },
  Tooltip: ({ children }: { children: React.ReactNode }) => createElement("span", null, children),
  useMap: () => fixture.map,
}));
vi.mock("@/components/BortleFilterBar", () => ({ siteBortleColor: () => "black" }));
vi.mock("@/lib/store", () => ({ useStore: () => fixture }));
vi.mock("@/lib/observingSitePresentation", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/observingSitePresentation")>(),
  OBSERVING_SITES: Array.from({ length: 70 }, (_, i) => ({ id: `site-${i}`, name: `站点 ${i}`, latitude: 30, longitude: 120, bortle: 1 })),
}));

import ObservingSitesLayer from "@/components/ObservingSitesLayer";

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
const runFrame = () => {
  const [id, callback] = frames.entries().next().value!;
  frames.delete(id);
  act(() => callback(0));
};

beforeEach(() => {
  document.body.innerHTML = '<div id="map"></div>';
  fixture.state.selectedLocation = null;
  fixture.selectLocation = vi.fn(); fixture.markerRenders.mockClear(); fixture.map.flyTo.mockClear();
  frames = new Map();
  nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("starts the snapshot request immediately and incrementally mounts stable marker elements", () => {
  render(createElement(ObservingSitesLayer));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(document.getElementById("map")!.dataset.observingSiteCount).toBe("70");
  expect(screen.getAllByTestId("site-marker")).toHaveLength(16);
  const first = screen.getAllByTestId("site-marker")[0];
  expect(screen.getByRole("status").textContent).toContain("16/70");
  for (const count of [32, 48, 64, 70]) {
    runFrame();
    expect(screen.getAllByTestId("site-marker")).toHaveLength(count);
    expect(screen.getAllByTestId("site-marker")[0]).toBe(first);
  }
  expect(screen.queryByRole("status")).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(0);
});

it("mounts the selected site immediately and keeps it when its normal batch arrives", () => {
  fixture.state.selectedLocation = { id: "site-69", source: "参考点位" };
  const view = render(createElement(ObservingSitesLayer));
  expect(screen.getAllByTestId("site-marker")).toHaveLength(17);
  const selected = document.querySelector('[data-title="站点 69"]');
  expect(document.querySelectorAll('[data-title="站点 69"]')).toHaveLength(1);
  for (let frame = 0; frame < 4; frame++) {
    runFrame();
    expect(document.querySelectorAll('[data-title="站点 69"]')).toHaveLength(1);
    expect(document.querySelector('[data-title="站点 69"]')).toBe(selected);
  }
  expect(screen.getAllByTestId("site-marker")).toHaveLength(70);
  view.unmount();
});

it("cancels the outstanding animation frame on unmount", () => {
  const view = render(createElement(ObservingSitesLayer));
  expect(frames.size).toBe(1);
  view.unmount();
  expect(frames.size).toBe(0);
});
it("keeps marker work stable when cache updates replace the selection callback, but clicks use the latest callback",()=>{
  const previous=fixture.selectLocation;
  const view=render(createElement(ObservingSitesLayer));
  const count=fixture.markerRenders.mock.calls.length;
  fixture.selectLocation=vi.fn();
  view.rerender(createElement(ObservingSitesLayer));
  expect(fixture.markerRenders.mock.calls.length).toBe(count);
  fireEvent.click(screen.getAllByTestId("site-marker")[0]);
  expect(fixture.selectLocation).toHaveBeenCalledWith(expect.objectContaining({id:"site-0",latitude:30,longitude:120}));
  expect(previous).not.toHaveBeenCalled();
});

it("updates only markers whose selected appearance changed", () => {
  const view = render(createElement(ObservingSitesLayer));
  const count = fixture.markerRenders.mock.calls.length;
  fixture.state.selectedLocation = { id: "site-0", source: "参考点位" };
  view.rerender(createElement(ObservingSitesLayer));
  expect(fixture.markerRenders.mock.calls.length).toBe(count + 1);
  expect(screen.getAllByTestId("site-marker")).toHaveLength(16);
  expect(document.querySelector('[data-title="站点 0"] span')?.textContent).toBe("站点 0");
  fixture.state.selectedLocation = { id: "site-1", source: "参考点位" };
  view.rerender(createElement(ObservingSitesLayer));
  expect(fixture.markerRenders.mock.calls.length).toBe(count + 3);
  expect(document.querySelector('[data-title="站点 0"] span')).toBeNull();
  expect(document.querySelector('[data-title="站点 1"] span')?.textContent).toBe("站点 1");
});
