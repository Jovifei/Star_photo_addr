import { describe, expect, it } from "vitest";
import { mapViewportSites } from "@/lib/mapViewportSites";

describe("mapViewportSites", () => {
  const sites = [
    { id: "inside", latitude: 25, longitude: 110 },
    { id: "edge", latitude: 21, longitude: 119 },
    { id: "padding", latitude: 20, longitude: 121 },
    { id: "outside", latitude: 10, longitude: 130 },
  ];
  const bounds = { south: 20, north: 30, west: 100, east: 120 };

  it("keeps visible, edge and padded sites plus the selected site", () => {
    expect(mapViewportSites(sites, bounds, "outside").map(({ site }) => site.id))
      .toEqual(["inside", "edge", "padding", "outside"]);
    expect(mapViewportSites(sites, bounds, null, 0).map(({ site }) => site.id))
      .toEqual(["inside", "edge"]);
  });

  it("wraps sites across the date line to the currently visible world", () => {
    const points = [{ id: "east", latitude: 0, longitude: 175 }, { id: "west", latitude: 0, longitude: -175 }];
    expect(mapViewportSites(points, { south: -10, north: 10, west: 170, east: -170 }, null, 0)
      .map(({ longitude }) => longitude)).toEqual([175, 185]);
    expect(mapViewportSites(points, { south: -10, north: 10, west: -190, east: -170 }, null, 0)
      .map(({ longitude }) => longitude)).toEqual([-185, -175]);
  });

  it("re-evaluates sites when the viewport moves or expands", () => {
    expect(mapViewportSites(sites, { south: 0, north: 15, west: 125, east: 135 }, null, 0)
      .map(({ site }) => site.id)).toEqual(["outside"]);
    expect(mapViewportSites(sites, { south: 0, north: 35, west: 95, east: 135 }, null, 0))
      .toHaveLength(sites.length);
  });
});
