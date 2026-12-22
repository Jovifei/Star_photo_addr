import { expect, test } from "./offline-test.js";
import { CLOUD_SEA_SCORE_VERSION } from "../../src/lib/cloudsea";
import { freshCloudSeaFixture } from "./cloudsea-fixture.js";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function pressureAwareWindow(date: string) {
  return {
    score: 88,
    conditionLevel: "p90",
    conditionLabel: "88/100",
    probabilityLevel: "p90",
    probabilityLabel: "88/100",
    cloudPosition: "above",
    positionLabel: "山顶在云层上方",
    cloudBaseM: 500,
    cloudTopM: 1000,
    cloudTopUpperM: 1250,
    altitudeDiffM: 308,
    lowCloud: 82,
    midCloud: 8,
    highCloud: 5,
    humidity: 90,
    windSpeed: 1.5,
    peakTime: "06:00",
    pressureTime: `${date}T06:00`,
    pressureStatus: "available",
    pressureConfidence: "中",
    inversion: {
      status: "detected",
      lowerMsl: 500,
      upperMsl: 750,
      deltaTempC: 2,
      strength: "moderate",
    },
    summary:
      "数值模式压力剖面显示山顶至少高出低层云顶上界 308m；低云 82%，近地风较弱；并检测到约 2°C 的低层逆温证据。",
  };
}

test("cloudsea renders pressure-derived evidence and opens the evidence inspector", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "云海 pressure 详情主流程由桌面 Chromium 验证一次");

  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date =
      new URL(route.request().url()).searchParams.get("date") ?? "2026-09-07";
    const window = pressureAwareWindow(date);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        date,
        model: "gfs",
        scoreVersion: CLOUD_SEA_SCORE_VERSION,
        ...freshCloudSeaFixture(["cs-taizijian"]),
        source: "E2E surface + pressure-level model profile",
        stale: false,
        surface: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
        pressure: {
          status: "available",
          availableSites: 1,
          totalSites: 1,
          failedSites: 0,
        },
        sites: {
          "cs-taizijian": {
            morning: window,
            evening: window,
          },
        },
      }),
    });
  });
  await page.route(
    /https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "image/png",
        body: onePixelPng,
      }),
  );

  await page.goto("/cloudsea");

  await expect(page.locator(".cloudsea-beta-banner").first()).toContainText(
    "压力层数值模式剖面",
  );
  await expect(page.locator(".cloudsea-beta-banner").first()).toContainText(
    "不是探空或现场仪器实测",
  );

  const taizijian = page
    .locator(".cloudsea-card")
    .filter({ hasText: "临安太子尖" });
  await expect(taizijian).toBeVisible({ timeout: 15_000 });
  await expect(taizijian).toContainText("88/100");
  await expect(taizijian).toContainText("山顶在云层上方");
  await taizijian.click();

  const inspector = page.locator(".cloudsea-site-detail");
  await expect(inspector).toBeVisible();
  await expect(inspector).not.toHaveAttribute("aria-modal", "true");
  await expect(inspector).toContainText("数值模式垂直云层证据");
  await expect(inspector).toContainText("逆温证据");
  await expect(inspector).toContainText("中等逆温 · +2°C");
  await expect(inspector).toContainText("模式云顶范围 (MSL)");
  await expect(inspector).toContainText("1000–1250 m");
  await expect(inspector).toContainText("模式云顶上界 308m");
  await expect(inspector).not.toContainText("估算云顶层位");

  const pressureEvidence = inspector.getByTestId("cloudsea-pressure-evidence");
  await expect(pressureEvidence).toContainText("压力层时次齐备");
  await expect(pressureEvidence).toContainText("当前地点的压力层数据覆盖情况");
  await expect(pressureEvidence).not.toContainText("pressure 覆盖状态");
});

test("cloudsea labels partial ground-weather coverage as degraded", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "地面天气覆盖降级只需桌面 Chromium 验证一次");
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-09-23";
    const window = pressureAwareWindow(date);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        date,
        model: "gfs",
        scoreVersion: CLOUD_SEA_SCORE_VERSION,
        ...freshCloudSeaFixture(["cs-taizijian"]),
        source: "E2E partial surface coverage",
        stale: false,
        refreshError: "地面天气仅 2/54 地点窗口完整",
        surface: { status: "partial", availableSites: 1, totalSites: 54, failedSites: 53 },
        pressure: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
        sites: { "cs-taizijian": { morning: window, evening: window } },
      }),
    });
  });
  await page.route(
    /https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/,
    (route) => route.fulfill({ status: 200, contentType: "image/png", body: onePixelPng }),
  );

  await page.goto("/cloudsea");
  const status = page.getByTestId("cloudsea-evidence-status");
  await expect(status).toContainText("地面天气 1/54 地点窗口完整");
  await expect(status).not.toContainText("2/54");
});

test("cloudsea fails closed when a snapshot has no surface coverage summary", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "旧快照缺少地面覆盖摘要只需桌面 Chromium 验证一次");
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-09-23";
    const window = pressureAwareWindow(date);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        date,
        model: "gfs",
        scoreVersion: CLOUD_SEA_SCORE_VERSION,
        generatedAt: `${date}T00:30:00.000Z`,
        source: "E2E legacy snapshot without surface coverage",
        stale: false,
        pressure: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
        sites: { "cs-taizijian": { morning: window, evening: window } },
      }),
    });
  });
  await page.route(
    /https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/,
    (route) => route.fulfill({ status: 200, contentType: "image/png", body: onePixelPng }),
  );

  await page.goto("/cloudsea");
  await expect(page.locator('.cloudsea-beta-banner[role="status"]')).toContainText("地面天气覆盖摘要不完整");
});

test("cloudsea fails closed when an available surface summary omits coverage counts", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "云海覆盖计数契约只需桌面 Chromium 验证一次");
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? "2026-09-23";
    const window = pressureAwareWindow(date);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        date,
        model: "gfs",
        scoreVersion: CLOUD_SEA_SCORE_VERSION,
        generatedAt: `${date}T00:30:00.000Z`,
        source: "E2E malformed surface summary",
        stale: false,
        surface: { status: "available", failedSites: 0 },
        pressure: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
        sites: { "cs-taizijian": { morning: window, evening: window } },
      }),
    });
  });
  await page.route(
    /https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/,
    (route) => route.fulfill({ status: 200, contentType: "image/png", body: onePixelPng }),
  );

  await page.goto("/cloudsea");
  await expect(page.locator('.cloudsea-beta-banner[role="status"]')).toContainText("地面天气覆盖摘要不完整");
});
