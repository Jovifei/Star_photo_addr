import { describe, expect, it, vi } from "vitest";
import { interpolateScoreGrid, LEVEL_THRESHOLDS, type OverlayPoint } from "@/lib/fireglowOverlay";
import { probabilityRangeFor } from "@/lib/fireglow";

const BOUNDS: [[number, number], [number, number]] = [
  [25, 110],
  [35, 125],
];

function gridValue(grid: Float32Array, width: number, lat: number, lng: number): number {
  const [south, west] = BOUNDS[0];
  const [north, east] = BOUNDS[1];
  const height = grid.length / width;
  const mercator = (value: number) => Math.asinh(Math.tan(value * Math.PI / 180));
  const row = Math.min(height - 1, Math.max(0, Math.floor((mercator(lat) - mercator(south)) / (mercator(north) - mercator(south)) * height)));
  const column = Math.min(width - 1, Math.max(0, Math.floor((lng - west) / (east - west) * width)));
  return grid[row * width + column];
}

function referenceGrid(points: OverlayPoint[], width: number, height: number, bounds: [[number, number], [number, number]]) {
  const result = new Float32Array(width * height).fill(NaN);
  const mercator = (latitude: number) => Math.asinh(Math.tan(latitude * Math.PI / 180));
  for (let row = 0; row < height; row++) {
    const y = mercator(bounds[0][0]) + (mercator(bounds[1][0]) - mercator(bounds[0][0])) * ((row + 0.5) / height);
    const lat = Math.atan(Math.sinh(y)) * 180 / Math.PI;
    const cosLat = Math.max(0.2, Math.cos(lat * Math.PI / 180));
    for (let col = 0; col < width; col++) {
      const lng = bounds[0][1] + (col + 0.5) * ((bounds[1][1] - bounds[0][1]) / width);
      let total = 0, weighted = 0;
      for (const point of points) {
        if (point.score == null || !Number.isFinite(point.score) || point.score < 0 || point.score > 100 ||
          !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) continue;
        const dy = (point.latitude - lat) * 111.32;
        const dx = (point.longitude - lng) * 111.32 * cosLat;
        const distance = Math.sqrt(dy * dy + dx * dx);
        if (distance < 0.5) { total = 1; weighted = point.score; break; }
        if (distance > 340) continue;
        const weight = 1 / Math.pow(distance, 3);
        total += weight;
        weighted += weight * point.score;
      }
      if (total > 0) result[row * width + col] = weighted / total;
    }
  }
  return result;
}

describe("interpolateScoreGrid", () => {
  it("keeps the first direct hit after previous weighted points", () => {
    const bounds: [[number, number], [number, number]] = [[29.9,119.9],[30.1,120.1]];
    const points: OverlayPoint[] = [
      {latitude:30.02,longitude:120,score:10},
      {latitude:30,longitude:120,score:75},
      {latitude:30.001,longitude:120,score:95},
    ];
    expect(interpolateScoreGrid(points,1,1,bounds)[0]).toBe(75);
    expect(interpolateScoreGrid([points[0],points[2],points[1]],1,1,bounds)[0]).toBe(95);
  });
  it("matches the reference around distance boundaries and zero/reversed longitude steps", () => {
    for (const distance of [0.5-1e-6,0.5+1e-6,340-1e-6,340+1e-6]) {
      const points: OverlayPoint[] = [{latitude:30+distance/111.32,longitude:120,score:80},{latitude:31,longitude:120,score:20}];
      const bounds: [[number,number],[number,number]] = [[30,120],[30,120]];
      expect(interpolateScoreGrid(points,1,1,bounds)).toEqual(referenceGrid(points,1,1,bounds));
    }
    const points: OverlayPoint[]=[{latitude:30,longitude:120,score:80},{latitude:31,longitude:121,score:20}];
    for (const bounds of [[[25,120],[35,120]],[[25,125],[35,110]]] as Array<[[number,number],[number,number]]>) {
      expect(interpolateScoreGrid(points,15,10,bounds)).toEqual(referenceGrid(points,15,10,bounds));
    }
  });
  it("does not measure distances for columns outside a site's influence", () => {
    const distance = vi.spyOn(Math, "sqrt");
    try {
      interpolateScoreGrid([{ latitude: 30, longitude: 120, score: 75 }]);
      expect(distance.mock.calls.length).toBeLessThan(1000);
    } finally { distance.mockRestore(); }
  });
  it("matches the independent full-scan grid and every output color band", () => {
    const bounds: [[number, number], [number, number]] = [[16.5, 72], [54.5, 136]];
    const points: OverlayPoint[] = Array.from({ length: 257 }, (_, i) => ({
      latitude: 17 + (i * 41 % 370) / 10, longitude: 73 + (i * 67 % 620) / 10, score: (i * 37) % 101,
    }));
    points.push(
      { latitude: 16.5, longitude: 72, score: 88 },
      { latitude: 16.5 + 340 / 111.32, longitude: 72, score: 20 },
      { latitude: 16.5 + (340 + 1e-7) / 111.32, longitude: 72, score: 100 },
      { latitude: NaN, longitude: 72, score: 60 },
      { latitude: 16.5, longitude: 72, score: null },
    );
    const reference = referenceGrid(points, 176, 105, bounds);
    const actual = interpolateScoreGrid(points, 176, 105, bounds);
    expect(actual).toEqual(reference);
    const band = (value: number) => Number.isFinite(value) ? LEVEL_THRESHOLDS.filter((threshold) => value >= threshold).length : -1;
    expect(Array.from(actual, band)).toEqual(Array.from(reference, band));
  });
  it("uses the same score bands as markers and the displayed condition index", () => {
    const levels = ["p20", "p40", "p60", "p80", "p88", "p95", "p100"];
    for (let score = 0; score <= 100; score += 1) {
      const index = LEVEL_THRESHOLDS.filter((threshold) => score >= threshold).length;
      expect(levels[index], `score ${score}`).toBe(probabilityRangeFor(score)!.level);
    }
  });
  const width = 15;
  const height = 10;

  it("takes the exact site value when the cell sits on a site", () => {
    const grid = interpolateScoreGrid(
      [{ latitude: 30, longitude: 117.5, score: 88 }],
      width,
      height,
      BOUNDS,
    );
    expect(gridValue(grid, width, 30, 117.5)).toBeCloseTo(88, 0);
  });

  it("interpolates between two sites", () => {
    const grid = interpolateScoreGrid(
      [
        { latitude: 30, longitude: 110, score: 90 },
        { latitude: 30, longitude: 125, score: 10 },
      ],
      width,
      height,
      BOUNDS,
    );
    const west = gridValue(grid, width, 30, 112);
    const east = gridValue(grid, width, 30, 123);
    expect(west).toBeGreaterThan(50);
    expect(east).toBeLessThan(50);
  });

  it("leaves cells beyond the influence radius transparent (NaN)", () => {
    const grid = interpolateScoreGrid(
      [{ latitude: 30, longitude: 117.5, score: 80 }],
      width,
      height,
      BOUNDS,
    );
    // 5.5° ≈ 550 km north — beyond the ~340 km radius.
    expect(Number.isFinite(gridValue(grid, width, 35.4, 117.5))).toBe(false);
  });

  it("returns an all-NaN grid without valid points", () => {
    const grid = interpolateScoreGrid([], width, height, BOUNDS);
    expect(Array.from(grid).every((value) => Number.isNaN(value))).toBe(true);
  });

  it("excludes impossible scores before they can poison neighboring cells", () => {
    for (const score of [NaN, Infinity, -1, 101]) {
      const grid = interpolateScoreGrid([
        { latitude: 30, longitude: 120, score },
        { latitude: 30, longitude: 120, score: 80 },
      ], 3, 3, [[29, 119], [31, 121]]);
      expect(grid[4]).toBe(80);
    }
  });

  it("excludes null-score sites from interpolation", () => {
    const grid = interpolateScoreGrid(
      [
        { latitude: 30, longitude: 110, score: 80 },
        { latitude: 30, longitude: 125, score: null },
      ],
      3,
      3,
      [[30, 110], [30, 125]],
    );
    expect(Number.isFinite(grid[0])).toBe(true);
    expect(Number.isNaN(grid[2])).toBe(true);
  });
});
