import { afterEach, describe, expect, it, vi } from "vitest";
import { buildProbabilityOverlay, interpolateScoreGridDetailed, type OverlayPoint } from "@/lib/cloudseaOverlay";
import { overlayRowLatitude } from "@/lib/overlayProjection";

type Bounds = [[number, number], [number, number]];
const china: Bounds = [[16.5, 72], [54.5, 136]];
const colors = [[95, 112, 120], [72, 181, 181], [52, 152, 219], [31, 120, 209], [25, 86, 179], [75, 44, 165]];
const alphas = [45, 90, 115, 135, 155, 175];

// Independent full-grid reference, including the original first direct-hit rule.
function reference(points: OverlayPoint[], bounds: Bounds): Uint8ClampedArray {
  const width = 176;
  const height = Math.round(width * (bounds[1][0] - bounds[0][0]) / (bounds[1][1] - bounds[0][1]));
  const data = new Uint8ClampedArray(width * height * 4);
  const valid = points.filter((p) => p.score != null && Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  for (let row = 0; row < height; row++) {
    const lat = overlayRowLatitude(bounds[0][0], bounds[1][0], row, height);
    const cosLat = Math.max(0.2, Math.cos(lat * Math.PI / 180));
    for (let col = 0; col < width; col++) {
      const lng = bounds[0][1] + (col + 0.5) * (bounds[1][1] - bounds[0][1]) / width;
      let sum = 0, score = 0, closest = Infinity;
      for (const point of valid) {
        const dy = (point.latitude - lat) * 111.32;
        const dx = (point.longitude - lng) * 111.32 * cosLat;
        const distance = Math.sqrt(dy * dy + dx * dx);
        closest = Math.min(closest, distance);
        if (distance < 0.5) { sum = 1; score = point.score!; closest = 0; break; }
        if (distance > 60) continue;
        const weight = 1 / Math.pow(distance, 2.5);
        sum += weight; score += weight * point.score!;
      }
      const value = Math.fround(sum > 0 ? score / sum : NaN);
      const dist = Math.fround(closest);
      if (Number.isNaN(value) || value < 20 || dist > 60) continue;
      const level = [20, 40, 60, 80, 90].filter((threshold) => value >= threshold).length;
      const fade = Math.cos(Math.min(1, dist / 60) * Math.PI / 2);
      const alpha = Math.round(alphas[level] * fade * fade);
      if (alpha < 4) continue;
      data.set([...colors[level], alpha], ((height - 1 - row) * width + col) * 4);
    }
  }
  return data;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function render(points: OverlayPoint[], bounds: Bounds) {
  let pixels: Uint8ClampedArray = new Uint8ClampedArray();
  const context = {
    createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: (image: { data: Uint8ClampedArray }) => { pixels = image.data; },
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => context, toDataURL: () => "data:image/png,test" }) });
  expect(buildProbabilityOverlay(points, bounds)?.bounds).toEqual(bounds);
  return pixels;
}

describe("cloud sea overlay rendering", () => {
  it.each([
    ["sparse", [{ latitude: 30, longitude: 119, score: 72 }], china],
    ["multiple and invalid points", [{ latitude: 30, longitude: 119, score: 85 }, { latitude: 30.3, longitude: 119.2, score: 35 }, { latitude: NaN, longitude: 100, score: 90 }, { latitude: 40, longitude: 100, score: null }], china],
    ["high latitudes and invalid scores", [{ latitude: 79, longitude: 4, score: NaN }, { latitude: 80, longitude: 5, score: 75 }, { latitude: Infinity, longitude: 5, score: 90 }], [[78, 0], [82, 8]] as Bounds],
    ["empty", [], china],
    ["small bounds and boundary", [{ latitude: 0.5 + 60 / 111.32, longitude: 0.5, score: 100 }, { latitude: 0.5, longitude: 0.5, score: 19 }], [[0, 0], [1, 1]] as Bounds],
  ] as Array<[string, OverlayPoint[], Bounds]>)("matches full reference: %s", (_name, points, bounds) => {
    expect(Buffer.compare(Buffer.from(render(points, bounds)), Buffer.from(reference(points, bounds)))).toBe(0);
  });

  it("preserves the first direct hit when duplicate points overlap", () => {
    const bounds: Bounds = [[0, 0], [1, 1]];
    const lat = overlayRowLatitude(0, 1, 80, 176);
    const longitude = 80.5 / 176;
    const points = [{ latitude: lat, longitude, score: 90 }, { latitude: lat, longitude, score: 30 }];
    expect(Buffer.compare(Buffer.from(render(points, bounds)), Buffer.from(reference(points, bounds)))).toBe(0);
    points.reverse();
    expect(Buffer.compare(Buffer.from(render(points, bounds)), Buffer.from(reference(points, bounds)))).toBe(0);
  });

  it("preserves the 60 km influence boundary", () => {
    const bounds: Bounds = [[0, 0], [1, 1]];
    const lat = overlayRowLatitude(0, 1, 70, 176);
    const longitude = 80.5 / 176;
    const points = [{ latitude: lat + 60 / 111.32, longitude, score: 90 }];
    expect(Buffer.compare(Buffer.from(render(points, bounds)), Buffer.from(reference(points, bounds)))).toBe(0);
  });

  it("avoids most distance square roots for a sparse national map", () => {
    const spy = vi.spyOn(Math, "sqrt");
    render([{ latitude: 30, longitude: 119, score: 72 }], china);
    expect(spy.mock.calls.length).toBeLessThan(176 * 105 / 4);
  });

  it.each([-1, 0, 30, NaN, Infinity])("keeps complete public nearest distances with influence %s", (influence) => {
    const bounds: Bounds = [[0, 0], [2, 2]];
    const point = { latitude: 0, longitude: 0, score: 72 };
    const result = interpolateScoreGridDetailed([point], 2, 2, bounds, influence);
    for (let row = 0; row < 2; row++) {
      const lat = overlayRowLatitude(0, 2, row, 2);
      for (let col = 0; col < 2; col++) {
        const lng = col + 0.5;
        const distance = Math.sqrt((lat * 111.32) ** 2 + (lng * 111.32 * Math.cos(lat * Math.PI / 180)) ** 2);
        const index = row * 2 + col;
        expect(result.minDistances[index]).toBe(Math.fround(distance));
        if (distance > influence) expect(Number.isNaN(result.scores[index])).toBe(true);
        else expect(result.scores[index]).toBe(72);
      }
    }
  });
});
