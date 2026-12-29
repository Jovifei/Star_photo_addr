import { expect, test } from "./offline-test.js";
import { readFileSync } from "node:fs";
import {
  installGeocodingMock,
  installNextApiMock,
  installOpenMeteoMock,
} from "./mock-open-meteo.js";
import { openMobileMapPanel } from "./mobile-map-panel.js";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/open-meteo.json", import.meta.url), "utf8"),
);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await installOpenMeteoMock(page, fixture);
  await installGeocodingMock(page);
  await installNextApiMock(page, fixture);
});

test("暗夜选址的 B1-B4 卡片可组合筛选并同步点位数量", async ({ page }, testInfo) => {
  await page.goto("/sites");
  let panel = page.locator(".observing-map-control:visible");
  if (testInfo.project.name === "mobile") {
    await openMobileMapPanel(page, "places");
    const drawer = page.getByTestId("mobile-map-panel-drawer");
    await expect(drawer).toHaveAttribute("aria-hidden", "false");
    panel = drawer.locator(".observing-map-control");
  } else {
    await page.getByRole("tab", { name: "图层与偏好" }).click();
    panel = page.locator(".observing-map-control:visible");
  }
  await expect(panel).toBeVisible();
  const cards = panel.locator(".observing-baseline-chip");
  await expect(cards).toHaveCount(4);
  await expect(cards.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(cards.nth(3)).toHaveAttribute("aria-pressed", "false");

  await cards.nth(3).click();
  await expect(cards.nth(3)).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toContainText("B1–B4");

  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute("aria-pressed", "false");
  await expect(panel).toContainText("B1、B3、B4");
});

test("sites workspace exposes the B1–B4 presets in the command bar with visible colors and synced markers", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Bortle 过滤条几何只测桌面");
  await page.goto("/sites");
  const commandBar = page.getByTestId("workspace-commandbar");
  const bar = commandBar.getByTestId("bortle-filter-bar");
  await expect(bar).toBeVisible();
  await expect(page.locator(".workspace-canvas .bortle-filter-bar")).toHaveCount(0);
  const commandBox = await commandBar.boundingBox();
  const barBox = await bar.boundingBox();
  expect(commandBox).not.toBeNull();
  expect(barBox).not.toBeNull();
  expect(barBox!.y).toBeGreaterThanOrEqual(commandBox!.y);
  expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(commandBox!.y + commandBox!.height + 1);

  const buttons = bar.getByRole("button");
  await expect(buttons).toHaveCount(4);
  for (let index = 0; index < 4; index += 1) {
    await expect(buttons.nth(index)).toHaveAttribute(
      "aria-pressed",
      index < 3 ? "true" : "false",
    );
    await expect(buttons.nth(index)).toContainText(`B${index + 1}`);
  }
  const fills = await buttons.evaluateAll((nodes) =>
    nodes.map((node) => {
      const swatch = node.querySelector("i");
      return swatch ? getComputedStyle(swatch).backgroundColor : "";
    }),
  );
  expect(new Set(fills).size).toBe(4);
  for (const fill of fills) {
    expect(fill === "rgb(0, 0, 0)" || fill === "rgb(34, 34, 34)").toBe(false);
  }

  const container = page.locator(".leaflet-container").first();
  await expect(container).toHaveAttribute("data-observing-site-count", "238");
  await expect(page.locator('.observing-site-dot[data-bortle="1"]').first()).toBeAttached();

  const threshold = commandBar.getByRole("slider", { name: "推荐分数门槛" });
  await buttons.nth(3).click();
  await expect(buttons.nth(3)).toHaveAttribute("aria-pressed", "true");
  await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "false");
  await expect(container).toHaveAttribute("data-observing-site-count", "44");
  await expect(threshold).toHaveValue("50");

  await buttons.nth(0).click();
  await expect(buttons.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(buttons.nth(3)).toHaveAttribute("aria-pressed", "false");
  await expect(container).toHaveAttribute("data-observing-site-count", "37");
  await expect(threshold).toHaveValue("85");
});

test("稀疏坐标的观星计划兼容链接保留选点上下文", async ({ page }) => {
  await page.goto("/planner?lat=42.97&lng=97.43&name=%E5%8F%96%E6%A0%B7%E7%82%B9");
  await expect.poll(() => new URL(page.url()).pathname).toBe("/");
  const target = new URL(page.url());
  expect(target.searchParams.get("lat")).toBe("42.97");
  expect(target.searchParams.get("lng")).toBe("97.43");
  expect(target.searchParams.get("name")).toBe("取样点");
  await expect(page.locator(".map-stage")).toBeVisible();
});

test("火烧云地图在宽屏占满工作区而不是被 1680px 中心限宽", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "宽屏几何只在桌面项目验证");
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto("/fireglow");
  const workspace = page.locator(".fireglow-workspace");
  await expect(workspace).toBeVisible();
  const box = await workspace.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeLessThanOrEqual(1);
  expect(box!.x + box!.width).toBeGreaterThanOrEqual(1919);
  const panel = await page.locator(".fireglow-panel").boundingBox();
  const map = await page.locator(".fireglow-map").boundingBox();
  expect(map?.x ?? 999).toBeLessThanOrEqual(20);
  expect((panel?.x ?? 0) + (panel?.width ?? 0)).toBeGreaterThanOrEqual(1900);
});

test("火烧云主要控制遵守紧凑桌面与粗指针触控高度", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "触控高度只需桌面项目验证一次");
  await page.goto("/fireglow");
  const controls = page.locator(".fireglow-controls button:visible");
  await expect(page.locator(".fireglow-controls button:visible:not(.fg-open)")).toHaveCount(7);
  await expect(page.getByRole("button", { name: "两日图览" })).toBeVisible();
  await expect(controls).toHaveCount(8);
  const heights = await controls.evaluateAll((buttons) =>
    buttons.map((button) => button.getBoundingClientRect().height),
  );
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  expect(heights.every((height) => coarse ? height >= 44 : height >= 32 && height <= 36)).toBe(true);
});

test("火烧云选中点详情进入独立证据列", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "三栏结构只需桌面验证");
  const scoreWindow = {
    score: 80,
    band: "strong",
    bandLabel: "大烧",
    probabilityLabel: "80–88%",
    probabilityLevel: "p80",
    vividness: 0.8,
    momentLabel: "中云爆发",
    peakTime: "19:00",
    deckCloud: 30,
    lowCloud: 10,
    midCloud: 40,
    highCloud: 55,
    visibilityKm: 18,
    sunAltitude: -1.5,
    goldenTime: "19:10",
    blueTime: "19:30",
    astroTime: "19:52",
    reason: "E2E 详情点位",
  };
  await page.route("**/api/fireglow/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-08-30";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        date,
        model: "icon",
        generatedAt: "2026-08-30T12:00:00.000Z",
        source: "E2E fireglow snapshot",
        stale: false,
        sites: {
          "finder-001-location": {
            evening: scoreWindow,
            morning: scoreWindow,
          },
        },
      }),
    });
  });
  await page.goto("/fireglow?model=icon");
  await page.locator(".fireglow-list button").first().click();
  const inspector = page.locator(".fireglow-site-detail").first();
  await expect(inspector).toBeVisible();
  await expect(inspector).not.toHaveAttribute("aria-modal", "true");
  await expect(page.locator(".fireglow-panel .fireglow-site-detail")).toHaveCount(0);
  const panelBox = await page.locator(".fireglow-panel").boundingBox();
  const mapBox = await page.locator(".fireglow-map").boundingBox();
  const inspectorBox = await inspector.boundingBox();
  expect(panelBox).not.toBeNull();
  expect(mapBox).not.toBeNull();
  expect(inspectorBox).not.toBeNull();
  expect(mapBox!.x + mapBox!.width).toBeLessThanOrEqual(panelBox!.x + 1);
  expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(inspectorBox!.x + 1);
});

test("当前时次评分不可用时明确显示数据不足，不把未知点当低分", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "评分未知态只需桌面主地图回归一次");
  await page.route("**/api/observing/snapshot**", async (route) => {
    const url = new URL(route.request().url());
    const focusTime = url.searchParams.get("time");
    const body = {
      date: url.searchParams.get("date") ?? "2026-08-26",
      days: 1,
      model: url.searchParams.get("model") ?? "icon",
      generatedAt: "2026-08-26T00:00:00.000Z",
      integrityVersion: "weather-integrity-v3",
      sourceFetchedAt: "2026-08-26T00:00:00.000Z",
      source: "E2E unknown snapshot",
      stale: true,
      sites: {},
      ...(focusTime ? { focusTime, focusScores: {} } : {}),
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/?overlay=forecast-cloud&view=combined");
  await page.getByRole("tab", { name: "图层与偏好" }).click();
  const panel = page.locator(".observing-map-control:visible");
  await expect(panel).toHaveAttribute("data-score-status", "degraded", { timeout: 15000 });
  await expect(panel.getByTestId("map-recommendation-eligibility")).toHaveAttribute("data-state", "withheld");
  await expect(panel.getByTestId("map-recommendation-eligibility")).toContainText("不发布推荐");
  await expect(panel.locator(".observing-unknown-option")).toContainText("数据不足");
});

test("卫星强制刷新失败时保留上一帧并标记降级", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "卫星刷新保留上一帧只需桌面地图回归一次");
  await page.route("**/api/satellite/times**", async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("refresh") === "1") {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "测试中的卫星上游不可用" }) });
      return;
    }
    await route.fallback();
  });
  await page.goto("/?overlay=satellite-cloud&view=satellite");
  await expect(page.locator(".satellite-frame-badge")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("tab", { name: "图层与偏好", exact: true }).click();
  const refresh = page.getByRole("button", { name: "强制刷新天气、卫星目录和数据源状态" });
  await refresh.click();
  const satelliteStatus = page.getByTestId("satellite-render-status");
  await expect(satelliteStatus).toContainText("数据目录降级", { timeout: 15000 });
  await expect(satelliteStatus).toContainText("测试中的卫星上游不可用");
  await expect(satelliteStatus).toContainText("已保留上一帧");
  await expect(page.locator(".satellite-frame-badge")).toHaveCount(1);
  await expect(page.locator(".satellite-layer-error")).toHaveCount(0);
});
