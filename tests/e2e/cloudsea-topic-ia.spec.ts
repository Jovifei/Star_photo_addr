import { expect, test, type Page } from "./offline-test.js";
import { replyToColdTopicCache } from "./cold-topic-cache.js";
import { expandMobileDataSheet } from "./mobile-data-sheet.js";
import { CLOUD_SEA_SITES } from "../../src/lib/cloudseaSites";
import { CLOUD_SEA_SCORE_VERSION, conditionLevelFor } from "../../src/lib/cloudsea";
import { freshCloudSeaFixture } from "./cloudsea-fixture.js";

const taizijian = CLOUD_SEA_SITES.find(site => site.id === "cs-taizijian")!;
const selectedTaizijianHref = `/cloudsea?${new URLSearchParams({
  sourceScope: "cloudsea", sourceId: taizijian.id, canonicalId: `cloudsea:${taizijian.id}`,
  lat: String(taizijian.latitude), lng: String(taizijian.longitude), name: taizijian.name,
})}`;

const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function shanghaiDateKey(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

type WindowOptions = {
  score?: number | null;
  cloudPosition?: "above" | "in" | "below" | "clear" | "unknown";
  pressureStatus?: "available" | "partial" | "unavailable";
  humidity?: number | null;
  windSpeed?: number | null;
  peakTime?: string | null;
  peakScore?: number | null;
  coverage?: { expectedHours: number; surfaceValidHours: number; scoreableHours: number; pressureHours: number };
};

function cloudWindow(date: string, options: WindowOptions = {}) {
  const score = options.score === undefined ? 88 : options.score;
  const cloudPosition = options.cloudPosition ?? "above";
  const pressureStatus = options.pressureStatus ?? "available";
  const positionLabel = {
    above: "山顶在云层上方",
    in: "山顶处于云层内",
    below: "山顶在云层下方",
    clear: "低云条件不足",
    unknown: "数据不足",
  }[cloudPosition];
  return {
    score,
    conditionLevel: score == null ? null : conditionLevelFor(score),
    conditionLabel: score == null ? null : `${score}/100`,
    probabilityLevel: score == null ? null : conditionLevelFor(score),
    probabilityLabel: score == null ? null : `${score}/100`,
    cloudPosition,
    positionLabel,
    cloudBaseM: cloudPosition === "unknown" || cloudPosition === "clear" ? null : 500,
    cloudTopM: cloudPosition === "unknown" || cloudPosition === "clear" ? null : 1000,
    cloudTopUpperM: cloudPosition === "unknown" || cloudPosition === "clear" ? null : 1250,
    altitudeDiffM: cloudPosition === "unknown" || cloudPosition === "clear" ? null : 308,
    lowCloud: cloudPosition === "unknown" ? 80 : 82,
    midCloud: 8,
    highCloud: 5,
    humidity: options.humidity ?? 90,
    windSpeed: options.windSpeed ?? 2,
    peakTime: options.peakTime ?? "06:00",
    ...(options.peakScore !== undefined ? { peakScore: options.peakScore } : {}),
    ...(options.coverage ? { coverage: options.coverage } : {}),
    pressureTime: pressureStatus === "unavailable" ? null : `${date}T06:00`,
    pressureStatus,
    pressureConfidence: pressureStatus === "available" ? "中" : null,
    inversion: {
      status: "not-detected",
      lowerMsl: null,
      upperMsl: null,
      deltaTempC: null,
      strength: null,
    },
    summary: cloudPosition === "unknown"
      ? "surface 低云条件存在，但压力层不足；不推断垂直层位。"
      : `E2E CloudSea evidence fixture ${date}`,
  };
}

function snapshot(
  date: string,
  options: WindowOptions & {
    pressure?: { status: "available" | "partial" | "unavailable"; availableSites: number };
    surface?: { status: "available" | "partial"; availableSites: number };
    stale?: boolean;
    refreshError?: string;
  } = {},
) {
  const pressure = options.pressure ?? { status: "available" as const, availableSites: 54 };
  const surface = options.surface ?? { status: "available" as const, availableSites: 54 };
  const window = cloudWindow(date, options);
  return {
    date,
    model: "gfs",
    scoreVersion: CLOUD_SEA_SCORE_VERSION,
    ...freshCloudSeaFixture(["cs-taizijian"]),
    source: "P5-B CloudSea topic IA fixture",
    stale: options.stale ?? false,
    ...(options.refreshError ? { refreshError: options.refreshError } : {}),
    surface: {
      status: surface.status,
      availableSites: surface.availableSites,
      totalSites: 54,
      failedSites: 54 - surface.availableSites,
    },
    pressure: {
      status: pressure.status,
      availableSites: pressure.availableSites,
      totalSites: 54,
      failedSites: 54 - pressure.availableSites,
    },
    sites: {
      "cs-taizijian": {
        morning: window,
        evening: window,
      },
    },
  };
}

function partialPressureSnapshot(date: string, received = 54, surfaceAvailable = 54) {
  const body = snapshot(date, { score: 22, cloudPosition: "in", peakScore: 22,
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: 4, pressureHours: 4 } });
  const complete = body.sites["cs-taizijian"].morning;
  const partial = { ...complete, pressureStatus: "partial" as const,
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: 3, pressureHours: 3 } };
  const sites = Object.fromEntries(CLOUD_SEA_SITES.map((site, index) => {
    const window = index < 32 ? complete : partial;
    return [site.id, { morning: window, evening: window }];
  }));
  return { ...body, pressureQualitySchema: "pressure-provider-issues-v1",
    pressureQualityValidatorVersion: "pressure-validator-v1",
    surface: { status: surfaceAvailable === 54 ? "available" : "partial", availableSites: surfaceAvailable, totalSites: 54, failedSites: 54 - surfaceAvailable },
    pressure: { status: "partial", receivedSites: received, receiptCountsVerified: true, availableSites: 32, partialSites: received - 32, totalSites: 54, failedSites: 22 }, sites };
}

async function mockMapTiles(page: Page) {
  await page.route(
    /https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/,
    (route) => route.fulfill({ status: 200, contentType: "image/png", body: onePixelPng }),
  );
}

async function mockSnapshot(page: Page, body: unknown, status = 200) {
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  await mockMapTiles(page);
}

async function selectTaizijian(page: Page) {
  await expect(page.locator(".cloudsea-card, .cloudsea-empty-no-score").first()).toBeAttached({ timeout: 15_000 });
  const search = page.getByRole("searchbox", { name: "搜索目录摄影点位" });
  await search.fill("临安太子尖");
  await page.getByRole("option", { name: "临安太子尖" }).click();
}

function cloudSeaExpiryFixture() {
  const date = shanghaiDateKey();
  // Keep the expiry interval within the same Shanghai date.
  const clockTime = new Date(`${date}T12:00:00+08:00`);
  const sourceTime = new Date(clockTime.getTime() - 60_000).toISOString();
  const body = snapshot(date);
  body.generatedAt = clockTime.toISOString();
  for (const source of body.provenance.sourcesBySite["cs-taizijian"]) source.sourceFetchedAt = sourceTime;
  return { clockTime, body, sourceTime };
}

test("CloudSea retained source expires on an idle page without a new request", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "使用受控时钟验证云海来源过期");
  const { clockTime, body } = cloudSeaExpiryFixture();
  let requests = 0;
  await page.clock.install({ time: clockTime });
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    requests += 1;
    await route.fulfill({ json: body });
  });
  await mockMapTiles(page);
  await page.goto(`${selectedTaizijianHref}&model=gfs`);
  const conclusion = page.locator(".mobile-data-sheet-copy strong");
  await expect(conclusion).toHaveText("条件指数 88/100 · 窗口平均");
  const initialRequests = requests;
  await page.clock.fastForward(29 * 60_000 + 1_000);
  await expect(conclusion).toHaveText("旧数据 · 仅供参考");
  expect(requests).toBe(initialRequests);
});

test("CloudSea peek distinguishes unknown source time from expired data", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "移动端来源未知提示");
  const body = snapshot(shanghaiDateKey());
  body.provenance.sourcesBySite["cs-taizijian"] = [];
  await mockSnapshot(page, body);
  await page.goto(`${selectedTaizijianHref}&model=gfs`);
  const sheet = page.getByTestId("mobile-data-sheet");
  await expect(sheet).toHaveAttribute("data-level", "peek");
  await expect(sheet.locator(".mobile-data-sheet-copy strong")).toHaveText("来源时间待核 · 仅供参考");
  await expect(sheet.getByRole("status")).toHaveText("展开查看待核来源时间");
  await expect(sheet).not.toContainText("旧数据");
});

test("CloudSea peek keeps the fresh selected score while another date is expired", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "移动端三日来源状态区分");
  const base = shanghaiDateKey();
  const tomorrow = shiftDate(base, 1);
  const afterTomorrow = shiftDate(base, 2);
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? base;
    const body = snapshot(date, { score: date === afterTomorrow ? 88 : date === tomorrow ? 60 : 40 });
    if (date === base) for (const source of body.provenance.sourcesBySite["cs-taizijian"]) {
      source.sourceFetchedAt = new Date(Date.now() - 31 * 60_000).toISOString();
    }
    await route.fulfill({ json: body });
  });
  await mockMapTiles(page);
  await page.goto("/cloudsea?model=gfs");
  await page.locator('[aria-label="预报日期选择"] button').nth(3).click();
  await page.getByRole("button", { name: "展开数据面板" }).click();
  const sheet = page.getByTestId("mobile-data-sheet");
  await sheet.locator(".mobile-sheet-ranking button").first().click();
  await expect(sheet.locator(".mobile-data-sheet-copy strong")).toHaveText("条件指数 88/100 · 窗口平均");
  await sheet.getByRole("button", { name: "收起数据面板" }).click();
  await expect(sheet).toHaveAttribute("data-level", "peek");
  await expect(sheet.getByRole("status")).toHaveText("其他日期含旧数据 · 展开查看");
});

test("CloudSea peek reports a failed refresh while retaining fresh selected evidence", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "移动端新鲜快照刷新失败提示");
  const body = snapshot(shanghaiDateKey());
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("refresh") === "1") {
      return route.fulfill({ status: 429, headers: { "Retry-After": "60" }, json: { error: "测试刷新失败" } });
    }
    return route.fulfill({ json: body });
  });
  await mockMapTiles(page);
  await page.goto(`${selectedTaizijianHref}&model=gfs`);
  const sheet = page.getByTestId("mobile-data-sheet");
  const conclusion = sheet.locator(".mobile-data-sheet-copy strong");
  await expect(conclusion).toHaveText("条件指数 88/100 · 窗口平均");
  await page.locator(".cloudsea-refresh").first().click();
  await expect(sheet.getByRole("status")).toHaveText("数据刷新失败 · 展开查看");
  await expect(conclusion).toHaveText("条件指数 88/100 · 窗口平均");
});

test("CloudSea desktop discloses expiry without requesting or rewriting source times", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "桌面来源过期提示");
  const { clockTime, body, sourceTime } = cloudSeaExpiryFixture();
  let requests = 0;
  await page.clock.install({ time: clockTime });
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    requests += 1;
    await route.fulfill({ json: body });
  });
  await mockMapTiles(page);
  await page.goto(`${selectedTaizijianHref}&model=gfs`);
  await expect(page.locator(".cloudsea-card-score").first()).toContainText("88/100");
  const source = page.getByTestId("snapshot-source-times");
  await source.locator("summary").click();
  await expect(source).toContainText(sourceTime);
  await expect(source).toContainText(body.generatedAt);
  const initialRequests = requests;
  await page.clock.fastForward(29 * 60_000 + 2_000);
  await expect(page.getByTestId("cloudsea-evidence-status")).toContainText("天气来源已过期");
  await expect(source).toContainText(sourceTime);
  await expect(source).toContainText(body.generatedAt);
  expect(requests).toBe(initialRequests);
});

for (const action of ["escape while loading", "focus late detail", "respect moved focus"] as const) {
  test(`CloudSea desktop delayed details: ${action}`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "桌面键盘与延迟详情");
    await mockSnapshot(page, snapshot(shanghaiDateKey()));
    await page.goto("/cloudsea?model=gfs");
    await expect(page.locator(".leaflet-container")).toBeVisible();
    const trigger = page.locator(".cloudsea-card").first();
    await expect(trigger).toBeVisible();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/_next/static/chunks/*.js", async (route) => {
      await gate;
      await route.continue();
    });
    try {
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText("正在加载点位详情…")).toBeVisible();
      await expect(page.locator(".topic-detail-backdrop")).toBeHidden();
      if (action === "escape while loading") {
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("topic-detail-layer")).toHaveCount(0);
        release();
        await expect(trigger).toBeFocused();
        return;
      }
      if (action === "respect moved focus") {
        await page.keyboard.press("Tab");
        const moved = await page.locator(":focus").elementHandle();
        expect(moved).not.toBeNull();
        expect(await moved!.evaluate((element) => element.closest(".topic-detail-layer") === null)).toBe(true);
        release();
        await expect(page.locator("[data-detail-close]")).toBeVisible();
        expect(await moved!.evaluate((element) => document.activeElement === element)).toBe(true);
        return;
      }
      release();
      const close = page.locator("[data-detail-close]");
      await expect(close).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("topic-detail-layer")).toHaveCount(0);
      await expect(trigger).toBeFocused();
    } finally { release(); }
  });
}

test("CloudSea exposes its map and content in one main landmark", async ({ page }) => {
  await mockSnapshot(page, snapshot(shanghaiDateKey()));
  await page.goto("/cloudsea");
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  await expect(main.locator(".leaflet-container")).toBeVisible();
});

for (const width of [320, 390]) {
  test(`CloudSea keeps the mobile preview in control at ${width}px`, async ({ page }, info) => {
    test.skip(!["mobile", "webkit-mobile"].includes(info.project.name), "compact panel regression");
    await page.setViewportSize({ width, height: 844 });
    const date = shanghaiDateKey();
    await mockSnapshot(page, snapshot(date, {
      score: 88,
      pressureStatus: "partial",
      pressure: { status: "partial", availableSites: 20 },
      refreshError: "压力层仅 20/54 地点可用",
    }));
    const sheet = page.getByTestId("mobile-data-sheet");
    const body = sheet.getByTestId("mobile-data-sheet-body");
    const expand = sheet.getByRole("button", { name: "展开数据面板" });

    await page.goto(selectedTaizijianHref);
    await expect(sheet.locator(".mobile-data-sheet-location")).toHaveText("临安太子尖");
    await expect(sheet).toHaveAttribute("data-level", "peek");
    await expect(body).toBeHidden();

    await page.goto("/cloudsea");
    await selectTaizijian(page);
    await expect(sheet.locator(".mobile-data-sheet-copy strong")).toHaveText("条件指数 88/100 · 窗口平均");
    await expect(sheet).toHaveAttribute("data-level", "peek");
    await expect(sheet.getByRole("status")).toHaveText("数据覆盖不完整 · 展开查看");
    expect((await sheet.boundingBox())!.height).toBeLessThan(120);
    expect((await expand.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole("navigation", { name: "页面导航" }).getByRole("link", { name: "云海", exact: true }))
      .toHaveAttribute("aria-current", "page");
    if (width === 390 && info.project.name === "mobile") {
      await info.attach("cloudsea-preview", { body: await page.screenshot(), contentType: "image/png" });
    }

    await expandMobileDataSheet(page);
    const coverageNotice = sheet.locator(".mobile-data-sheet-status");
    await expect(coverageNotice).toContainText("压力层 0/54 地点完整");
    await expect(coverageNotice).not.toContainText("20/54");
    await expect(coverageNotice).toContainText("部分覆盖和缺失地点数未核实");
    await expect(coverageNotice).not.toContainText("54 地点缺有效来源");
    await sheet.getByRole("button", { name: "收起数据面板" }).click();
    await expect(sheet).toHaveAttribute("data-level", "peek");
    await expect(body).toBeHidden();
    await expect(expand).toBeFocused();
    const evening = page.getByRole("button", { name: "傍晚云海" });
    await evening.click();
    await expect(evening).toHaveAttribute("aria-pressed", "true");
    await expect(sheet).toHaveAttribute("data-level", "peek");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

for (const [width, height] of [[320, 844], [812, 375]]) {
  test(`CloudSea long details stay readable at 200% on ${width}×${height}`, async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "enlarged text check on compact Chromium");
    await page.setViewportSize({ width, height });
    const date = shanghaiDateKey();
    const site = CLOUD_SEA_SITES.find(entry => entry.name === "梵净山红云金顶")!;
    const fixture = snapshot(date, {
      pressureStatus: "partial",
      refreshError: "已保留可核实的地面天气与部分有效时次，缺失的时次不能用于推断云层上下关系。较长的异常说明必须能阅读到末尾。",
    });
    await mockSnapshot(page, { ...fixture, sites: { [site.id]: fixture.sites["cs-taizijian"] } });
    const href = "/cloudsea?" + new URLSearchParams({
      sourceScope: "cloudsea", sourceId: site.id, canonicalId: `cloudsea:${site.id}`,
      lat: String(site.latitude), lng: String(site.longitude), name: site.name,
    });
    await page.goto(href);
    const sheet = page.getByTestId("mobile-data-sheet");
    const expand = sheet.getByRole("button", { name: "展开数据面板" });
    await expect(sheet.locator(".mobile-data-sheet-location")).toHaveText(site.name);
    await expect(sheet.getByRole("status")).toHaveText("数据覆盖不完整 · 展开查看");
    await page.addStyleTag({ content: `
      .cloudsea-root .mobile-data-sheet-location { font-size: 32px }
      .cloudsea-root .mobile-data-sheet-copy strong { font-size: 34px }
      .cloudsea-root .mobile-data-sheet-copy small { font-size: 24px }
      .cloudsea-root .mobile-data-sheet-status { font-size: 26px }
      .cloudsea-root .mobile-data-sheet-actions button { font-size: 22px }
      .cloudsea-root .nav-tabs .nav-tab { font-size: 26px }
    ` });

    const checkText = async () => {
      expect(await sheet.evaluate(panel => {
        const nodes = [...panel.querySelectorAll<HTMLElement>(".mobile-data-sheet-copy > *, .mobile-data-sheet-status")]
          .filter(node => node.getClientRects().length > 0);
        const buttons = [...panel.querySelectorAll(".mobile-data-sheet-actions button")]
          .map(button => button.getBoundingClientRect());
        const text = nodes.map(node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return { parent: node.getBoundingClientRect(), lines: [...range.getClientRects()], label: node.textContent };
        });
        const overlaps = (a: DOMRect, b: DOMRect) =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
        const problems: string[] = [];
        for (const [index, { parent, lines, label }] of text.entries()) {
          for (const line of lines) {
            if (line.left < parent.left - 2 || line.right > parent.right + 2) problems.push(`cropped: ${label}`);
            if (buttons.some(button => overlaps(line, button)) ||
                text.slice(index + 1).some(group => group.lines.some(other => overlaps(line, other)))) {
              problems.push(`overlap: ${label}`);
            }
          }
        }
        return problems;
      })).toEqual([]);
    };

    await checkText();
    await expand.click();
    await expect(sheet).toHaveAttribute("data-level", "half");
    await checkText();
    await expand.click();
    await expect(sheet).toHaveAttribute("data-level", "full");
    await checkText();
    // Wait for the actual lazy detail's final section before scrolling to the footer.
    await expect(sheet.getByTestId("cloudsea-field-blueprint").locator("summary")).toBeVisible();

    const version = sheet.getByRole("button", { name: /查看版本更新记录/ });
    await version.click({ trial: true });
    await expect(version).toBeInViewport({ ratio: 0.8 });
    await sheet.getByRole("button", { name: "收起数据面板" }).click();
    await expect(expand).toBeFocused();
    await expect(sheet).toHaveAttribute("data-level", "peek");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test("mobile map retry keeps the alert until the same tile loads", async ({ page }, info) => {
  test.skip(!["mobile", "webkit-mobile"].includes(info.project.name), "移动地图重试回归");
  await page.setViewportSize({ width: 390, height: 844 });
  const acquiredAt = new Date().toISOString();
  const body = snapshot(shanghaiDateKey(), {
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: 4, pressureHours: 4 },
  });
  let weatherRequests = 0;
  await page.route("**/api/cloudsea/snapshot**", (route) => {
    if (new URL(route.request().url()).searchParams.get("date") === body.date) weatherRequests++;
    return route.fulfill({ json: {
      ...body, generatedAt: acquiredAt,
      pressureQualitySchema: "pressure-provider-issues-v1",
      pressureQualityValidatorVersion: "pressure-validator-v1",
      sites: Object.fromEntries(CLOUD_SEA_SITES.map(({ id }) => [id, body.sites["cs-taizijian"]])),
      provenance: { version: 1, sourcesBySite: { "cs-longwangshan": [
        { dataset: "surface", model: "gfs", provider: "Open-Meteo", sourceFetchedAt: acquiredAt },
      ] } },
    } });
  });

  let targetUrl: string | undefined;
  let targetRequests = 0;
  let finishReplacement: ((status: number) => void) | undefined;
  await page.route(/https:\/\/(?:[^/]+\.basemaps\.cartocdn\.com|tile\.openstreetmap\.org)\/.*/, async (route) => {
    const url = route.request().url();
    // The mountain selection flies to zoom 8. Fail one tile there, not the initial view.
    if (new URL(url).pathname.split("/").at(-3) === "8") targetUrl ??= url;
    if (url === targetUrl) {
      const status = ++targetRequests === 1 ? 503 :
        await new Promise<number>((resolve) => { finishReplacement = resolve; });
      if (status === 503) return route.fulfill({ status, contentType: "text/plain", body: "tile unavailable" });
    }
    return route.fulfill({ contentType: "image/png", body: onePixelPng });
  });

  await page.goto("/cloudsea?model=gfs");
  await page.getByRole("searchbox", { name: "搜索目录摄影点位" }).fill("安吉龙王山");
  await page.getByRole("option", { name: "安吉龙王山" }).click();
  const card = page.locator(".mobile-data-sheet-copy");
  const source = page.getByTestId("snapshot-source-times");
  await source.locator("summary").click();
  const expectWeatherRetained = async () => {
    await expect(card).toContainText("安吉龙王山");
    await expect(card.locator("strong")).toHaveText("条件指数 88/100 · 窗口平均");
    await expect(source.getByText(`原始采集 ${acquiredAt}`, { exact: false })).toBeVisible();
    expect(weatherRequests).toBe(1);
  };

  const alert = page.getByTestId("map-tile-render-status");
  const retry = alert.getByRole("button", { name: "重试地图图层" });
  await expect(alert).toBeVisible();
  await expect.poll(() => targetRequests).toBe(1);
  const tile = page.locator(`img.leaflet-tile[src=${JSON.stringify(targetUrl)}]`);
  const expectHeldReplacement = async (attempt: number) => {
    await expect.poll(() => targetRequests).toBe(attempt);
    await expect.poll(() => tile.evaluateAll((images) =>
      images.some((image) => !(image as HTMLImageElement).complete))).toBe(true);
    // Let Leaflet's synchronous unload and React's paint settle while the response is still held.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(alert).toBeVisible({ timeout: 1_500 });
    await expectWeatherRetained();
  };

  try {
    await expectWeatherRetained();
    await retry.tap();
    await expectHeldReplacement(2);
    finishReplacement?.(503);
    await expect.poll(() => tile.evaluateAll((images) => images.some((image) => {
      const tileImage = image as HTMLImageElement;
      return tileImage.complete && tileImage.naturalWidth === 0;
    }))).toBe(true);
    await expect(alert).toBeVisible();

    await retry.tap();
    await expectHeldReplacement(3);
    finishReplacement?.(200);
    await expect.poll(() => tile.evaluateAll((images) => images.some((image) => {
      const tileImage = image as HTMLImageElement;
      return tileImage.classList.contains("leaflet-tile-loaded") && tileImage.complete && tileImage.naturalWidth > 0;
    }))).toBe(true);
    await expect(alert).toHaveCount(0);
    await expectWeatherRetained();
  } finally {
    finishReplacement?.(503);
  }
});

test("CloudSea desktop reduces map/card chrome and discloses detail evidence progressively", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "桌面 IA 在 desktop Chromium 验证一次");
  const date = shanghaiDateKey();
  await mockSnapshot(page, snapshot(date));
  await page.goto("/cloudsea");

  await expect(page.locator(".cloudsea-map-pane .cloudsea-legend")).toHaveCount(0);
  const references = page.getByTestId("cloudsea-reference-details");
  await expect(references).toBeVisible();
  await expect(references).not.toHaveAttribute("open");
  await references.locator("summary").click();
  await expect(references.locator(".cloudsea-legend-unknown")).toBeVisible();

  const card = page.locator(".cloudsea-card").filter({ hasText: "临安太子尖" });
  await expect(card).toContainText("88/100");
  await expect(card.locator(".cloudsea-profile-strip")).toHaveCount(0);
  await expect(card.locator(".cloudsea-card-summary")).toHaveCount(0);
  await card.click();
  const detail = page.locator(".cloudsea-site-detail");
  await expect(detail).toContainText("压力层时次齐备");
  await expect(detail.getByTestId("cloudsea-field-blueprint")).not.toHaveAttribute("open");
  await detail.getByTestId("cloudsea-field-blueprint").locator("summary").click();
  await expect(detail.locator(".cs-gear-grid")).toBeVisible();
});

test("legacy cached summit-cloud wording is corrected in the ranking and detail", async ({ page }, info) => {
  const date = shanghaiDateKey();
  const body = snapshot(date, { score: 22, cloudPosition: "in", peakScore: 22,
    coverage: { expectedHours: 3, surfaceValidHours: 3, scoreableHours: 3, pressureHours: 3 } });
  const oldWindow = { ...body.sites["cs-taizijian"].evening, cloudBaseM: 1550, cloudTopM: 1550,
    cloudTopUpperM: 2070, altitudeDiffM: -61, pressureConfidence: "低",
    summary: "数值模式压力剖面显示山顶海拔（1489m）落在低层云 deck（1550–1550m）内，存在云雾包裹风险。 窗口 3/3 个目标时次参与平均条件指数。" };
  await mockSnapshot(page, { ...body, sites: { "cs-damingshan": { morning: oldWindow, evening: oldWindow } } });
  await page.goto("/cloudsea");
  if (info.project.name === "desktop") {
    const card = page.locator(".cloudsea-card").filter({ hasText: "临安大明山" });
    await expect(card).toContainText("山顶接近或可能处于云层");
    await expect(card).toContainText("22/100");
    await card.click();
    // The corrected nearby Qianniugang marker overlaps at this zoom level.
    await page.locator('.leaflet-overlay-pane path[stroke="#ffffff"]').click();
    await expect(page.locator(".cloudsea-popup")).toContainText("最高有云采样层: 1550m");
    await expect(page.locator(".cloudsea-popup")).toContainText("山顶接近或可能处于云层");
    await card.click();
  } else {
    const search = page.getByRole("searchbox", { name: "搜索目录摄影点位" });
    await search.fill("临安大明山");
    await page.getByRole("option", { name: "临安大明山" }).click();
    await expandMobileDataSheet(page);
    await expect(page.locator(".mobile-key-metrics")).toContainText("山顶接近或可能处于云层");
  }
  const detail = page.locator(".cloudsea-site-detail");
  await expect(detail).toContainText("上下各150m余量");
  await expect(detail).toContainText("采样高度并非云体的实测边界");
  await expect(detail).not.toContainText("山顶处于云层内");
  await expect(detail).not.toContainText("落在低层云 deck");
  if (info.project.name === "mobile") {
    for (const width of [320, 375, 430, 768]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
  }
});

test("CloudSea pressure unavailable preserves surface facts and vertical unknown on mobile", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "移动 pressure-unavailable contract 在 mobile Chromium 验证一次");
  const date = shanghaiDateKey();
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSnapshot(page, snapshot(date, {
    score: null,
    cloudPosition: "unknown",
    pressureStatus: "unavailable",
    pressure: { status: "unavailable", availableSites: 0 },
  }));
  await page.goto("/cloudsea");
  await selectTaizijian(page);
  await expect(page.locator(".mobile-data-sheet-copy strong")).toHaveText("垂直证据不足");
  await expandMobileDataSheet(page);
  await expect(page.locator(".mobile-key-metrics")).toContainText("90%");
  await expect(page.locator(".cloudsea-site-detail")).toContainText("压力层证据不足");
  await expect(page.locator(".cloudsea-site-detail")).toContainText("不使用启发式云底补算");
  await expect(page.locator(".cloudsea-site-detail")).toContainText("模式云顶范围 (MSL)");
  await expect(page.locator(".cloudsea-site-detail")).toContainText("—");
  await expect(page.locator(".mobile-data-sheet-copy strong")).not.toContainText("数据降级");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 812, height: 375 });
  await expect(page.locator(".cloudsea-map-pane")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

test("low-cloud model result warns about locally missed valley fog", async ({ page }, info) => {
  const date = shanghaiDateKey();
  const body = snapshot(date, { score: 10, cloudPosition: "clear", pressureStatus: "unavailable", peakScore: 10,
    coverage: { expectedHours: 3, surfaceValidHours: 3, scoreableHours: 3, pressureHours: 0 } });
  const legacy = { ...body.sites["cs-taizijian"].morning, lowCloud: 5,
    summary: "低云量仅 5%，当前低层云体不足，暂未形成明显云海条件。 窗口 3/3 个目标时次参与平均条件指数。" };
  await mockSnapshot(page, { ...body, sites: { "cs-taizijian": { morning: legacy, evening: legacy } } });
  await page.goto("/cloudsea");
  if (info.project.name === "desktop") {
    const card = page.locator(".cloudsea-card").filter({ hasText: "临安太子尖" });
    await expect(card).toContainText("模式低云偏少");
    await expect(card).toContainText("可能遗漏局地谷雾");
    await card.click();
  } else {
    await selectTaizijian(page);
    await expandMobileDataSheet(page);
    await expect(page.getByTestId("cloudsea-window-evidence").first()).toContainText("可能遗漏局地谷雾");
  }
  const detail = page.locator(".cloudsea-site-detail");
  await expect(detail).toContainText("网格预报可能漏掉局地谷雾");
  await expect(detail).not.toContainText("暂未形成明显云海条件");
  if (info.project.name === "mobile") {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
});

test("old-coordinate snapshots do not display their score or weather for a corrected site", async ({ page }, info) => {
  const date = shanghaiDateKey();
  const body = snapshot(date, { score: 94, cloudPosition: "above", peakScore: 94,
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: 4, pressureHours: 4 } });
  await mockSnapshot(page, { ...body, scoreVersion: "cloudsea-native-conservative-v3" });
  await page.goto(selectedTaizijianHref);
  if (info.project.name === "mobile") {
    const sheet = page.getByTestId("mobile-data-sheet");
    for (let i = 0; i < 2 && await sheet.getAttribute("data-level") !== "full"; i += 1) {
      await page.getByRole("button", { name: "展开数据面板" }).click();
    }
    await expect(sheet).toHaveAttribute("data-level", "full");
  }
  const detail = page.locator(".cloudsea-site-detail");
  await expect(detail.locator(".cs-detail-summary")).toContainText("旧快照使用旧坐标");
  await expect(detail.locator(".cs-hero-score-number")).toHaveText("—");
  await expect(detail.locator(".cs-hero-metrics-strip")).not.toContainText("90%");
});

test("fully received partial pressure does not trigger a duplicate request before manual refresh", async ({ page }) => {
  const date = shanghaiDateKey();
  const response = partialPressureSnapshot(date);
  let requests = 0;
  await page.route("**/api/cloudsea/snapshot**", route => {
    if (new URL(route.request().url()).searchParams.get("date") === date) requests += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
  });
  await mockMapTiles(page);
  await page.goto("/cloudsea");
  await expect(page.locator(".cloudsea-card").first()).toBeAttached();
  await expect(page.locator(".cloudsea-card").first()).toContainText("22/100");
  expect(requests).toBe(1);
  await page.getByRole("button", { name: "更新数据" }).click();
  await expect(page.getByRole("button", { name: "更新数据" })).toBeEnabled();
  expect(requests).toBe(2);
});

for (const [label, received, surfaceAvailable] of [
  ["a missing pressure site", 53, 54],
  ["partial surface coverage", 54, 53],
 ] as const) {
  test(`${label} still receives the existing retry`, async ({ page }) => {
    const date = shanghaiDateKey();
    const response = partialPressureSnapshot(date, received, surfaceAvailable);
    let requests = 0;
    await page.route("**/api/cloudsea/snapshot**", route => {
      if (new URL(route.request().url()).searchParams.get("date") === date) requests += 1;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(response) });
    });
    await mockMapTiles(page);
    await page.goto("/cloudsea");
    await expect(page.locator(".cloudsea-card").first()).toBeAttached();
    expect(requests).toBe(2);
  });
}

test("a transient cloudsea request failure still receives its existing retry", async ({ page }) => {
  const date = shanghaiDateKey();
  const body = snapshot(date, { score: 22 });
  let requests = 0;
  await page.route("**/api/cloudsea/snapshot**", route => {
    const active = new URL(route.request().url()).searchParams.get("date") === date;
    if (active) requests += 1;
    return route.fulfill(active && requests === 1
      ? { status: 502, contentType: "application/json", body: JSON.stringify({ error: "temporary" }) }
      : { status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await mockMapTiles(page);
  await page.goto("/cloudsea");
  await expect(page.locator(".cloudsea-card").first()).toBeAttached();
  expect(requests).toBe(2);
});

test("CloudSea pressure partial keeps a selected numeric score above global coverage notice", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "移动 partial pressure contract 在 mobile Chromium 验证一次");
  const date = shanghaiDateKey();
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSnapshot(page, snapshot(date, {
    score: 88,
    pressureStatus: "partial",
    pressure: { status: "partial", availableSites: 20 },
  }));
  await page.goto("/cloudsea");
  await selectTaizijian(page);
  await expect(page.locator(".mobile-data-sheet-copy strong")).toHaveText("条件指数 88/100 · 窗口平均");
  await page.getByRole("button", { name: "展开数据面板" }).click();
  await expect(page.locator(".mobile-data-sheet-status")).toContainText("压力层");
  await expect(page.locator(".mobile-data-sheet-copy strong")).not.toHaveText("数据降级 · 仅供参考");
});

test("CloudSea fresh partial snapshot reports coverage loss without claiming old data", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "新鲜部分覆盖与过期区分在移动端验收");
  const date = shanghaiDateKey();
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSnapshot(page, {
    ...partialPressureSnapshot(date),
    refreshError: "压力层 32/54 地点完整，收到 54 个，其中 22 个为部分覆盖",
  });
  await page.goto("/cloudsea");
  await selectTaizijian(page);
  await expect(page.locator(".mobile-data-sheet-copy strong")).toHaveText("条件指数 22/100 · 窗口平均");
  await expect(page.locator(".mobile-data-sheet-copy strong")).not.toContainText("旧数据");
  await page.getByRole("button", { name: "展开数据面板" }).click();
  const notice = page.locator(".mobile-data-sheet-status");
  await expect(notice).toContainText("压力层 32/54 地点完整，部分覆盖 22 地点，0 地点缺有效来源");
  expect((await notice.innerText()).match(/32\/54/g)).toHaveLength(1);
});

test("CloudSea stale partial snapshot remains explicitly old despite retaining evidence", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "真正过期的部分覆盖仍应标记为旧数据");
  const date = shanghaiDateKey();
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSnapshot(page, snapshot(date, {
    score: 88,
    pressureStatus: "partial",
    pressure: { status: "partial", availableSites: 20 },
    stale: true,
    refreshError: "本次压力层 20/54 地点完整，收到 40 个，其中 20 个为部分覆盖，正在使用较早的成功快照；本次请求失败，保留原快照",
  }));
  await page.goto("/cloudsea");
  await selectTaizijian(page);
  await expect(page.locator(".mobile-data-sheet-copy strong")).toHaveText("旧数据 · 仅供参考");
  await expect(page.getByTestId("mobile-data-sheet").getByRole("status")).toHaveText("展开查看旧数据来源");
  await page.getByRole("button", { name: "展开数据面板" }).click();
  await expect(page.locator(".mobile-data-sheet-status")).toContainText("保留原快照");
  await expect(page.locator(".mobile-data-sheet-status")).toContainText("正在使用较早的成功快照");
  await expect(page.locator(".mobile-data-sheet-status")).not.toContainText("20/54");
});

test("CloudSea shows a pending load, respects cooldown and preserves the selected point on recovery", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "mobile loading state");
  const date = shanghaiDateKey();
  await page.clock.install({ time: new Date() });
  const requests: string[] = [];
  const weatherDates: string[] = [];
  let release = () => {};
  const initialResponse = new Promise<void>(resolve => { release = resolve; });
  await mockMapTiles(page);
  await page.route("**/api/cloudsea/snapshot**", async route => {
    const cached = replyToColdTopicCache(route);
    if (cached) return cached;
    const params = new URL(route.request().url()).searchParams;
    const requestedDate = params.get("date") ?? "";
    weatherDates.push(requestedDate);
    if (requestedDate !== date) return route.fulfill({ json: partialPressureSnapshot(requestedDate) });
    requests.push(params.get("refresh") ?? "");
    if (requests.length === 1) {
      await initialResponse;
      await route.fulfill({ status: 429, headers: { "Retry-After": "60" }, json: { error: "天气供应商冷却中" } });
      return;
    }
    await route.fulfill({ status: 200, json: partialPressureSnapshot(date) });
  });

  const sheet = page.getByTestId("mobile-data-sheet");
  const conclusion = sheet.locator(".mobile-data-sheet-copy strong");
  try {
    await page.goto(selectedTaizijianHref);
    await expect(conclusion).toHaveText("正在读取云海条件数据…");
  } finally {
    release();
  }
  await expect(conclusion).toHaveText("数据不可用 · 请重试");
  await expect(sheet.getByRole("status")).toHaveText("数据读取异常 · 展开查看");
  await sheet.getByRole("button", { name: "展开数据面板" }).click();
  await expect(sheet.locator(".mobile-data-sheet-status")).toContainText("天气供应商冷却中");
  expect(requests).toEqual(["0"]);
  expect(weatherDates).toEqual([date]);
  const refresh = page.locator(".cloudsea-refresh").first();
  await expect(refresh).toBeDisabled();
  await page.clock.fastForward(61_000);
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect(conclusion).toHaveText("条件指数 22/100 · 窗口平均");
  await expect(sheet.locator(".mobile-data-sheet-location")).toHaveText("临安太子尖");
  await expect(sheet).toHaveAttribute("data-level", "half");
  await expect(sheet.locator(".mobile-data-sheet-status")).toContainText("压力层 32/54 地点完整");
  await expect(sheet.locator(".mobile-data-sheet-status")).not.toContainText("天气供应商冷却中");
  expect(requests).toEqual(["0", "1"]);
});

test("CloudSea provenance labels absent fresh source as coverage loss, not legacy cache", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "来源时刻披露在桌面 Chromium 验收");
  const date = shanghaiDateKey();
  const current = snapshot(date, {
    score: null,
    cloudPosition: "unknown",
    pressureStatus: "unavailable",
    pressure: { status: "unavailable", availableSites: 0 },
  });
  await mockSnapshot(page, {
    ...current,
    provenance: { version: 1, sourcesBySite: { "cs-taizijian": [] } },
  });
  // Desktop uses the already-tested canonical selection URL; the mobile-only
  // catalogue searchbox is not present on this desktop surface.
  await page.goto(selectedTaizijianHref);
  await expect(page.locator(".cloudsea-site-detail")).toBeVisible();
  const source = page.getByTestId("snapshot-source-times");
  await source.locator("summary").click();
  await expect(source).toContainText("该地点未取得可核验原始来源时间的数据集");
  await expect(source).not.toContainText("旧快照未记录原始供应商时间");
});

test("CloudSea selected detail keeps the winning date window in three-day mode", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "三日 winning-window contract 在 desktop Chromium 验证一次");
  const base = shanghaiDateKey();
  const tomorrow = shiftDate(base, 1);
  const afterTomorrow = shiftDate(base, 2);
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? base;
    const options = date === tomorrow
      ? { score: 88, humidity: 93, peakTime: "06:40" }
      : date === afterTomorrow
        ? { score: 60, humidity: 72, peakTime: "06:00" }
        : { score: 40, humidity: 61, peakTime: "05:30" };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(snapshot(date, options)),
    });
  });
  await mockMapTiles(page);
  await page.goto("/cloudsea");
  await page.locator('[aria-label="预报日期选择"] button').nth(3).click();
  const card = page.locator(".cloudsea-card").filter({ hasText: "临安太子尖" });
  await expect(card).toContainText("88/100");
  await card.click();
  await expect(page.locator(".cloudsea-site-detail .cs-detail-summary")).toContainText(tomorrow);
  await expect(page.locator(".cloudsea-site-detail .cs-date-chip")).toContainText(tomorrow);
});

test("CloudSea selected fresh winner is not downgraded by another stale date", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "三日 stale scope 在 desktop Chromium 切换到 mobile viewport 验证一次");
  const base = shanghaiDateKey();
  const tomorrow = shiftDate(base, 1);
  const afterTomorrow = shiftDate(base, 2);
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? base;
    const body = date === base
      ? snapshot(date, { score: 40, humidity: 61, peakTime: "05:30", stale: true, refreshError: "day1 stale fixture" })
      : date === tomorrow
        ? snapshot(date, { score: 60, humidity: 72, peakTime: "06:00" })
        : snapshot(date, { score: 88, humidity: 93, peakTime: "06:40" });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await mockMapTiles(page);
  await page.goto("/cloudsea");
  await page.locator('[aria-label="预报日期选择"] button').nth(3).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "展开数据面板" }).click();
  await page.locator(".mobile-sheet-ranking button").first().click();
  await expect(page.locator(".mobile-data-sheet-copy strong")).toHaveText("条件指数 88/100 · 窗口平均");
  await expect(page.locator(".mobile-key-metrics")).toContainText("93%");
  await expect(page.locator(".mobile-data-sheet-status")).toContainText("day1 stale fixture");
});

test("CloudSea total surface failure is unavailable rather than pressure partial", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "移动 total failure contract 在 mobile Chromium 验证一次");
  await page.setViewportSize({ width: 390, height: 844 });
  await mockSnapshot(page, { error: "surface provider unavailable" }, 502);
  await page.goto("/cloudsea");
  await expect(page.locator(".mobile-data-sheet-copy strong")).toHaveText("数据不可用 · 请重试");
  await expect(page.locator(".mobile-data-sheet-copy strong")).not.toContainText("压力");
  await expect(page.getByTestId("mobile-data-sheet").getByRole("status")).toHaveText("数据读取异常 · 展开查看");
  const map = page.locator(".cloudsea-map-pane");
  await expect(map.locator(".leaflet-container")).toHaveAttribute("data-map-center", /.+/);
  await expect(map.getByRole("img", { name: "云海条件指数点位插值色面" })).toHaveCount(0);
});

test("CloudSea distinguishes the mean and peak in the ranking, detail and map popup", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "popup and detail run once on desktop");
  const date = shanghaiDateKey();
  await mockSnapshot(page, snapshot(date, { score: 31, peakTime: "05:00", peakScore: 98,
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: 4, pressureHours: 4 } }));
  await page.goto("/cloudsea");
  const card = page.locator(".cloudsea-card").filter({ hasText: "临安太子尖" });
  await expect(card).toContainText("窗口平均");
  await expect(card).toContainText("31/100");
  await expect(card).toContainText("最佳 05:00 · 98/100");
  await card.click();
  await expect(page.locator(".cloudsea-site-detail")).toContainText("窗口平均");
  await page.locator('.leaflet-overlay-pane path[stroke="#ffffff"]').click();
  const popup = page.locator(".cloudsea-popup");
  await expect(popup).toContainText("窗口平均条件指数: 31/100");
  await expect(popup).toContainText("最佳 05:00 · 98/100");
  await page.screenshot({ path: info.outputPath("mean-peak-desktop-fixture.png") });
});

test("CloudSea keeps partial evidence available without ranking its peak as a window mean", async ({ page }, info) => {
  const date = shanghaiDateKey();
  const partial = snapshot(date, { score: null, peakTime: "05:00", peakScore: 98, pressureStatus: "partial",
    coverage: { expectedHours: 4, surfaceValidHours: 4, scoreableHours: 1, pressureHours: 1 } });
  const other = cloudWindow(date, { score: 31 });
  await mockSnapshot(page, { ...partial, sites: { ...partial.sites, "cs-fuzhishan": { morning: other, evening: other } } });
  await page.goto(info.project.name === "desktop" ? selectedTaizijianHref : "/cloudsea");
  if (info.project.name === "desktop") {
    const card = page.locator(".cloudsea-card").filter({ hasText: "临安太子尖" });
    await expect(card).toHaveCount(0);
  } else {
    await selectTaizijian(page);
    await expect(page.locator(".mobile-data-sheet-copy strong")).toHaveText("窗口覆盖不足");
    await expandMobileDataSheet(page);
  }
  const detail = page.locator(".cloudsea-site-detail");
  await expect(detail).toContainText("窗口覆盖不足");
  await expect(detail).toContainText("天气 4/4 时 · 可评分 1/4 时");
  const windowScore = detail.locator(".cs-hero-score-number");
  await expect(windowScore).toBeVisible();
  await expect(windowScore).toHaveText("—");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath(`partial-${info.project.name}-fixture.png`) });
});

test("CloudSea keeps a partial best hour attached to its winning day in three-day mode", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "three-day evidence ownership runs once");
  const base = shanghaiDateKey(), tomorrow = shiftDate(base, 1);
  await page.route("**/api/cloudsea/snapshot**", async route => {
    const date = new URL(route.request().url()).searchParams.get("date") ?? base;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot(date, {
      score: null, peakTime: "05:00", peakScore: date === tomorrow ? 98 : 60, pressureStatus: "partial",
      coverage: { expectedHours: 4, surfaceValidHours: 1, scoreableHours: 1, pressureHours: 1 },
    })) });
  });
  await mockMapTiles(page);
  await page.goto(selectedTaizijianHref);
  await page.locator('[aria-label="预报日期选择"] button').nth(3).click();
  const detail = page.locator(".cloudsea-site-detail");
  await expect(detail.locator(".cs-date-chip")).toContainText(tomorrow);
  await expect(detail).toContainText("最佳 05:00 · 98/100");
  await expect(detail.locator(".cs-hero-score-number")).toHaveText("—");
});
