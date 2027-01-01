
import { expect, test } from "./offline-test.js";
import { expandMobileDataSheet } from "./mobile-data-sheet.js";
import { freshCloudSeaFixture } from "./cloudsea-fixture.js";
import { CLOUD_SEA_EMPTY_WINDOW, CLOUD_SEA_SCORE_VERSION } from "../../src/lib/cloudsea";
import { CLOUD_SEA_SITES } from "../../src/lib/cloudseaSites";
import { PRESSURE_PROVIDER_QUALITY_SCHEMA, PRESSURE_PROVIDER_VALIDATOR_VERSION } from "../../src/lib/pressureProviderIntegrity";

const ids = ["cs-taizijian", "cs-qianniugang"];
const first = CLOUD_SEA_SITES.find((site) => site.id === ids[0])!;
const second = CLOUD_SEA_SITES.find((site) => site.id === ids[1])!;
const total = CLOUD_SEA_SITES.length;

function calendar(now: Date) {
  const today = now.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
  const noon = Date.parse(today + "T12:00:00Z");
  const [tomorrow, after] = [1, 2].map((offset) => new Date(noon + offset * 86_400_000).toISOString().slice(0, 10));
  return { today, tomorrow, after };
}

function snapshot(date: string, now: Date, { old = false, surfaceOnly = false, allTied = false, scoreCount = 0 } = {}) {
  const siteIds = scoreCount ? CLOUD_SEA_SITES.slice(0, scoreCount).map((site) => site.id)
    : allTied ? [...ids, "cs-longwangshan"] : ids;
  const at = now.getTime() - (old ? 31 * 60_000 : 0);
  const { generatedAt, provenance } = freshCloudSeaFixture(siteIds, at);
  if (surfaceOnly) for (const id of ids) provenance.sourcesBySite[id] = provenance.sourcesBySite[id].filter((source) => source.dataset === "surface");
  const window = (score: number) => ({
    ...CLOUD_SEA_EMPTY_WINDOW,
    score: surfaceOnly ? null : score,
    conditionLabel: surfaceOnly ? null : score + "/100",
    peakTime: surfaceOnly ? null : "06:00",
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: surfaceOnly ? 0 : 4, pressureHours: surfaceOnly ? 0 : 4 },
    pressureStatus: surfaceOnly ? "unavailable" : "available",
    lowCloud: 55, midCloud: 10, highCloud: 20, humidity: 75, windSpeed: 3,
  });
  const available = surfaceOnly ? 0 : siteIds.length;
  return {
    date, model: "gfs", scoreVersion: CLOUD_SEA_SCORE_VERSION,
    pressureQualitySchema: PRESSURE_PROVIDER_QUALITY_SCHEMA,
    pressureQualityValidatorVersion: PRESSURE_PROVIDER_VALIDATOR_VERSION,
    generatedAt, provenance, stale: old, source: "合成回归夹具",
    surface: { status: "available", availableSites: total, totalSites: total, failedSites: 0 },
    pressure: { status: "partial", availableSites: available, totalSites: total, failedSites: total - available,
      receivedSites: total, partialSites: total - available, receiptCountsVerified: true },
    sites: Object.fromEntries(siteIds.map((id, index) => [id, { morning: window(allTied ? 25 : 80 - index), evening: window(allTied ? 25 : 70 - index) }])),
  };
}

test("云海首屏先读当前日，然后按顺序逐日呈现冷读结果", async ({ page }, info) => {
  const now = new Date();
  const { today, tomorrow, after } = calendar(now);
  await page.clock.setFixedTime(now);
  const requests: Array<{ date: string; cacheOnly: boolean; force: boolean }> = [];
  let releaseAfter!: () => void;
  const afterGate = new Promise<void>((resolve) => { releaseAfter = resolve; });
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const date = params.get("date")!;
    const cacheOnly = params.get("cache_only") === "1";
    requests.push({ date, cacheOnly, force: params.get("refresh") === "1" });
    if (cacheOnly) return route.fulfill({ status: 429, headers: { "Retry-After": "60" }, json: { error: "cache-only-miss" } });
    if (date === after) await afterGate;
    return route.fulfill({ json: snapshot(date, now) });
  });
  await page.goto("/cloudsea?phase=morning");
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  try {
    await expect(outlook.getByRole("button", { name: "明日 " + first.name + "证据" })).toBeVisible();
    await expect(outlook.getByRole("button", { name: "明日 " + second.name + "证据" })).toBeVisible();
    await expect(outlook.getByRole("button", { name: "后日排行" })).toContainText("读取中");
  } finally { releaseAfter(); }
  await expect(outlook.getByRole("button", { name: "后日 " + first.name + "证据" })).toBeVisible();
  await expect(outlook).toContainText("有效评分 2/" + total);
  await expect(outlook).toContainText("压力层完整 2/" + total);
  await expect(outlook).toContainText("Open-Meteo · 最早采集");
  expect(requests.filter((request) => !request.cacheOnly).map((request) => request.date))
    .toEqual([today, tomorrow, after]);
  expect(requests.filter((request) => request.cacheOnly).map((request) => request.date).sort())
    .toEqual([tomorrow, after]);
  expect(requests.every((request) => !request.force)).toBe(true);
  if (info.project.name === "mobile") {
    const overview = await outlook.boundingBox();
    const map = await page.locator(".cloudsea-map-pane").boundingBox();
    // STAR-20261213-01：首屏优先展示地图与推荐，明后日总览移到主工作区之后。
    expect(map!.y).toBeLessThan(overview!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await outlook.getByRole("button", { name: "明日 " + first.name + "证据" }).click();
  await expect(page.getByRole("group", { name: "预报日期选择" }).getByRole("button", { name: /明日/ }))
    .toHaveAttribute("aria-pressed", "true");
  const evidence = info.project.name === "mobile"
    ? page.locator(".mobile-data-sheet").getByTestId("cloudsea-window-evidence")
    : page.locator(".cloudsea-site-detail");
  await expect(evidence).toBeVisible();
});

test("云海用同一目录山峰对照两日窗口，保留零分与明确的时间和峰值", async ({ page }) => {
  const now = new Date();
  const { today, tomorrow, after } = calendar(now);
  await page.clock.setFixedTime(now);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const third = CLOUD_SEA_SITES[2];
  const fourth = CLOUD_SEA_SITES[3];
  const requests: string[] = [];
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const date = params.get("date")!;
    requests.push(date);
    if (params.get("cache_only") === "1") {
      return route.fulfill({ status: 429, json: { error: "cache-only-miss" } });
    }
    const data = snapshot(date, now, { scoreCount: 4 });
    if (date === tomorrow) {
      Object.assign(data.sites[first.id].morning, { score: 82, peakScore: 97, peakTime: "07:00" });
      Object.assign(data.sites[second.id].morning, { score: 0, peakScore: 0, peakTime: "08:00" });
      Object.assign(data.sites[third.id].morning, { score: 96, peakScore: 99 });
      Object.assign(data.sites[fourth.id].morning, { score: null, peakScore: null });
      Object.assign(data.sites[second.id].evening, { score: null, peakScore: null, peakTime: null });
    } else if (date === after) {
      Object.assign(data.sites[first.id].morning, { score: 60, peakScore: 86, peakTime: "05:00" });
      Object.assign(data.sites[second.id].morning, { score: 80, peakScore: 90, peakTime: "08:00" });
      Object.assign(data.sites[third.id].morning, { score: null, peakScore: null });
      Object.assign(data.sites[fourth.id].morning, { score: 98, peakScore: 99 });
    }
    return route.fulfill({ json: data });
  });
  await page.goto("/cloudsea?phase=morning");
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  const table = outlook.getByRole("table", { name: "同一山峰两日对比" });
  await expect(outlook.getByRole("button", { name: "明日 " + third.name + "证据" })).toBeVisible();
  await expect(outlook.getByRole("button", { name: "后日 " + fourth.name + "证据" })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: first.name })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: second.name })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: third.name })).toHaveCount(0);
  await expect(outlook.getByText("有效共同山峰 2 座")).toBeVisible();
  const firstDayCells = table.getByRole("row", { name: new RegExp(first.name) }).getByRole("cell");
  await expect(firstDayCells.nth(0)).toContainText(/窗口均分 82\/100.*峰值 97\/100.*最佳时刻 07:00/);
  await expect(firstDayCells.nth(1)).toContainText(/窗口均分 60\/100.*峰值 86\/100.*最佳时刻 05:00/);
  const zero = table.getByRole("row", { name: new RegExp(second.name) }).getByRole("cell").nth(0);
  await expect(zero).toContainText(/窗口均分 0\/100.*峰值 0\/100/);
  const firstDailyLink = outlook.getByRole("button", { name: "明日 " + first.name + "证据" });
  await expect(firstDailyLink).toContainText("窗口均分 82/100");
  const reducedSeconds = await firstDailyLink.evaluate((element) =>
    Math.max(...getComputedStyle(element).transitionDuration.split(",").map(Number.parseFloat)));
  expect(reducedSeconds).toBeLessThanOrEqual(0.00001);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(firstDailyLink).toHaveCSS("transition-duration", "0.15s, 0.15s");

  const establishedRequests = [...requests].sort();
  await outlook.getByRole("combobox", { name: "第 2 座对照山峰" }).selectOption(second.id);
  await page.getByRole("button", { name: "傍晚云海" }).click();
  await expect(zero).toContainText("该时段无有效评分");
  await expect(zero).not.toContainText("/100");
  await expect(table.getByRole("rowheader", { name: second.name })).toBeVisible();
  await expect(outlook.getByText("有效共同山峰 3 座")).toBeVisible();
  expect([...requests].sort()).toEqual(establishedRequests);
  expect(new Set(requests)).toEqual(new Set([today, tomorrow, after]));

  await firstDayCells.nth(1).getByRole("button").click();
  await expect(page.getByRole("group", { name: "预报日期选择" }).getByRole("button", { name: /后日/ }))
    .toHaveAttribute("aria-pressed", "true");
});


test("云海已选对照山峰保留原位，过期日期留空且不触发新请求", async ({ page }) => {
  const now = new Date();
  const { after } = calendar(now);
  const almostOld = new Date(now.getTime() - 26 * 60_000);
  await page.clock.install({ time: now });
  const requests: string[] = [];
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const date = params.get("date")!;
    requests.push(date);
    if (params.get("cache_only") === "1") {
      return route.fulfill({ status: 429, json: { error: "cache-only-miss" } });
    }
    return route.fulfill({ json: snapshot(date, date === after ? almostOld : now) });
  });
  await page.goto("/cloudsea?phase=morning");
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  const table = outlook.getByRole("table", { name: "同一山峰两日对比" });
  await expect(outlook.getByText("有效共同山峰 2 座")).toBeVisible();
  await outlook.getByRole("combobox", { name: "第 1 座对照山峰" }).selectOption(first.id);
  const afterCell = table.getByRole("row", { name: new RegExp(first.name) }).getByRole("cell").nth(1);
  await expect(afterCell).toContainText("窗口均分 80/100");
  const establishedRequests = [...requests].sort();

  await page.clock.fastForward(5 * 60_000);
  await expect(outlook.getByRole("button", { name: "后日排行" })).toContainText("旧数据");
  await expect(outlook.getByText("有效共同山峰待核")).toBeVisible();
  await expect(table.getByRole("rowheader", { name: first.name })).toBeVisible();
  await expect(afterCell).toContainText("旧数据，仅供参考");
  await expect(afterCell).not.toContainText("/100");
  await expect(table.getByRole("row", { name: new RegExp(first.name) }).getByRole("cell").nth(0)).toContainText("窗口均分 80/100");
  expect([...requests].sort()).toEqual(establishedRequests);
});


test("云海旧证据、缺压层及真实供应商冷却分别呈现", async ({ page }) => {
  const now = new Date();
  const { tomorrow, after } = calendar(now);
  await page.clock.install({ time: now });
  let afterReads = 0;
  const requests: URL[] = [];
  await page.route("**/api/cloudsea/snapshot**", (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const date = url.searchParams.get("date")!;
    const cacheOnly = url.searchParams.has("cache_only");
    if (date === tomorrow && cacheOnly) return route.fulfill({ json: snapshot(date, now, { old: true }) });
    if (date === tomorrow) return route.fulfill({ status: 503, json: { error: "source unavailable" } });
    if (date === after && cacheOnly) return route.fulfill({ json: { ...snapshot(date, now), model: "icon" } });
    if (date === after && ++afterReads === 1) return route.fulfill({ status: 429,
      headers: { "Retry-After": "2" }, json: { error: "provider-cooldown" } });
    return route.fulfill({ json: snapshot(date, now, { surfaceOnly: date === after }) });
  });
  await page.goto("/cloudsea");
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  await expect(outlook.getByRole("button", { name: "明日排行" })).toContainText("旧数据");
  await expect(outlook).toContainText("仅供参考");
  await expect(outlook.getByRole("button", { name: "供应商冷却中" })).toBeDisabled();
  expect(afterReads).toBe(1);
  expect(requests.filter((url) => url.searchParams.get("date") === tomorrow && !url.searchParams.has("cache_only")))
    .toHaveLength(1);
  await page.clock.fastForward(2_100);
  await expect.poll(() => afterReads).toBe(2);
  await expect(outlook.getByRole("button", { name: "后日排行" })).toContainText("部分覆盖");
  await expect(outlook.getByRole("button", { name: "后日 " + first.name + "证据" })).toContainText("仅天气证据");
  await expect(outlook).toContainText("压力层完整 0/" + total);
  await expect(outlook).toContainText("有效评分 0/" + total);
  expect(requests.some((url) => url.searchParams.get("refresh") === "1")).toBe(false);
});

test("继承的 BEST_MATCH 需显式切 GFS，保留点位和所选日期", async ({ page }) => {
  const now = new Date();
  const { tomorrow } = calendar(now);
  await page.clock.setFixedTime(now);
  const reads: string[] = [];
  await page.route("**/api/cloudsea/snapshot**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const model = params.get("model");
    const date = params.get("date")!;
    if (!params.has("cache_only")) reads.push(model + "|" + date);
    return route.fulfill({ json: { ...snapshot(date, now, { surfaceOnly: model !== "gfs", allTied: model === "gfs" }), model } });
  });
  const state = new URLSearchParams({
    contextVersion: "2", model: "best_match", phase: "evening", night: tomorrow,
    sourceScope: "cloudsea", sourceId: first.id, name: first.name,
    lat: String(first.latitude), lng: String(first.longitude),
  });
  await page.goto("/cloudsea?" + state.toString());
  await expect(page.getByText("当前 BEST_MATCH 模型不提供评分所需的单一原生格压力层证据。")).toBeVisible();
  await expect.poll(() => reads).toContain("best_match|" + tomorrow);
  const selected = new URL(page.url()).searchParams;
  await page.getByRole("button", { name: "用 GFS 比较山峰" }).click();
  await expect.poll(() => reads).toContain("gfs|" + tomorrow);
  const next = new URL(page.url()).searchParams;
  expect(next.get("model")).toBe("gfs");
  for (const key of ["night", "phase", "sourceId", "lat", "lng"]) {
    expect(next.get(key)).toBe(selected.get(key));
  }
  await expect(page.getByRole("button", { name: "用 GFS 比较山峰" })).toHaveCount(0);
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  await expect(outlook).toContainText("3 座山峰并列最高");
  await expect(outlook).toContainText("25/100");
});

test("云海供应商退避时仍读明后日部分缓存，冷却后只补读旧日期", async ({ page }) => {
  const now = new Date(calendar(new Date()).today + "T12:00:00+08:00");
  const { today, tomorrow, after } = calendar(now);
  await page.clock.install({ time: now });
  const requests: Array<{ date: string; cacheOnly: boolean; allowPartial: boolean; force: boolean }> = [];
  let releaseToday!: () => void;
  const todayGate = new Promise<void>((resolve) => { releaseToday = resolve; });
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const date = params.get("date")!;
    const cacheOnly = params.get("cache_only") === "1";
    const allowPartial = params.get("allow_partial") === "1";
    requests.push({ date, cacheOnly, allowPartial, force: params.get("refresh") === "1" });
    if (date === today) {
      await todayGate;
      return route.fulfill({ status: 429, headers: { "Retry-After": "60", "X-Weather-Limit": "temporary" },
        json: { error: "provider-cooldown" } });
    }
    if (cacheOnly) {
      if (!allowPartial) return route.fulfill({ status: 429, json: { error: "cache-only-miss" } });
      return route.fulfill({ headers: { "X-Cloudsea-Cache": "cache-only-partial-disk" },
        json: snapshot(date, now, { old: date === after }) });
    }
    return route.fulfill({ json: snapshot(date, now) });
  });
  await page.goto("/cloudsea");
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  try {
    await expect(outlook.getByRole("button", { name: "明日排行" })).toContainText("部分覆盖");
    await expect(outlook.getByRole("button", { name: "后日排行" })).toContainText("旧数据");
    await expect(outlook.getByRole("button", { name: "明日 " + first.name + "证据" })).toBeVisible();
    await expect(outlook.getByRole("button", { name: "后日 " + first.name + "证据" })).toBeVisible();
    await expect(outlook).toContainText("压力层完整 2/" + total);
    await expect(outlook).toContainText("仅供参考");
    expect(requests.filter((request) => request.cacheOnly).sort((a, b) => a.date.localeCompare(b.date))).toEqual([
      { date: tomorrow, cacheOnly: true, allowPartial: true, force: false },
      { date: after, cacheOnly: true, allowPartial: true, force: false },
    ]);
    expect(requests.filter((request) => !request.cacheOnly)).toEqual([
      { date: today, cacheOnly: false, allowPartial: false, force: false },
    ]);
  } finally { releaseToday(); }
  await expect(page.getByRole("button", { name: "冷却中", exact: true })).toBeDisabled();
  expect(requests.filter((request) => !request.cacheOnly).map((request) => request.date)).toEqual([today]);

  await page.clock.fastForward(60_100);
  await expect(outlook.getByRole("button", { name: "后日排行" })).toContainText("部分覆盖");
  expect(requests.filter((request) => !request.cacheOnly)).toEqual([
    { date: today, cacheOnly: false, allowPartial: false, force: false },
    { date: after, cacheOnly: false, allowPartial: false, force: false },
  ]);
});

test("云海覆盖退步保留 36 个原评分，新批覆盖单列，选点可核对原来源", async ({ page }) => {
  const now = new Date();
  const { after } = calendar(now);
  await page.clock.setFixedTime(now);
  const previous = snapshot(after, now, { old: true, scoreCount: 36 });
  const originalSource = new Date(now.getTime() - 34 * 60_000).toISOString();
  previous.provenance.sourcesBySite[first.id][0].sourceFetchedAt = originalSource;
  const retained = {
    ...previous,
    refreshError: "覆盖退步已保留原批次",
    coverageFallback: {
      attemptedAt: now.toISOString(),
      surfaceAvailableSites: total,
      pressureReceivedSites: 10,
      pressureCompleteSites: 8,
      scoredSites: { morning: 10, evening: 26 },
    },
  };
  let afterReads = 0;
  await page.route("**/api/cloudsea/snapshot**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const date = params.get("date")!;
    if (date !== after) return route.fulfill({ json: snapshot(date, now) });
    if (params.has("cache_only")) return route.fulfill({ json: previous });
    afterReads += 1;
    return route.fulfill({ headers: { "X-Cloudsea-Cache": "coverage-regression" }, json: retained });
  });

  await page.goto("/cloudsea");
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  const afterCard = outlook.locator(".cloudsea-outlook-day").filter({
    has: page.getByRole("button", { name: "后日排行" }),
  });
  await expect(afterCard).toContainText("留存评分 36/" + total);
  await expect(afterCard).toContainText("本次地面 " + total + "/" + total + " · 压力层收到 10/" + total + "，沿用上批");
  await expect(afterCard).toContainText(`新批可评分：晨间 10/${total} · 傍晚 26/${total}`);
  await expect(afterCard).toContainText("旧数据");
  await expect(afterCard).toContainText("仅供参考");
  await expect(afterCard).toContainText("最早采集");
  expect(afterReads).toBe(1);

  await afterCard.getByRole("button", { name: "后日排行" }).click();
  await expect(page.getByTestId("cloudsea-evidence-status")).toContainText("覆盖退步已保留原批次");
  expect(afterReads).toBe(2);

  const top = afterCard.getByRole("button", { name: "后日 " + first.name + "证据" });
  await expect(top).toContainText("80/100");
  await top.click();
  const disclosure = page.getByTestId("snapshot-source-times");
  await disclosure.locator("summary").click();
  await expect(disclosure).toContainText("原始采集 " + originalSource);
});

test("短横屏可查看云海对比、地图与山峰详情", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const now = new Date();
  await page.clock.setFixedTime(now);
  await page.route("**/api/cloudsea/snapshot**", (route) => {
    const date = new URL(route.request().url()).searchParams.get("date")!;
    return route.fulfill({ json: snapshot(date, now) });
  });

  await page.goto("/cloudsea?model=gfs&phase=morning");
  const navigation = page.getByRole("navigation", { name: "页面导航" });
  await expect(navigation.getByRole("link")).toHaveCount(4);
  await expect(navigation).toBeInViewport();
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  const mountain = outlook.getByRole("button", { name: "明日 " + first.name + "证据" });
  await expect(mountain).toBeVisible();

  const map = page.locator(".cloudsea-map-pane");
  const sheet = page.getByTestId("mobile-data-sheet");
  await map.scrollIntoViewIfNeeded();
  const mapBounds = await map.boundingBox();
  const sheetBounds = await sheet.boundingBox();
  expect(mapBounds?.height).toBeGreaterThanOrEqual(180);
  expect(sheetBounds?.height).toBeGreaterThanOrEqual(180);
  await expect(map).toBeInViewport();
  await expect(sheet).toBeInViewport();

  await mountain.click();
  await expect(sheet.getByTestId("cloudsea-window-evidence")).toBeVisible();
  await expect(navigation).toBeInViewport();
});

test("云海覆盖回退遇上供应商限流时冷却后自动恢复一次", async ({ page }) => {
  const now = new Date(calendar(new Date()).today + "T12:00:00+08:00");
  const { after } = calendar(now);
  await page.clock.install({ time: now });
  const old = snapshot(after, now, { old: true, scoreCount: 36 });
  const retained = {
    ...old,
    coverageFallback: {
      attemptedAt: now.toISOString(), surfaceAvailableSites: 18,
      pressureReceivedSites: 36, pressureCompleteSites: 18,
    },
  };
  const recoveredAt = new Date(now.getTime() + 61_000);
  const recovered = snapshot(after, recoveredAt);
  let ordinaryReads = 0;
  await page.route("**/api/cloudsea/snapshot**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const date = params.get("date")!;
    if (date !== after) return route.fulfill({ json: snapshot(date, now) });
    if (params.has("cache_only")) return route.fulfill({ json: old });
    ordinaryReads += 1;
    if (ordinaryReads === 1) return route.fulfill({
      headers: { "Retry-After": "60", "X-Weather-Limit": "temporary", "X-Cloudsea-Cache": "coverage-regression" },
      json: retained,
    });
    return route.fulfill({ json: recovered });
  });

  await page.goto("/cloudsea?model=gfs&phase=morning");
  const outlook = page.getByRole("region", { name: "明后日云海山峰" });
  const afterCard = outlook.locator(".cloudsea-outlook-day").filter({
    has: page.getByRole("button", { name: "后日排行" }),
  });
  await expect(afterCard).toContainText("留存评分 36/" + total);
  await expect(afterCard).toContainText("沿用上批");
  await expect(page.getByRole("button", { name: "冷却中", exact: true })).toBeDisabled();
  expect(ordinaryReads).toBe(1);
  await page.clock.fastForward(59_000);
  expect(ordinaryReads).toBe(1);
  await page.clock.fastForward(2_100);
  await expect(afterCard).toContainText("有效评分 2/" + total);
  await expect(afterCard).not.toContainText("沿用上批");
  const sourceTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(recovered.provenance.sourcesBySite[first.id][0].sourceFetchedAt));
  await expect(afterCard).toContainText(sourceTime);
  expect(ordinaryReads).toBe(2);
  await page.clock.fastForward(120_000);
  expect(ordinaryReads).toBe(2);
});

for (const status of [429, 503]) {
  test(`云海上游持续 ${status} 冷却时只自动重试一次`, async ({ page }) => {
    const now = new Date(calendar(new Date()).today + "T12:00:00+08:00");
    const { after } = calendar(now);
    await page.clock.install({ time: now });
    let ordinaryReads = 0;
    await page.route("**/api/cloudsea/snapshot**", (route) => {
      const params = new URL(route.request().url()).searchParams;
      const date = params.get("date")!;
      if (date !== after) return route.fulfill({ json: snapshot(date, now) });
      if (params.has("cache_only")) return route.fulfill({ json: snapshot(date, now, { old: true }) });
      ordinaryReads += 1;
      return route.fulfill({ status, headers: { "Retry-After": "60", "X-Weather-Limit": "temporary" },
        json: { error: "供应商暂不可用" } });
    });

    await page.goto("/cloudsea?model=gfs&phase=morning");
    const outlook = page.getByRole("region", { name: "明后日云海山峰" });
    await expect(outlook.getByRole("button", { name: "后日排行" })).toContainText("旧数据");
    await expect.poll(() => ordinaryReads).toBe(1);
    await expect(page.getByRole("button", { name: "冷却中", exact: true })).toBeDisabled();
    await page.clock.fastForward(60_100);
    await expect.poll(() => ordinaryReads).toBe(2);
    await expect(page.getByRole("button", { name: "冷却中", exact: true })).toBeDisabled();
    await page.clock.fastForward(120_000);
    expect(ordinaryReads).toBe(2);
  });
}

test("两日图览保持山峰、区分零分与空缺，并按所选日返回地图", async ({ page }) => {
  const now = new Date();
  const { tomorrow, after } = calendar(now);
  await page.clock.setFixedTime(now);
  await page.route("**/api/cloudsea/snapshot**", async route => {
    const date = new URL(route.request().url()).searchParams.get("date")!;
    const data = snapshot(date, now);
    if (date === tomorrow) data.sites[second.id].morning.score = 0;
    if (date === after) data.sites[second.id].evening.score = null;
    return route.fulfill({ json: data });
  });
  await page.goto("/cloudsea?phase=morning");
  await page.getByRole("button", {name: "两日图览"}).click();
  const dialog = page.getByRole("dialog", {name: "明后日多地点对比"});
  await expect(dialog.getByRole("link")).toHaveCount(4);
  await expect(dialog.locator(".fg-row").first()).toContainText(first.name);
  await dialog.locator(".fg-row").filter({hasText: second.name}).click();
  await expect(dialog.locator(".fg-facts strong")).toHaveText("0");
  await expect(dialog.locator(".fg-stats b")).toHaveText(["2","2"]);
  await dialog.getByRole("group",{name:"选择日期"}).getByRole("button",{name:/后天/}).click();
  await expect(dialog.locator(".fg-facts strong")).toHaveText("79");
  await dialog.getByRole("button",{name:"傍晚",exact:true}).click();
  await expect(dialog.locator("h2")).toHaveText(second.name);
  await expect(dialog.locator(".fg-facts strong")).toHaveText("—");
  await expect(dialog.locator(".fg-note")).toHaveText("该时段无有效评分");
  await expect(dialog.locator(".fg-stats b")).toHaveText(["1","1"]);
  await dialog.getByRole("button",{name:"在地图查看" + second.name}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("group",{name:"预报日期选择"}).getByRole("button",{name:/后日/})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{name:"两日图览"}).click();
  await expect(dialog.locator("h2")).toHaveText(second.name);
});

test("云海调整门槛后两日交集按有效分重算", async ({ page }, info) => {
  const now = new Date();
  const { tomorrow } = calendar(now);
  await page.clock.setFixedTime(now);
  await page.route("**/api/cloudsea/snapshot**", async route => {
    const date = new URL(route.request().url()).searchParams.get("date")!;
    const data = snapshot(date, now);
    if (date === tomorrow) data.sites[second.id].morning.score = 0;
    return route.fulfill({ json: data });
  });
  await page.goto("/cloudsea?phase=morning");
  const open = page.getByRole("button",{name:"两日图览"});
  await open.click();
  const dialog = page.getByRole("dialog",{name:"明后日多地点对比"});
  await expect(dialog.locator(".fg-stats b")).toHaveText(["2","2"]);
  await page.keyboard.press("Escape");
  if (info.project.name === "mobile") await expandMobileDataSheet(page);
  await page.getByTestId("cloudsea-score-threshold").locator("input:visible").fill("5");
  await open.click();
  await expect(dialog.locator(".fg-stats b")).toHaveText(["1","1"]);
  await dialog.getByRole("group",{name:"选择日期"}).getByRole("button",{name:/后天/}).click();
  await expect(dialog.locator(".fg-stats b")).toHaveText(["2","1"]);
});
