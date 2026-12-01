// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useMapViewportSites } from "@/hooks/useMapViewportSites";

const state = vi.hoisted(() => ({
  bounds: { south: 20, north: 30, west: 100, east: 120 },
  listeners: new Set<() => void>(),
}));
const map = vi.hoisted(() => ({
  getBounds: () => {
    const { south, north, west, east } = state.bounds;
    return { getSouth: () => south, getNorth: () => north, getWest: () => west, getEast: () => east };
  },
  on: (_events: string, callback: () => void) => { state.listeners.add(callback); },
  off: (_events: string, callback: () => void) => { state.listeners.delete(callback); },
}));
vi.mock("react-leaflet", () => ({ useMap: () => map }));
afterEach(cleanup);

it("restores markers on pan/zoom/resize and releases the viewport subscription", () => {
  const points = [{ id: "near", latitude: 25, longitude: 110 }, { id: "far", latitude: 40, longitude: 140 }];
  const view = renderHook(({ selectedId }) => useMapViewportSites(points, selectedId), { initialProps: { selectedId: null as string | null } });
  expect(view.result.current.map(item => item.site.id)).toEqual(["near"]);
  act(() => {
    state.bounds = { south: 35, north: 45, west: 135, east: 145 };
    for (const listener of state.listeners) listener();
  });
  expect(view.result.current.map(item => item.site.id)).toEqual(["far"]);
  view.rerender({ selectedId: "near" });
  expect(view.result.current.map(item => item.site.id)).toEqual(["near", "far"]);
  act(() => {
    state.bounds = { south: 0, north: 60, west: 80, east: 160 };
    for (const listener of state.listeners) listener();
  });
  expect(view.result.current).toHaveLength(points.length);
  view.unmount();
  expect(state.listeners.size).toBe(0);
});
