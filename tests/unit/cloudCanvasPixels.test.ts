// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CloudCanvasOverlay from "@/components/CloudCanvasOverlay";
import { bilinearInterpolate } from "@/lib/cloudGrid";
import type { CloudDisplayMode, CloudGridData } from "@/lib/types";

const mock = vi.hoisted(() => ({
  total: vi.fn(), layers: vi.fn(), weather: vi.fn(),
  map: {
    getSize: () => ({ x: 8, y: 8 }),
    latLngToContainerPoint: ([lat, lng]: [number, number]) => ({ x: lng, y: lat }),
    on: vi.fn(), off: vi.fn(),
  },
}));
vi.mock("react-leaflet", () => ({ useMap: () => mock.map }));
vi.mock("@/lib/cloudGrid", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cloudGrid")>()),
  getCloudCoverAtTime: mock.total,
  getValuesAtTime: mock.layers,
  getWeatherValuesAtTime: mock.weather,
}));

const values = [0, 110, null, 64];
const colors: Record<CloudDisplayMode, number[]> = {
  total: [190, 213, 222], high: [121, 207, 226],
  mid: [212, 178, 115], low: [169, 155, 247],
};
const grid = {
  rows: 2, cols: 2,
  samples: [{ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 8 },
    { latitude: 8, longitude: 0 }, { latitude: 8, longitude: 8 }],
} as CloudGridData;
const context = {
  clearRect: vi.fn(), putImageData: vi.fn(), fillRect: vi.fn(),
  createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
  save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(),
  lineTo: vi.fn(), stroke: vi.fn(), closePath: vi.fn(), fill: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  mock.total.mockReturnValue(values);
  mock.layers.mockReturnValue({ high: values, mid: values, low: values });
  mock.weather.mockReturnValue({ precipitation: [1, 1, 1, 1], windSpeed: [2, 2, 2, 2], windDirection: [90, 90, 90, 90] });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function expectedPixels(mode: CloudDisplayMode, source: Array<number | null>): number[] {
  const result: number[] = [];
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const value = bilinearInterpolate((x + 0.5) / 4, (y + 0.5) / 4, source, 2, 2);
    if (value == null || value < 5) result.push(0, 0, 0, 0);
    else result.push(...colors[mode], Math.round(Math.min(0.68, Math.max(0.08, (Math.min(100, Math.max(0, value)) / 100 - 0.03) * 0.64)) * 255));
  }
  return result;
}

it.each(["total", "high", "mid", "low"] as const)("keeps every %s cloud pixel while skipping unused data", (mode) => {
  render(createElement(CloudCanvasOverlay, { gridData: grid, timeIndex: 0, displayMode: mode, activeForecastTime: "2026-11-29T04:00", activeForecastEpoch: 123 }));
  expect(context.putImageData).toHaveBeenCalledTimes(1);
  expect(Array.from(context.putImageData.mock.calls[0][0].data)).toEqual(expectedPixels(mode, values));
  expect(mock.total).toHaveBeenCalledTimes(mode === "total" ? 1 : 0);
  expect(mock.layers).toHaveBeenCalledTimes(mode === "total" ? 0 : 1);
  expect(mock.weather).not.toHaveBeenCalled();
});

it("keeps a fixed manual grid north-up and leaves pixels outside the footprint clear", () => {
  mock.total.mockReturnValue([0, 0, 100, 100]);
  const fixed = { ...grid, forecasts: [{ metadata: { manualNight: true } }],
    samples: [{ latitude: 8, longitude: 2 }, { latitude: 8, longitude: 6 },
      { latitude: 0, longitude: 2 }, { latitude: 0, longitude: 6 }] } as CloudGridData;
  render(createElement(CloudCanvasOverlay, { gridData: fixed, timeIndex: 0, displayMode: "total" }));
  const pixels = context.putImageData.mock.calls[0][0].data;
  expect(pixels[3]).toBe(0);
  expect(pixels[7]).toBeGreaterThan(pixels[55]);
  expect(pixels[15]).toBe(0);
});

it("does not paint or read weather when cloud samples are missing", () => {
  mock.total.mockReturnValue([null, null, null, null]);
  render(createElement(CloudCanvasOverlay, { gridData: grid, timeIndex: 0, displayMode: "total", showWind: true }));
  expect(context.putImageData).not.toHaveBeenCalled();
  expect(mock.weather).not.toHaveBeenCalled();
});

it.each([[true, false], [false, true], [true, true]])("reads and draws enabled rain=%s wind=%s", (showPrecipitation, showWind) => {
  render(createElement(CloudCanvasOverlay, { gridData: grid, timeIndex: 0, displayMode: "total", showPrecipitation, showWind }));
  expect(mock.weather).toHaveBeenCalledTimes(1);
  expect(context.fillRect).toHaveBeenCalledTimes(showPrecipitation ? 4 : 0);
  expect(context.stroke).toHaveBeenCalledTimes(showWind ? 4 : 0);
  if (showPrecipitation) expect(context.fillRect.mock.calls).toEqual([[0, 0, 2, 2], [2, 0, 2, 2], [0, 2, 2, 2], [2, 2, 2, 2]]);
  if (showWind) {
    expect(context.fill).toHaveBeenCalledTimes(4);
    expect(context.moveTo.mock.calls[0]).toEqual([0, 0]);
    expect(context.lineTo.mock.calls[0][0]).toBeCloseTo(-7);
    expect(context.lineTo.mock.calls[0][1]).toBeCloseTo(0);
  }
  expect(Array.from(context.putImageData.mock.calls[0][0].data)).toEqual(expectedPixels("total", values));
});
