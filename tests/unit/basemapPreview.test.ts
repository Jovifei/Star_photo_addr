import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import BasemapPreview from "../../src/components/BasemapPreview";
import { basemapPreview } from "../../src/lib/basemapPreview";

it("uses the same visible Web Mercator center tile before Leaflet can start", () => {
  const tile = basemapPreview(35.5, 104.5, 4, "https://{s}.example.test/{z}/{x}/{y}{r}.png?y={-y}", "abcd")!;
  expect(tile.url).toBe("https://c.example.test/4/12/6.png?y=9");
  expect(tile.retinaUrl).toBe("https://c.example.test/4/12/6@2x.png?y=9");
  expect(tile.left).toBeCloseTo(-164.9777777778);
  expect(tile.top).toBeCloseTo(-79.4498742066);
  expect(tile.left).toBeLessThanOrEqual(0);
  expect(tile.left + 256).toBeGreaterThan(0);
  expect(tile.top + 256).toBeGreaterThan(0);
});

it("does not invent a URL for unsupported tile options or invalid coordinates", () => {
  for (const args of [[NaN, 104.5, 4], [86, 104.5, 4], [35, 181, 4], [35, 104, -1], [35, 104, 4.1]] as const) {
    expect(basemapPreview(args[0], args[1], args[2], "https://example.test/{z}/{x}/{y}", "abc")).toBeNull();
  }
  expect(basemapPreview(35, 104, 4, "https://example.test/{unknown}", "abc")).toBeNull();
  expect(basemapPreview(35, 104, 4, "https://example.test/{constructor}", "abc")).toBeNull();
  expect(basemapPreview(0, 180, 4, "https://example.test/{z}/{x}/{y}", "abc")?.url).toBe("https://example.test/4/0/8");
});

it("renders only one real basemap tile, its attribution and explicit initialization status on the server", () => {
  const props = { latitude: 35.5, longitude: 104.5, zoom: 4, ready: false };
  const html = renderToStaticMarkup(createElement(BasemapPreview, props));
  expect(html.match(/<img /g)).toHaveLength(1);
  expect(html).toContain("https://tile.openstreetmap.org/4/12/6.png");
  expect(html).toContain("OpenStreetMap contributors");
  expect(html).toContain("天气另行加载");
  expect(html).toContain('rel="preload" as="image" href="https://tile.openstreetmap.org/4/12/6.png"');
  expect(html).toContain('rel="preconnect" href="https://tile.openstreetmap.org/4/12/6.png"');
  expect(renderToStaticMarkup(createElement(BasemapPreview, { ...props, ready: true }))).toBe("");
});
