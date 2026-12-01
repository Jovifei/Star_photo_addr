import { afterEach, expect, it, vi } from "vitest";
import { overlayRowLatitude } from "@/lib/overlayProjection";
import { buildProbabilityOverlay as cloudseaOverlay } from "@/lib/cloudseaOverlay";
import { buildProbabilityOverlay as fireglowOverlay } from "@/lib/fireglowOverlay";

afterEach(() => vi.unstubAllGlobals());

// Independently use the spherical Mercator form used by Leaflet.
const project = (latitude: number) => Math.log(Math.tan(Math.PI / 4 + latitude * Math.PI / 360));

it("round-trips the pixel centers over north and south Mercator bounds", () => {
  for (const [south, north] of [[16.5, 54.5], [-80, 80], [30, 30]]) {
    for (const row of [0, 12, 52, 104]) {
      const latitude = overlayRowLatitude(south, north, row, 105);
      const actualY = project(latitude);
      const expectedY = project(south) + (project(north) - project(south)) * (row + 0.5) / 105;
      expect(actualY).toBeCloseTo(expectedY, 12);
    }
  }
});

it.each([["云海", cloudseaOverlay], ["火烧云", fireglowOverlay]] as const)(
  "%s renders 太子尖 at its projected map pixel, not its former displaced row",
  (_name, build) => {
    const width = 176, height = 105;
    let pixels: Uint8ClampedArray | undefined;
    vi.stubGlobal("document", { createElement: () => ({
      getContext: () => ({
        createImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
        putImageData: (image: { data: Uint8ClampedArray }) => { pixels = image.data; },
      }),
      toDataURL: () => "data:image/png;base64,fixture",
    }) });
    const latitude = 30.1755988, longitude = 118.899697;
    expect(build([{ latitude, longitude, score: 90 }])).not.toBeNull();
    const x = Math.floor((longitude - 72) / (136 - 72) * width);
    const y = Math.floor((project(54.5) - project(latitude)) / (project(54.5) - project(16.5)) * height);
    expect(pixels?.[(y * width + x) * 4 + 3]).toBeGreaterThan(0);
    const oldSouthRow = Math.round((latitude - 16.5) / (54.5 - 16.5) * (height - 1));
    const oldY = _name === "云海" ? height - 1 - oldSouthRow : oldSouthRow;
    expect(Math.abs(oldY - y)).toBeGreaterThan(2);
    expect(pixels?.[(oldY * width + x) * 4 + 3]).toBe(0);
  },
);
