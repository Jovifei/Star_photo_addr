import { expect, test, type Page } from "./offline-test.js";
import { CLOUD_SEA_SCORE_VERSION } from "../../src/lib/cloudsea";
import { freshCloudSeaFixture } from "./cloudsea-fixture.js";

const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const tiles = "https://tile.openstreetmap.org/**";
const routes = [
  { path: "/", centerTile: "/4/12/6.png" },
  { path: "/fireglow", centerTile: "/4/12/6.png" },
  { path: "/cloudsea", centerTile: "/5/25/12.png" },
] as const;

test.beforeEach(async ({ context }) => {
  // Neither test fixtures nor image requests may reach a weather or tile supplier.
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "offline fixture" } });
      return route.continue();
    }
    return route.abort("blockedbyclient");
  });
});

test.describe("server-rendered basemap preview", () => {
  test.use({ javaScriptEnabled: false, deviceScaleFactor: 1 });
  for (const { path, centerTile } of routes) {
    test(`${path} exposes the center tile, attribution and loading explanation without JavaScript`, async ({ page }, info) => {
      test.skip(info.project.name !== "desktop", "服务端初始底图在桌面验证");
      await page.route(tiles, (route) => route.fulfill({ status: 200, contentType: "image/png", body: pixel }));
      const response = await page.goto(path);
      expect(response?.headers().link).toContain("<https://tile.openstreetmap.org>; rel=preconnect");
      const preview = page.getByTestId("basemap-preview");
      await expect(preview).toBeVisible();
      await expect(preview.getByRole("img", { name: "初始地图中心的底图预览" })).toHaveAttribute("src", `https://tile.openstreetmap.org${centerTile}`);
      await expect(preview).toContainText("底图预览 · 地图初始化中，天气另行加载");
      await expect(preview.getByRole("link", { name: /OpenStreetMap contributors/ })).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
    });
  }
});

async function holdTiles(page: Page, status: number) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(tiles, async (route) => {
    await gate;
    if (status === 200) return route.fulfill({ status, contentType: "image/png", body: pixel });
    return route.fulfill({ status, contentType: "text/plain", body: "offline fixture" });
  });
  return release;
}

test("map setup keeps its position when the preview tile cannot load", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "移动端地图加载提示位移回归");
  const release = await holdTiles(page, 503);
  try {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const preview = page.getByTestId("basemap-preview");
    const setup = page.locator(".map-setup");
    const position = () => setup.evaluate((node) => {
      const style = getComputedStyle(node);
      return { top: style.top, bottom: style.bottom, height: node.getBoundingClientRect().height };
    });
    await expect(preview).toBeAttached();
    const initial = await position();
    expect(initial.height).toBeGreaterThan(0);
    release();
    await expect(preview).toHaveCount(0);
    await expect(setup).toHaveAttribute("aria-hidden", "true");
    expect(await position()).toEqual(initial);
  } finally {
    release();
  }
});

// Project the catalog coordinates independently; SVG DOM order is not a site identity.
function locateSite(container: Element, target: { latitude: number; longitude: number; minimumWidth: number }) {
  const map = container as HTMLElement;
  const [centerLat, centerLng] = (map.dataset.mapCenter ?? "").split(",").map(Number);
  const zoom = Number(map.dataset.mapZoom);
  if (![centerLat, centerLng, zoom].every(Number.isFinite)) return null;
  const project = (lat: number, lng: number) => {
    const scale = 256 * 2 ** zoom;
    return { x: (lng + 180) / 360 * scale, y: (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * scale };
  };
  const center = project(centerLat, centerLng);
  const point = project(target.latitude, target.longitude);
  const bounds = map.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2 + point.x - center.x;
  const y = bounds.top + bounds.height / 2 + point.y - center.y;
  const paths = [...map.querySelectorAll<SVGElement>(".leaflet-overlay-pane path.leaflet-interactive")];
  const matches = paths.map((path, index) => {
    const rect = path.getBoundingClientRect();
    return { index, width: rect.width, distance: Math.hypot(rect.x + rect.width / 2 - x, rect.y + rect.height / 2 - y) };
  }).filter((item) => item.width >= target.minimumWidth && item.distance < 2);
  return matches.length === 1 ? matches[0] : null;
}

async function siteMarker(page: Page, target: { latitude: number; longitude: number; minimumWidth: number }) {
  const map = page.locator(".leaflet-container").first();
  await expect.poll(() => map.evaluate(locateSite, target)).not.toBeNull();
  const site = (await map.evaluate(locateSite, target))!;
  return { map, marker: map.locator(".leaflet-overlay-pane path.leaflet-interactive").nth(site.index), index: site.index };
}

test("pending basemap stays below the real weather overlay and an interactive site marker", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "桌面图层叠放验证");
  const release = await holdTiles(page, 200);
  let releaseSnapshot!: () => void;
  const snapshotGate = new Promise<void>((resolve) => { releaseSnapshot = resolve; });
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    await snapshotGate;
    const url = new URL(route.request().url());
    const date = url.searchParams.get("date");
    const window = {
      score: 88, conditionLevel: "p90", conditionLabel: "88/100", probabilityLevel: "p90", probabilityLabel: "88/100",
      cloudPosition: "above", positionLabel: "山顶在云层上方", cloudBaseM: 500, cloudTopM: 1000,
      cloudTopUpperM: 1250, altitudeDiffM: 308, lowCloud: 82, midCloud: 8, highCloud: 5,
      humidity: 90, windSpeed: 2, peakTime: "06:00", pressureTime: `${date}T06:00`, pressureStatus: "available",
      pressureConfidence: "中", coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: 4, pressureHours: 4 },
      inversion: { status: "not-detected", lowerMsl: null, upperMsl: null, deltaTempC: null, strength: null }, summary: "本地天气样例",
    };
    await route.fulfill({ json: {
      date, model: "gfs", scoreVersion: CLOUD_SEA_SCORE_VERSION, ...freshCloudSeaFixture(["cs-taizijian"]),
      source: "本地天气样例", stale: false,
      surface: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
      pressure: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
      sites: { "cs-taizijian": { morning: window, evening: window } },
    } });
  });
  try {
    await page.goto("/cloudsea?model=gfs", { waitUntil: "domcontentloaded" });
    const preview = page.getByTestId("basemap-preview");
    await expect(preview).toBeVisible();
    const map = page.locator(".leaflet-container").first();
    const overlay = map.getByRole("img", { name: "云海条件指数点位插值色面" });
    await expect(map).toHaveAttribute("data-map-center", /.+/);
    await expect(overlay).toHaveCount(0);
    releaseSnapshot();
    await expect(overlay).toBeVisible();
    const { marker, index } = await siteMarker(page, { latitude: 30.1755988, longitude: 118.899697, minimumWidth: 13 });
    await expect(marker).toBeVisible();
    await expect.poll(() => overlay.evaluate((element) => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const geometry = await map.evaluate((container, markerIndex) => {
      const preview = container.parentElement!.querySelector<HTMLElement>(".basemap-preview")!;
      const marker = container.querySelectorAll<SVGElement>(".leaflet-overlay-pane path.leaflet-interactive")[markerIndex];
      const image = container.querySelector<HTMLImageElement>('img[alt="云海条件指数点位插值色面"]')!;
      const markerBox = marker.getBoundingClientRect();
      const x = markerBox.x + markerBox.width / 2;
      const y = markerBox.y + markerBox.height / 2;
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let weatherAlpha = 0;
      for (let index = 3; index < pixels.length; index += 4) weatherAlpha = Math.max(weatherAlpha, pixels[index]);
      let hit: { x: number; y: number } | null = null;
      for (let dy = -5; dy <= 5 && !hit; dy += 1) for (let dx = -5; dx <= 5; dx += 1) {
        if (document.elementFromPoint(x + dx, y + dy) === marker) { hit = { x: x + dx, y: y + dy }; break; }
      }
      return {
        mapZ: Number(getComputedStyle(container).zIndex), previewZ: Number(getComputedStyle(preview).zIndex),
        mapBackground: getComputedStyle(container).backgroundColor,
        markerHit: hit,
        weatherAlpha,
      };
    }, index);
    expect(geometry.mapZ).toBeGreaterThan(geometry.previewZ);
    expect(geometry.mapBackground).toBe("rgba(0, 0, 0, 0)");
    expect(geometry.weatherAlpha).toBeGreaterThan(0);
    expect(geometry.markerHit).not.toBeNull();
    await expect(preview).toBeVisible();
    await page.mouse.click(geometry.markerHit!.x, geometry.markerHit!.y);
    await expect(page.locator(".cloudsea-popup")).toContainText("临安太子尖");
  } finally { releaseSnapshot(); release(); }
});

for (const topic of [
  { path: "/cloudsea", model: "gfs", id: "cs-taibaishan", name: "太白山拔仙台", latitude: 33.958, longitude: 107.767, minimumWidth: 13, scope: "cloudsea" },
  { path: "/fireglow", model: "icon", id: "finder-030-location", name: "甘南扎尕那", latitude: 34.563, longitude: 103.521, minimumWidth: 11, scope: "observing" },
] as const) {
  test(`${topic.path} native touch selects a catalog marker without turning it into a blank coordinate`, async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "原生触摸目录点位在手机视口验证");
    await page.route(tiles, (route) => route.fulfill({ status: 200, contentType: "image/png", body: pixel }));
    await page.route(`**/api${topic.path}/snapshot**`, async (route) => {
      const date = new URL(route.request().url()).searchParams.get("date");
      const window = topic.path === "/cloudsea" ? {
        score: 88, conditionLevel: "p90", conditionLabel: "88/100", probabilityLevel: "p90", probabilityLabel: "88/100",
        cloudPosition: "above", positionLabel: "山顶在云层上方", lowCloud: 82, midCloud: 8, highCloud: 5, humidity: 90,
        windSpeed: 2, peakTime: "06:00", pressureStatus: "available", summary: "本地天气样例",
      } : {
        score: 90, band: "medium", bandLabel: "中烧", probabilityLevel: "p60", probabilityLabel: "90/100",
        vividness: 0.72, momentLabel: "云隙", peakTime: "18:30", deckCloud: 35, lowCloud: 20, midCloud: 35,
        highCloud: 40, visibilityKm: 18, sunAltitude: -2, reason: "本地天气样例",
      };
      const now = new Date().toISOString();
      await route.fulfill({ json: {
        date, model: topic.model, source: "本地天气样例", stale: false,
        ...(topic.path === "/cloudsea" ? { scoreVersion: CLOUD_SEA_SCORE_VERSION, ...freshCloudSeaFixture([topic.id]),
          surface: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
          pressure: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
        } : { generatedAt: now, provenance: { version: 1, sourcesBySite: { [topic.id]: [{ provider: "Open-Meteo", dataset: "surface", model: topic.model, sourceFetchedAt: now, providerRunAt: null, observedAt: null }] } },
          sourceQuality: { version: 1, staleScope: "none", bySite: { [topic.id]: { status: "available", model: topic.model } } },
        }),
        sites: { [topic.id]: { morning: window, evening: window } },
      } });
    });
    await page.goto(`${topic.path}?model=${topic.model}`);
    const { map, marker } = await siteMarker(page, topic);
    await expect(marker).toBeVisible();
    if (topic.path === "/fireglow") {
      await expect(map.getByRole("img", { name: "火烧云条件指数分布色块" })).toBeVisible();
    }
    const touchPoint = await marker.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
      for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
        if (document.elementFromPoint(cx + dx, cy + dy) === element) return { x: cx + dx, y: cy + dy };
      }
      return null;
    });
    expect(touchPoint).not.toBeNull();
    await page.touchscreen.tap(touchPoint!.x, touchPoint!.y);
    await expect(page.locator(".mobile-data-sheet-location")).toHaveText(topic.name);
    await expect(page.locator(".mobile-data-sheet-location")).not.toContainText("所点坐标");
    await expect.poll(() => new URL(page.url()).searchParams.get("canonicalId")).toBe(`${topic.scope}:${topic.id}`);
    await expect(page.locator(".topic-pick-marker")).toHaveCount(0);
  });
}

for (const { path } of routes) {
  test(`${path} hands the preview to the live map and leaves dragging usable`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "交接与拖图在桌面验证");
    const release = await holdTiles(page, 200);
    try {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("basemap-preview")).toBeVisible();
      const map = page.locator(".leaflet-container").first();
      await expect(map).toHaveAttribute("data-map-center", /.+/);
      release();
      await expect(page.getByTestId("basemap-preview")).toHaveCount(0);
      const center = await map.getAttribute("data-map-center");
      const box = (await map.boundingBox())!;
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6 + 70, box.y + box.height * 0.4 + 35, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => map.getAttribute("data-map-center")).not.toBe(center);
    } finally { release(); }
  });

  test(`${path} removes the preview and reports a real map error when tiles fail`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "底图失败交接在桌面验证");
    const release = await holdTiles(page, 503);
    try {
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("basemap-preview")).toBeVisible();
      await expect(page.locator(".leaflet-container").first()).toHaveAttribute("data-map-center", /.+/);
      release();
      await expect(page.getByTestId("basemap-preview")).toHaveCount(0);
      await expect(page.getByTestId("map-tile-render-status")).toContainText("地图底图或图层加载失败");
      await expect(page.getByRole("button", { name: "重试地图图层" })).toBeVisible();
    } finally { release(); }
  });
}
