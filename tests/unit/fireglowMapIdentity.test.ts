// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { RankedSite } from "@/app/fireglow/FireglowApp";
import type { CircleMarkerProps, MapContainerProps } from "react-leaflet";
import type { LeafletMouseEvent } from "leaflet";
import type { FireGlowProbabilityLevel } from "@/lib/fireglow";

const capture = vi.hoisted(() => ({ marker: {} as CircleMarkerProps, map: {} as MapContainerProps, renders: vi.fn() }));
const viewportMap = vi.hoisted(() => ({
  getBounds: () => ({ getSouth: () => 20, getNorth: () => 40, getWest: () => 100, getEast: () => 130 }),
  on: vi.fn(), off: vi.fn(),
}));
vi.mock("react-leaflet", () => ({
  useMap: () => viewportMap,
  MapContainer: (props: MapContainerProps) => { capture.map = props; return createElement("div", null, props.children); },
  CircleMarker: (props: CircleMarkerProps) => {
    capture.renders();
    capture.marker = props;
    return createElement("button", { onClick: () => props.eventHandlers?.click?.({} as LeafletMouseEvent) }, props.children);
  },
  Popup: ({ children }: { children: ReactNode }) => createElement("div", null, children),
  TileLayer: () => null,
  ImageOverlay: () => null,
}));
vi.mock("@/components/MapViewportObserver", () => ({ default: () => null }));
vi.mock("@/components/MapTileStatus", () => ({ default: () => null }));
vi.mock("@/components/BasemapPreviewHandoff", () => ({ default: () => null }));
vi.mock("@/components/BlankMapPicker", () => ({ default: () => null }));
vi.mock("@/components/ChineseLabelLayer", () => ({ default: () => null }));
vi.mock("@/components/BoundaryLayers", () => ({ default: () => null }));
vi.mock("@/lib/fireglowOverlay", () => ({ buildProbabilityOverlay: () => null }));

import FireglowMap from "@/app/fireglow/FireglowMap";

afterEach(cleanup);

it("keeps equivalent marker references while updating live marker data and interaction", () => {
  const first = { id: "site", name: "旧名称", latitude: 30, longitude: 120,
    window: { score: 50, probabilityLevel: "p60", probabilityLabel: "旧条件" } } as RankedSite;
  const oldSelect = vi.fn();
  const newSelect = vi.fn();
  const props = {
    ranked: [first], selectedId: null, pickedPoint: null,
    initialView: { latitude: 32, longitude: 110, zoom: 6 },
    onMapReady: vi.fn(), levelColors: { p20: "gray", p40: "green", p60: "orange", p80: "red", p88: "darkred", p95: "maroon", p100: "black" } satisfies Record<FireGlowProbabilityLevel,string>,
    unknownMarkerColor: "gray", onSelect: oldSelect, onPick: vi.fn(), onBasemapReady: vi.fn(),
  };
  const view = render(createElement(FireglowMap, props));
  expect(capture.map.center).toEqual([32, 110]);
  expect(capture.map.zoom).toBe(6);
  const center = capture.marker.center;
  const style = capture.marker.pathOptions;
  const radius = capture.marker.radius;
  const renders = capture.renders.mock.calls.length;
  view.rerender(createElement(FireglowMap, { ...props, ranked: [{ ...first, window: { ...first.window } }], onSelect: newSelect }));
  expect(capture.renders.mock.calls.length).toBe(renders);
  fireEvent.click(screen.getByRole("button"));
  expect(newSelect).toHaveBeenCalledWith("site");
  expect(oldSelect).not.toHaveBeenCalled();

  const updated = { ...first, name: "新名称", window: { ...first.window, probabilityLabel: "新概率" } };
  view.rerender(createElement(FireglowMap, { ...props, ranked: [updated], onSelect: newSelect }));
  expect(capture.marker.center).toBe(center);
  expect(capture.marker.pathOptions).toBe(style);
  expect(screen.getByText("新名称")).toBeTruthy();
  expect(screen.getByText("新概率")).toBeTruthy();
  fireEvent.click(screen.getByRole("button"));
  expect(newSelect).toHaveBeenCalledWith("site");
  expect(oldSelect).not.toHaveBeenCalled();

  view.rerender(createElement(FireglowMap, { ...props, ranked: [{ ...updated, latitude: 31 }] }));
  expect(capture.marker.center).not.toBe(center);
  expect(capture.marker.center).toEqual([31, 120]);
  expect(capture.marker.pathOptions).toBe(style);
  view.rerender(createElement(FireglowMap, { ...props, ranked: [updated], selectedId: "site" }));
  expect(capture.marker.pathOptions).not.toBe(style);
  expect(capture.marker.pathOptions!.color).toBe("#ffffff");
  view.rerender(createElement(FireglowMap, { ...props, ranked: [{ ...updated, window: { ...updated.window, score: 70 } }] }));
  expect(capture.marker.radius).not.toBe(radius);
  expect(capture.marker.radius).toBeCloseTo(5.45);
  view.rerender(createElement(FireglowMap, { ...props, ranked: [updated], levelColors: { ...props.levelColors, p60: "red" } }));
  expect(capture.marker.pathOptions!.fillColor).toBe("red");
  view.rerender(createElement(FireglowMap, { ...props, ranked: [{ ...updated, window: { ...updated.window, score: null, probabilityLevel: null } }] }));
  expect(capture.marker.radius).toBe(3);
  expect(capture.marker.pathOptions).toMatchObject({fillColor:"gray",fillOpacity:0.38,dashArray:"3 3"});
});

