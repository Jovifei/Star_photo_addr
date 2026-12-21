import { expect, test, type Page } from "./offline-test.js";
import { CLOUD_SEA_SITES } from "../../src/lib/cloudseaSites";
import { CLOUD_SEA_SCORE_VERSION, conditionLevelFor } from "../../src/lib/cloudsea";
import { freshCloudSeaFixture } from "./cloudsea-fixture.js";

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const site = CLOUD_SEA_SITES.find((candidate) => candidate.id === "cs-taizijian")!;

function dateKey(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function windowFor(date: string, score: number | null) {
  return {
    score,
    peakScore: score,
    peakTime: score == null ? null : "06:00",
    conditionLevel: score == null ? null : conditionLevelFor(score),
    conditionLabel: score == null ? null : `${score}/100`,
    probabilityLevel: score == null ? null : conditionLevelFor(score),
    probabilityLabel: score == null ? null : `${score}/100`,
    cloudPosition: score == null ? "unknown" : "above",
    positionLabel: score == null ? "数据不足" : "山顶在云层上方",
    cloudBaseM: score == null ? null : 500,
    cloudTopM: score == null ? null : 1000,
    cloudTopUpperM: score == null ? null : 1250,
    altitudeDiffM: score == null ? null : 308,
    lowCloud: 80, midCloud: 8, highCloud: 5, humidity: 90, windSpeed: 2,
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: score == null ? 0 : 4, pressureHours: 4 },
    pressureTime: score == null ? null : `${date}T06:00`,
    pressureStatus: "available",
    pressureConfidence: "中",
    inversion: { status: "not-detected", lowerMsl: null, upperMsl: null, deltaTempC: null, strength: null },
    summary: score == null ? "评分已退出显示。" : `批次一致性夹具 ${score}`,
  };
}

function snapshotFor(date: string, score: number | null, sourceFetchedAt?: string) {
  const fresh = freshCloudSeaFixture(["cs-taizijian"]);
  if (sourceFetchedAt) {
    for (const sources of Object.values(fresh.provenance.sourcesBySite)) {
      for (const source of sources) source.sourceFetchedAt = sourceFetchedAt;
    }
  }
  return {
    date, model: "gfs", scoreVersion: CLOUD_SEA_SCORE_VERSION,
    ...fresh,
    source: "STAR-20261211-02 batch consistency fixture",
    stale: false,
    surface: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
    pressure: { status: "available", availableSites: 54, totalSites: 54, failedSites: 0 },
    sites: { "cs-taizijian": { morning: windowFor(date, score), evening: windowFor(date, score) } },
  };
}

async function mockTiles(page: Page) {
  await page.route(
    /https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/,
    (route) => route.fulfill({ status: 200, contentType: "image/png", body: onePixelPng }),
  );
}

async function mockBatch(page: Page, state: { batch: string; scores: Record<string, number> }) {
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? dateKey();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "X-Star-Weather-Batch": state.batch },
      body: JSON.stringify(snapshotFor(date, state.scores[state.batch] ?? 0)),
    });
  });
  await mockTiles(page);
}

test("two isolated clients read one batch across a switch, and the old tab never mixes", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "batch consistency runs once on desktop");
  const state = { batch: "batch-a", scores: { "batch-a": 71, "batch-b": 84 } };
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  try {
    const pageA = await contextA.newPage();
    await mockBatch(pageA, state);
    await pageA.goto("/cloudsea");
    const cardA = pageA.locator(".cloudsea-card").filter({ hasText: site.name });
    await expect(cardA).toContainText("71/100");
    await cardA.click();
    await expect(pageA.locator(".cloudsea-site-detail")).toContainText("71/100");

    // The operator activates the next batch; a second isolated client loads it.
    state.batch = "batch-b";
    const pageB = await contextB.newPage();
    await mockBatch(pageB, state);
    await pageB.goto("/cloudsea");
    const cardB = pageB.locator(".cloudsea-card").filter({ hasText: site.name });
    await expect(cardB).toContainText("84/100");
    await cardB.click();
    await expect(pageB.locator(".cloudsea-site-detail")).toContainText("84/100");

    // The old tab is still internally consistent; a reload moves it wholly to
    // the new batch instead of mixing summary, map and detail.
    await pageA.reload();
    await expect(pageA.locator(".cloudsea-card").filter({ hasText: site.name })).toContainText("84/100");
    await pageA.locator(".cloudsea-card").filter({ hasText: site.name }).click();
    await expect(pageA.locator(".cloudsea-site-detail")).toContainText("84/100");
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("a mid-switch page rejects the mismatched date instead of mixing two batches", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "mixed-batch guard runs once on desktop");
  const base = dateKey();
  const shift = (date: string, days: number) => {
    const value = new Date(`${date}T12:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  };
  const dates = [base, shift(base, 1), shift(base, 2)];
  let calls = 0;
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? base;
    calls += 1;
    // First date arrives from the new batch, later dates are still old.
    const batch = date === dates[0] ? "batch-new" : "batch-old";
    const score = date === dates[0] ? 84 : 71;
    await route.fulfill({
      status: 200, contentType: "application/json",
      headers: { "X-Star-Weather-Batch": batch },
      body: JSON.stringify(snapshotFor(date, score)),
    });
  });
  await mockTiles(page);
  await page.goto("/cloudsea");
  await page.locator('[aria-label="预报日期选择"] button').nth(3).click();
  await expect(page.locator(".cloudsea-card").filter({ hasText: site.name })).toContainText("84/100");
  await expect(page.locator(".cloudsea-card").filter({ hasText: site.name })).not.toContainText("71/100");
  await expect(page.locator(".cloudsea-evidence-status")).toContainText("批次切换中");
  expect(calls).toBeGreaterThanOrEqual(3);
});

test("scores older than six hours leave the display and the ranking", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "six-hour retirement runs once on desktop");
  const date = dateKey();
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const requested = new URL(route.request().url()).searchParams.get("date") ?? date;
    const sourceFetchedAt = new Date(Date.now() - 7 * 60 * 60_000).toISOString();
    await route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify(snapshotFor(requested, 88, sourceFetchedAt)),
    });
  });
  await mockTiles(page);
  await page.goto("/cloudsea");
  // The ranking is empty because every score has retired; the retired score
  // must not reappear anywhere in the DOM.
  await expect(page.locator(".cloudsea-empty-no-score")).toContainText("暂无可发布的云海条件指数");
  await expect(page.locator("body")).not.toContainText("88/100");
  await expect(page.locator(".cloudsea-card")).toHaveCount(0);
});

test("without a qualified batch the place and manual retry entry remain", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "no-batch fallback runs once on desktop");
  await page.route("**/api/cloudsea/snapshot**", (route) => route.fulfill({
    status: 429, headers: { "Retry-After": "60" }, json: { error: "cache-only-miss" },
  }));
  await mockTiles(page);
  await page.goto("/cloudsea");
  await expect(page.getByRole("button", { name: "重新获取数据" })).toBeVisible();
  await expect(page.locator(".cloudsea-site-list")).toContainText("真实云海气象数据暂不可用，请点击重试");
  // STAR-20261217-01：空地图不再沉默，明确告知所选日期没有评分。
  await expect(page.locator(".cloudsea-map-empty")).toContainText("所选日期暂无云海评分");
  // Catalogue places stay reachable even though every score is missing.
  const card = page.locator(".cloudsea-card").filter({ hasText: site.name });
  await expect(card).toBeVisible();
  await expect(card).toContainText("数据缺失");
  await card.click();
  await expect(page.locator(".cloudsea-site-detail")).toContainText(site.name);
  await expect(page.locator(".cloudsea-site-detail")).toContainText("条件指数未知");
});
