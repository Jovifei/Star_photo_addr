import { expect, test } from "./offline-test.js";
import { readFileSync } from "node:fs";
import {
  buildNormalizedForecasts,
  installGeocodingMock,
  installNextApiMock,
  installOpenMeteoMock,
} from "./mock-open-meteo.js";
import { expandMobileDataSheet } from "./mobile-data-sheet.js";
import type { HourWeather } from "@/lib/types";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/open-meteo.json", import.meta.url), "utf8"));
const selectedUrl = "/?lat=30.4694&lng=119.5978&name=%E5%A4%A9%E8%8D%92%E5%9D%AA&model=icon&overlay=forecast-cloud";

const candidatePointUrl = "/?lat=30.1755988&lng=118.899697&name=太子尖&model=gfs";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await installOpenMeteoMock(page, fixture);
  await installGeocodingMock(page);
  await installNextApiMock(page, fixture);
});

test("new sessions use Best Match while explicit ICON still withholds incomplete scores", async ({ page }, info) => {
  const models: string[] = [];
  await page.route("**/api/forecast?**", async route => {
    const url = new URL(route.request().url());
    const latitudes = (url.searchParams.get("latitude") ?? "").split(",").filter(Boolean);
    const longitudes = (url.searchParams.get("longitude") ?? "").split(",").filter(Boolean);
    const model = url.searchParams.get("model") ?? "best_match";
    if (latitudes.length === 1 && latitudes[0] === "30.4694") models.push(model);
    const locations = buildNormalizedForecasts(fixture, latitudes, longitudes, 14, model);
    for (const location of locations) {
      location.hourly = location.hourly.map((hour: HourWeather) => ({
        ...hour, visibility: model === "icon" ? null : 20_000,
      }));
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ locations, metadata: locations[0]?.metadata }) });
  });

  await page.goto("/?lat=30.4694&lng=119.5978&name=default-model");
  const evidence = page.getByTestId(info.project.name === "mobile" ? "mobile-data-sheet" : "workspace-inspector");
  await expect(page.getByTestId("home-context-strip")).toHaveAttribute("data-model", "BEST_MATCH");
  await expect.poll(() => models).toContain("best_match");
  if (info.project.name === "mobile") await expandMobileDataSheet(page);
  await expect(evidence.getByTestId("selected-data-state")).toContainText("当前数据完整");

  if (info.project.name === "desktop") {
    await page.getByRole("tab", { name: "图层与偏好" }).click();
    await page.getByRole("button", { name: "ICON", exact: true }).click();
    await expect(page.getByRole("button", { name: "ICON", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("home-context-strip")).toHaveAttribute("data-model", "ICON");
    await page.getByRole("tab", { name: "地点详情" }).click();
    await expect(evidence.getByTestId("observation-reason-card")).toContainText("缺能见度");
    await page.getByRole("tab", { name: "图层与偏好" }).click();
    await page.getByRole("button", { name: "最佳匹配", exact: true }).click();
    await expect(page.getByRole("button", { name: "最佳匹配", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("home-context-strip")).toHaveAttribute("data-model", "BEST_MATCH");
    await page.getByRole("tab", { name: "地点详情" }).click();
    await expect(evidence.getByTestId("selected-data-state")).toContainText("当前数据完整");
  }

  await page.goto(selectedUrl);
  await expect(page.getByTestId("home-context-strip")).toHaveAttribute("data-model", "ICON");
  if (info.project.name === "mobile") await expandMobileDataSheet(page);
  await expect(evidence.getByTestId("observation-reason-card")).toContainText("缺能见度");
  await expect(evidence.getByTestId("recommendation-eligibility")).toContainText("不发布推荐");
});

for (const project of ["mobile", "desktop"] as const) {
  test(`${project}: normal selected data and recommendation axes are explicit`, async ({ page }, info) => {
    test.skip(info.project.name !== project, `${project} data-state contract runs in its project`);
    await page.setViewportSize(project === "mobile" ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.goto(selectedUrl);
    if (project === "mobile") await expandMobileDataSheet(page);
    const evidence = page.getByTestId(project === "mobile" ? "mobile-data-sheet" : "workspace-inspector");
    await expect(evidence.getByTestId("observation-reason-card")).toBeVisible({ timeout: 20_000 });
    await expect(evidence.getByTestId("selected-data-state")).toContainText("当前数据完整");
    await expect(evidence.getByTestId("recommendation-eligibility")).toContainText("已通过推荐数据门禁");
    if (project === "mobile") {
      await expect(page.getByTestId("provider-health-scope")).toHaveCount(0);
    }
  });
}

test("HTTP 200 with incomplete scoring fields is partial and withholds recommendation", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "integrity presentation runs once on desktop");
  await page.route("**/api/forecast?**", async (route) => {
    const url = new URL(route.request().url());
    const locations = buildNormalizedForecasts(
      fixture,
      (url.searchParams.get("latitude") ?? "").split(",").filter(Boolean),
      (url.searchParams.get("longitude") ?? "").split(",").filter(Boolean),
      14,
      url.searchParams.get("model") ?? "icon",
    );
    for (const location of locations) {
      location.hourly = location.hourly.map((hour: HourWeather) => ({ ...hour, visibility: null }));
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ locations, metadata: locations[0]?.metadata }) });
  });
  await page.goto(selectedUrl);
  const evidence = page.getByTestId("workspace-inspector");
  await expect(evidence.getByTestId("selected-data-state")).toContainText("数据部分可用", { timeout: 20_000 });
  await expect(evidence.getByTestId("observation-reason-card")).toContainText("缺能见度");
  await expect(evidence.getByTestId("observation-reason-card")).not.toContainText("正在同步");
  await expect(evidence.getByTestId("recommendation-eligibility")).toContainText("不发布推荐");
  await expect(page.locator(".candidate-score-number strong").filter({ hasText: "94" })).toHaveCount(0);
});

test("candidate comparison uses one Best Match batch and preserves ICON facts when visibility blocks scoring", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  await page.addInitScript(() => {
    localStorage.setItem("perseids-custom-candidates-v1", JSON.stringify(Array.from({ length: 6 }, (_, index) => ({
      id: `evidence-candidate-${index}`, name: index === 0 ? "红测点" : `候选点${index + 1}`,
      province: "上海", city: "上海", latitude: 31.6 + index / 10, longitude: 121.3 + index / 10,
      elevation: null, source: "自定义",
    }))));
  });
  const candidateBatchSizes: number[] = [];
  const candidateModels: string[] = [];
  let candidateSourceTime = "";
  const selectedModels: string[] = [];
  await page.route("**/api/forecast?**", async (route) => {
    const url = new URL(route.request().url());
    const latitudes = (url.searchParams.get("latitude") ?? "").split(",").filter(Boolean);
    const longitudes = (url.searchParams.get("longitude") ?? "").split(",").filter(Boolean);
    const model = url.searchParams.get("model") ?? "icon";
    if (latitudes.includes("31.6")) {
      candidateBatchSizes.push(latitudes.length);
      candidateModels.push(model);
    }
    if (latitudes.length === 1 && latitudes[0] === "30.4694" && longitudes[0] === "119.5978") selectedModels.push(model);
    const locations = buildNormalizedForecasts(
      fixture,
      latitudes,
      longitudes,
      14,
      model,
    );
    const candidateIndex = latitudes.indexOf("31.6");
    if (candidateIndex >= 0 && model === "best_match") {
      candidateSourceTime = locations[candidateIndex].metadata.sourceFetchedAt;
    }
    for (const location of locations) {
      location.hourly = location.hourly.map((hour: HourWeather) => ({
        ...hour, cloudCover: 35, precipitationProbability: 15, windSpeed: 3.4,
        visibility: model === "icon" ? null : 20_000,
      }));
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ locations, metadata: locations[0]?.metadata }) });
  });
  await page.goto(selectedUrl);
  if (mobile) await expandMobileDataSheet(page);
  const card = page.locator(mobile ? ".mobile-sheet-candidates .candidate-card" : ".candidate-card").filter({ hasText: "红测点" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => candidateBatchSizes, { timeout: 20_000 }).toEqual([6]);
  await expect.poll(() => candidateModels, { timeout: 20_000 }).toEqual(["best_match"]);
  expect(new Date(candidateSourceTime).toISOString()).toBe(candidateSourceTime);
  await expect(card.getByTestId("candidate-provenance")).toContainText("原始抓取：" + candidateSourceTime, { timeout: 20_000 });
  await expect.poll(async () => card.locator(".candidate-score-number strong").textContent(), { timeout: 20_000 }).toMatch(/^\d+$/);
  await expect(card.getByTestId("candidate-provenance")).toContainText("最佳匹配");
  const selectedRow = page.locator(".star-window-table tbody tr").first();
  await expect.poll(async () => selectedRow.locator(".cell-score").first().textContent(), { timeout: 20_000 }).toMatch(/^\d+$/);
  await expect.poll(() => selectedModels, { timeout: 20_000 }).toContain("best_match");

  await page.getByRole("combobox", { name: "候选评分模型" }).selectOption("icon");
  await expect.poll(() => candidateModels, { timeout: 20_000 }).toEqual(["best_match", "icon"]);
  await expect.poll(() => candidateBatchSizes).toEqual([6, 6]);
  await expect(card.locator(".candidate-score-number")).toContainText("—");
  await expect(card.locator(".candidate-status-pill")).toContainText("缺能见度");
  await expect(card.locator(".candidate-metrics-row")).toContainText("云量 35%");
  await expect(card.locator(".candidate-metrics-row")).toContainText("降水 15%");
  await expect(card.locator(".candidate-metrics-row")).toContainText("风速 3.4m/s");
  await expect(card.getByTestId("candidate-provenance")).toContainText("ICON");
  await expect.poll(async () => selectedRow.locator(".cell-status").first().textContent(), { timeout: 20_000 }).toContain("缺能见度");
  const tableRow = page.locator(".star-window-table tbody tr").filter({ hasText: "红测点" });
  await expect(tableRow.locator(".cell-status").first()).toContainText("缺能见度");
  await expect(tableRow.locator(".cell-evidence").first()).toContainText("云 35%");
  await page.getByRole("button", { name: "切换到最佳匹配模型重算" }).click();
  await expect.poll(async () => card.locator(".candidate-score-number strong").textContent(), { timeout: 20_000 }).toMatch(/^\d+$/);
  await expect(card.getByTestId("candidate-provenance")).toContainText("最佳匹配");
  await expect.poll(async () => selectedRow.locator(".cell-score").first().textContent(), { timeout: 20_000 }).toMatch(/^\d+$/);
});

test("selected StarWindow row does not inherit raster loading while Best Match evidence is ready", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "selected-row model separation is covered once on desktop");
  let releaseRaster: () => void = () => {};
  const rasterGate = new Promise<void>((resolve) => { releaseRaster = resolve; });
  await page.route("**/api/forecast?**", async (route) => {
    const url = new URL(route.request().url());
    const latitudes = (url.searchParams.get("latitude") ?? "").split(",").filter(Boolean);
    const longitudes = (url.searchParams.get("longitude") ?? "").split(",").filter(Boolean);
    const model = url.searchParams.get("model") ?? "icon";
    const selectedRaster =
      model === "icon" &&
      latitudes.length === 1 &&
      latitudes[0] === "30.4694" &&
      longitudes[0] === "119.5978";
    if (selectedRaster) await rasterGate;
    const locations = buildNormalizedForecasts(
      fixture,
      latitudes,
      longitudes,
      14,
      model,
    );
    for (const location of locations) {
      location.hourly = location.hourly.map((hour: HourWeather) => ({
        ...hour,
        visibility: 20_000,
      }));
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ locations, metadata: locations[0]?.metadata }),
    });
  });

  await page.goto(selectedUrl);
  const selectedRow = page.locator(".star-window-table tbody tr").first();
  await expect(selectedRow).toBeVisible({ timeout: 20_000 });
  await expect.poll(
    async () => selectedRow.locator(".cell-score").first().textContent(),
    { timeout: 20_000 },
  ).toMatch(/^\d+$/);
  await expect(selectedRow.locator(".cell-loading")).toHaveCount(0);

  releaseRaster();
});

test("StarWindowTable explains a Best Match quota failure while keeping scores withheld", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  test.skip(!mobile && info.project.name !== "desktop", "candidate request failure presentation runs on desktop and mobile");
  await page.addInitScript(() => {
    localStorage.setItem("perseids-custom-candidates-v1", JSON.stringify([{
      id: "quota-candidate", name: "额度测试点", province: "上海", city: "上海",
      latitude: 31.6, longitude: 121.3, elevation: null, source: "自定义",
    }]));
  });
  const requestedModels: string[] = [];
  await page.route("**/api/forecast?**", async (route) => {
    const url = new URL(route.request().url());
    const model = url.searchParams.get("model") ?? "icon";
    requestedModels.push(model);
    await route.fulfill({
      status: 429,
      headers: { "Retry-After": "7200", "X-Weather-Limit": "daily" },
      contentType: "application/json",
      body: JSON.stringify({ error: "天气上游每日额度已用尽", stale: false }),
    });
  });
  await page.goto(selectedUrl);
  if (mobile) await expandMobileDataSheet(page);
  await expect.poll(() => requestedModels, { timeout: 20_000 }).toContain("best_match");
  const tableRow = page.locator(".star-window-table tbody tr").filter({ hasText: "额度测试点" });
  await expect(tableRow).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("candidate-forecast-request-status")).toContainText("天气上游每日额度已用尽");
  await expect(page.getByTestId("candidate-forecast-request-status")).toContainText("7200 秒后重试");
  await expect(tableRow.locator(".cell-score").first()).toContainText("—");
});

test("provider degradation stays separate from selected-data eligibility", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "provider/data axis separation runs once on desktop");
  await page.route("**/api/data-status**", (route) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      status: "degraded",
      checkedAt: new Date().toISOString(),
      cached: false,
      sources: {
        weather: { id: "weather", label: "Open-Meteo 云量", status: "degraded", detail: "probe 429", checkedAt: new Date().toISOString() },
        satellite: { id: "satellite", label: "NASA GIBS", status: "available", detail: "ok", checkedAt: new Date().toISOString() },
        "light-pollution": { id: "light-pollution", label: "VIIRS", status: "available", detail: "ok", checkedAt: new Date().toISOString() },
        tianditu: { id: "tianditu", label: "天地图", status: "unconfigured", detail: "optional", checkedAt: new Date().toISOString() },
        "local-dark-sky": { id: "local-dark-sky", label: "Bortle/SQM", status: "not-installed", detail: "optional", checkedAt: new Date().toISOString() },
      },
    }),
  }));
  await page.goto(selectedUrl);
  const evidence = page.getByTestId("workspace-inspector");
  await expect(evidence.getByTestId("selected-data-state")).toContainText("当前数据完整", { timeout: 20_000 });
  await expect(evidence.getByTestId("recommendation-eligibility")).toContainText("已通过推荐数据门禁");
  await page.getByRole("tab", { name: "图层与偏好" }).click();
  await expect(page.getByTestId("provider-health-scope")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.source-status-row[data-status="degraded"]').first()).toContainText("上游检测降级");
  await expect(page.getByTestId("provider-health-scope")).toContainText("上游探测只说明");
});

test("candidate batch recovers once after transient failure without manual refresh", async ({ page }, info) => {
  await page.clock.install();
  let attempts = 0;
  let firstFailureTime = 0;
  const isCandidateBatch = (url: URL) => url.pathname === "/api/forecast" &&
    url.searchParams.get("model") === "best_match" && url.searchParams.get("days") === "14" &&
    (url.searchParams.get("latitude") ?? "").split(",").filter(Boolean).length > 1;
  let releaseFailure!: () => void;
  const firstFailureGate = new Promise<void>((resolve) => { releaseFailure = resolve; });
  await page.route("**/api/forecast?**", async route => {
    const url = new URL(route.request().url());
    if (!isCandidateBatch(url)) return route.fallback();
    attempts += 1;
    expect(url.searchParams.has("refresh")).toBe(false);
    if (attempts === 1) {
      await firstFailureGate;
      // Freeze before delivering the failure: response parsing/rendering must
      // not consume the 60-second recovery interval on a slower browser.
      await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1_000));
      firstFailureTime = await page.evaluate(() => Date.now());
      return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:"天气服务暂时不可用"})});
    }
    return route.fallback();
  });
  await page.goto(candidatePointUrl);
  if (info.project.name === "mobile") await expandMobileDataSheet(page);
  await expect(page.locator(".star-window-table")).toBeVisible();
  const failureResponse = page.waitForResponse((response) => response.status() === 503 && isCandidateBatch(new URL(response.url())));
  releaseFailure();
  await failureResponse;
  const card = page.getByRole("group", { name: "太子尖 候选预报", exact: true });
  const provenance = card.getByTestId("candidate-provenance");
  const score = card.locator(".candidate-score-number strong");
  // The sidebar and detail table share the batch but load independently.
  // Observe the failing location in the sidebar even if the table subscribed later.
  await expect.poll(async () => {
    await page.clock.runFor(16);
    return (await provenance.allTextContents()).join(" ");
  }).toContain("天气服务暂时不可用");
  await expect(card).toBeVisible();
  await expect(card.locator(".candidate-status-pill")).toHaveText("请求失败");
  await expect(score).toHaveText("—");

  await page.clock.pauseAt(new Date(firstFailureTime + 59_000));
  expect(attempts).toBe(1);
  await page.clock.fastForward(3_000);
  await expect.poll(() => attempts).toBe(2);
  await expect.poll(async () => {
    await page.clock.runFor(16);
    return (await score.allTextContents()).join("").trim();
  }).toMatch(/^\d+$/);
  await expect(provenance).not.toContainText("天气服务暂时不可用");
  await expect(page.locator(".star-window-table .cell-score").first()).toHaveText(/^\d+$/);
  expect(attempts).toBe(2);
});

test("mobile waits until the candidate panel opens before loading candidate forecasts", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "mobile data sheet owns the candidate comparison");
  await page.setViewportSize({ width: 390, height: 844 });
  const candidateBatches: Array<{ model: string; count: number }> = [];
  let releaseCandidates!: () => void;
  const responseGate = new Promise<void>((resolve) => { releaseCandidates = resolve; });

  await page.route("**/api/forecast?**", async (route) => {
    const url = new URL(route.request().url());
    const latitudes = (url.searchParams.get("latitude") ?? "").split(",").filter(Boolean);
    const longitudes = (url.searchParams.get("longitude") ?? "").split(",").filter(Boolean);
    const model = url.searchParams.get("model") ?? "best_match";
    if (model === "best_match" && latitudes.length > 1) {
      candidateBatches.push({ model, count: latitudes.length });
      await responseGate;
    }
    const locations = buildNormalizedForecasts(fixture, latitudes, longitudes, 14, model);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ locations, metadata: locations[0]?.metadata }),
    });
  });

  const selectedForecast = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/forecast"
      && Math.abs(Number(url.searchParams.get("latitude")) - 30.1755988) < 0.000001
      && Number(url.searchParams.get("longitude")) === 118.899697
      && url.searchParams.get("model") === "gfs"
      && response.status() === 200;
  });

  await page.goto(candidatePointUrl);
  await selectedForecast;
  const sheet = page.getByTestId("mobile-data-sheet");
  await expect(sheet).toHaveAttribute("data-level", "peek");
  await expect(sheet).toHaveAttribute("aria-label", "太子尖数据面板");
  await expect(page.getByTestId("home-context-strip")).toHaveAttribute("data-model", "GFS");
  await expect(page.getByTestId("home-context-strip")).toHaveAttribute("data-updated-at", /.+/);
  await expect(page.locator(".map-canvas.leaflet-container")).toBeVisible();
  expect(candidateBatches).toEqual([]);

  const candidates = sheet.locator(".mobile-sheet-candidates");
  const card = candidates.getByRole("group", { name: "太子尖 候选预报", exact: true });
  try {
    await expandMobileDataSheet(page);
    await expect.poll(() => candidateBatches).toEqual([{ model: "best_match", count: 17 }]);
    await expect(candidates.locator(".candidate-card")).toHaveCount(17);
    await expect(card).toBeVisible();
    await expect(card.locator(".candidate-status-pill")).toHaveText("加载中");
    await expect(card).not.toContainText(/数据不足|请求失败/);
    await expect(card.locator(".candidate-metrics-row")).toContainText("窗口 —");
    await expect(card.locator(".candidate-score-number strong")).toHaveText("—");
  } finally {
    releaseCandidates();
  }
  await expect(candidates.getByTestId("candidate-provenance").first()).toContainText("最佳匹配");
  await expect.poll(async () => candidates.locator(".candidate-score-number strong").first().textContent()).toMatch(/^\d+$/);
});
