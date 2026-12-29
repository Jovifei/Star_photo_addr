import { expect, test } from "./offline-test.js";
import { expandMobileDataSheet } from "./mobile-data-sheet.js";
import { installGeocodingMock, installNextApiMock, installOpenMeteoMock } from "./mock-open-meteo.js";
import { readFileSync } from "node:fs";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/open-meteo.json", import.meta.url), "utf8"));
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await installOpenMeteoMock(page, fixture);
  await installGeocodingMock(page);
  await installNextApiMock(page, fixture);
});

test("failed map tiles can be retried and clear only after successful loads", async ({page}) => {
  let fail = true;
  let recovered = 0;
  await page.route('https://tile.openstreetmap.org/**', route => {
    if(fail) return route.fulfill({status:503,body:'offline'});
    recovered++;
    return route.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')});
  });
  await page.route('https://lpm.darkmap.cn/**',route=>route.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')}));
  await page.goto('/');
  await expect(page.locator('.map-tile-error')).toBeVisible();
  // A retry which still fails must not permanently dismiss the error.
  await page.getByRole('button',{name:'重试地图图层'}).click();
  await expect(page.locator('.map-tile-error')).toBeVisible();
  const drawer = page.getByTestId('mobile-map-panel-drawer');
  if(await drawer.count()) await expect(drawer).toHaveAttribute('aria-hidden','true');
  fail = false;
  await page.getByRole('button',{name:'重试地图图层'}).click();
  await expect.poll(()=>recovered).toBeGreaterThan(0);
  await expect(page.locator('.map-tile-error')).toHaveCount(0);
});

test("地图底图 tile 失败和天气网格失败分别显示原因", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "画布失败状态在手机 Chromium 验证一次");
  await page.route(/https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/, (route) =>
    route.fulfill({ status: 503, contentType: "text/plain", body: "tile unavailable" }),
  );
  await page.route("**/api/forecast**", (route) =>
    route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "天气网格接口 HTTP 502" }) }),
  );
  await page.goto("/?overlay=forecast-cloud&view=combined");
  await expect(page.locator(".map-tile-error")).toContainText("地图底图或图层加载失败", { timeout: 15000 });
  await expect(page.locator(".cloud-overlay-error")).toContainText("云图加载失败", { timeout: 15000 });
  await expect(page.locator(".cloud-overlay-error")).toContainText("强制重试");
  const tile = await page.locator(".map-tile-error").boundingBox();
  const cloud = await page.locator(".cloud-overlay-error").boundingBox();
  expect(tile && cloud).toBeTruthy();
  expect(tile!.y).toBeGreaterThanOrEqual(cloud!.y + cloud!.height);
  expect(Math.abs(tile!.x - cloud!.x)).toBeLessThanOrEqual(1);
  await page.goto('/?lat=30.2741&lng=120.1551&name=Hangzhou');
  if (info.project.name === "mobile") await expandMobileDataSheet(page);
  await expect(page.getByRole('img',{name:'星空分：暂无评分'})).toBeVisible();
});

test("切换专题时导航、日期和刷新保持对齐", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const width = mobile ? 320 : 1440;
  await page.setViewportSize({ width, height: 844 });
  const measure = async (path: string) => {
    await page.goto(path);
    const nav = page.locator(".product-header .nav-tabs");
    await expect(nav).toBeVisible();
    const header = await nav.boundingBox();
    if (mobile) {
      expect(header!.x).toBe(0);
      expect(header!.width).toBe(width);
    }
    const toolbar = page.locator(".product-topic-toolbar");
    const refresh = toolbar.locator(".fireglow-refresh, .cloudsea-refresh");
    await expect(refresh).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    return {
      nav: header,
      range: await toolbar.locator('[data-mode="range"]').boundingBox(),
      refresh: await refresh.boundingBox(),
    };
  };
  const cloud = await measure("/cloudsea");
  expect(await measure("/fireglow")).toEqual(cloud);
  await page.setViewportSize({ width: 1199, height: 844 });
  await expect.poll(async () => (await page.locator(".nav-tabs").boundingBox())?.x).toBe(0);
});

test("桌面搜索框与定位按钮对齐并容纳输入框", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const search = page.locator(".workspace-commandbar .search-box");
  await expect(search).toBeVisible();
  const a = await search.boundingBox();
  const b = await page.locator(".workspace-commandbar .locate-button").boundingBox();
  expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1);
  expect(a!.height).toBe(b!.height);
  expect(await search.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
