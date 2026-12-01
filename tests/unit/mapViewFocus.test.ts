import { expect, it, vi } from "vitest";
import { createMapViewFocus, focusSelectedLocation } from "@/lib/mapViewFocus";

it("applies the latest pre-load selection once, then preserves repeated explicit focus", () => {
  const focus = createMapViewFocus();
  const map = { flyTo: vi.fn(), getZoom: () => 9 };
  focus.flyTo([30, 119], 8);
  focus.flyTo([31, 120], zoom => Math.max(6, zoom), { duration: 0.6 });
  focus.setMap(map);
  expect(map.flyTo.mock.calls).toEqual([[[31, 120], 9, { duration: 0.6 }]]);
  focus.flyTo([31, 120], 8);
  expect(map.flyTo).toHaveBeenCalledTimes(2);
  focus.setMap(null);
  focus.flyTo([32, 121], 8);
  expect(map.flyTo).toHaveBeenCalledTimes(2);
  focus.setMap(map);
  expect(map.flyTo).toHaveBeenLastCalledWith([32, 121], 8, undefined);
});

it("skips only identical automatic focus, preserving zoom-in and changed location", () => {
  const map = { getZoom: vi.fn(() => 8), getCenter: vi.fn(() => ({ lat: 30, lng: 119 })), setView: vi.fn() };
  focusSelectedLocation(map, 30, 119);
  expect(map.setView).not.toHaveBeenCalled();
  focusSelectedLocation(map, 31, 119);
  expect(map.setView).toHaveBeenLastCalledWith([31, 119], 8, { animate: true });
  map.getZoom.mockReturnValue(6);
  focusSelectedLocation(map, 30, 119);
  expect(map.setView).toHaveBeenLastCalledWith([30, 119], 8, { animate: true });
  map.getZoom.mockReturnValue(10);
  focusSelectedLocation(map, 31, 119);
  expect(map.setView).toHaveBeenLastCalledWith([31, 119], 10, { animate: true });
});
