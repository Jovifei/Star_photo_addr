import { expect, test } from "./offline-test.js";
import { readFileSync } from "node:fs";
import {
  installGeocodingMock,
  installNextApiMock,
  installOpenMeteoMock,
} from "./mock-open-meteo.js";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/open-meteo.json", import.meta.url), "utf8"),
);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await installOpenMeteoMock(page, fixture);
  await installGeocodingMock(page);
  await installNextApiMock(page, fixture);
});

test("desktop shell keeps search off the map and inspector in flow", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "三栏几何只测桌面");
  await page.goto("/?overlay=forecast-cloud&view=combined");
  await expect(page.getByTestId("workspace-shell")).toBeVisible();
  await expect(page.getByTestId("workspace-input")).toBeVisible();
  await expect(page.getByTestId("workspace-inspector")).toBeVisible();
  const searchBox = await page.getByTestId("workspace-input").boundingBox();
  const mapBox = await page.locator(".leaflet-container").first().boundingBox();
  expect(searchBox).not.toBeNull();
  expect(mapBox).not.toBeNull();
  expect(searchBox!.x + searchBox!.width).toBeLessThanOrEqual(mapBox!.x + 8);
  await expect(page.locator(".map-viewport .map-search-card")).toHaveCount(0);
  await expect(page.locator(".map-viewport .cloud-control")).toHaveCount(0);
  await expect(page.locator(".nearby-ranking-panel")).toHaveCount(0);
});

test("desktop inspector lazily mounts inactive evidence panes", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "证据页懒挂载只测桌面");
  await page.goto("/?overlay=forecast-cloud&view=combined");
  await expect(page.getByRole("tabpanel", { name: "地点详情" })).toBeVisible();
  await expect(
    page.getByRole("tabpanel", { name: "图层与偏好", includeHidden: true }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "图层与偏好" }).click();
  await expect(page.getByRole("tabpanel", { name: "图层与偏好" })).toBeVisible();
});

test("server viewport hint keeps mobile sidebars out of the initial HTML", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const response = await page.goto("/");
  const html = await response!.text();
  const hasDesktopCandidates = await page.evaluate(html =>
    !!new DOMParser().parseFromString(html, "text/html").querySelector(".workspace-input .candidate-leaderboard"), html);
  const hasDesktopControls = await page.evaluate(html =>
    !!new DOMParser().parseFromString(html, "text/html").querySelector('.workspace-input [aria-label="输入栏宽度"]'), html);
  const hasDesktopInspector = await page.evaluate(html =>
    !!new DOMParser().parseFromString(html, "text/html").querySelector(".workspace-inspector"), html);
  expect(hasDesktopControls).toBe(testInfo.project.name === "desktop");
  expect(hasDesktopInspector).toBe(testInfo.project.name === "desktop");
  if (testInfo.project.name === "desktop") {
    await expect(page.getByTestId("workspace-input").locator(".candidate-leaderboard")).toBeVisible();
  } else {
    expect(hasDesktopCandidates).toBe(false);
    const hasHiddenTimeline = await page.evaluate(html =>
      !!new DOMParser().parseFromString(html, "text/html").querySelector(".map-stage > .cloud-timeline"), html);
    expect(hasHiddenTimeline).toBe(false);
  }
  await expect(page.locator(".leaflet-container")).toBeVisible();
  expect(errors).toEqual([]);
});

test("initial delayed URL restoration preserves an opened inspector tab", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "桌面证据栏初始恢复");
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/forecast?")) requests.push(request.url());
  });
  await page.goto("/?overlay=forecast-cloud");
  const settings = page.getByRole("tab", { name: "图层与偏好" });
  await settings.click();
  await expect(settings).toHaveAttribute("aria-selected", "true");

  // Restore the incoming URL only after the user has opened the tab.
  await page.evaluate(() => window.history.replaceState(null, "", "/?lat=30.026&lng=119.007&name=%E7%89%B5%E7%89%9B%E5%B2%97&model=gfs&overlay=forecast-cloud"));
  await expect.poll(() => requests.some((value) => {
    const url = new URL(value);
    return url.searchParams.get("latitude") === "30.026" && url.searchParams.get("model") === "gfs";
  })).toBe(true);
  await expect(settings).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".cloud-channel-note:visible")).toContainText("GFS");

  await page.evaluate(() => window.history.replaceState(null, "", "/?lat=30.2741&lng=120.1551&name=%E6%9D%AD%E5%B7%9E&model=gfs&overlay=forecast-cloud"));
  await expect(page.getByRole("tab", { name: "地点详情" })).toHaveAttribute("aria-selected", "true");
});

test("desktop inspector arrow keys move selection and keyboard focus", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "证据页键盘行为只测桌面");
  await page.goto("/?overlay=forecast-cloud&view=combined");
  const detailsTab = page.getByRole("tab", { name: "地点详情" });
  const layersTab = page.getByRole("tab", { name: "图层与偏好" });
  await detailsTab.focus();
  await detailsTab.press("ArrowRight");
  await expect(layersTab).toHaveAttribute("aria-selected", "true");
  await expect(layersTab).toBeFocused();
  await layersTab.press("ArrowLeft");
  await expect(detailsTab).toHaveAttribute("aria-selected", "true");
  await expect(detailsTab).toBeFocused();
});

test("sampling a point updates summary without a covering overlay", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "桌面不再盖住地图");
  await page.goto("/?lat=30.4694&lng=119.5978&name=%E5%A4%A9%E8%8D%92%E5%9D%AA");
  const summary = page.getByTestId("workspace-inspector").getByTestId("observation-reason-card");
  await expect(summary).toBeVisible({ timeout: 20000 });
  await expect(summary).toContainText("天荒坪");
  const summaries = page.locator(".decision-summary");
  await expect(summaries.first()).toBeVisible();
  const labels = await summaries.evaluateAll((nodes) => nodes.map((node) => ({
    labelledBy: node.getAttribute("aria-labelledby"),
    headingId: node.querySelector("h2")?.id ?? null,
  })));
  expect(labels.every(({ labelledBy, headingId }) => Boolean(labelledBy) && labelledBy === headingId)).toBe(true);
  expect(new Set(labels.map(({ headingId }) => headingId)).size).toBe(labels.length);
  await expect(summary).not.toContainText("无主要安全门禁");
  await expect(page.locator(".detail-overlay-host.is-open")).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("desktop inspector can be resized without sacrificing readable evidence copy", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "证据栏尺寸只测桌面");
  await page.goto("/?lat=30.4694&lng=119.5978&name=%E5%A4%A9%E8%8D%92%E5%9D%AA");
  const inspector = page.getByTestId("workspace-inspector");
  const canvas = page.getByTestId("workspace-canvas");
  const rail = page.getByTestId("workspace-inspector-resizer");
  const standard = page.getByRole("button", { name: "证据栏标准宽度" });
  const wide = page.getByRole("button", { name: "证据栏加宽" });
  await expect(rail).toBeVisible();
  await expect(standard).toBeVisible();
  await expect(wide).toBeVisible();
  await expect(rail).toHaveAttribute("aria-valuenow", "360");
  const before = await inspector.boundingBox();
  const canvasBefore = await canvas.boundingBox();
  expect(before).not.toBeNull();
  expect(canvasBefore).not.toBeNull();

  await wide.click();
  await expect(rail).toHaveAttribute("aria-valuenow", "480");
  const widened = await inspector.boundingBox();
  const canvasAfter = await canvas.boundingBox();
  expect(widened).not.toBeNull();
  expect(canvasAfter).not.toBeNull();
  expect(widened!.width).toBeGreaterThan(before!.width);
  expect(canvasAfter!.width).toBeLessThan(canvasBefore!.width);

  await rail.focus();
  await rail.press("ArrowRight");
  await expect(rail).toHaveAttribute("aria-valuenow", "464");
  await standard.click();
  await expect(rail).toHaveAttribute("aria-valuenow", "360");

  const railBeforeDrag = await rail.boundingBox();
  expect(railBeforeDrag).not.toBeNull();
  await page.mouse.move(
    railBeforeDrag!.x + railBeforeDrag!.width / 2,
    railBeforeDrag!.y + railBeforeDrag!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    railBeforeDrag!.x + railBeforeDrag!.width / 2 - 64,
    railBeforeDrag!.y + railBeforeDrag!.height / 2,
  );
  await page.mouse.up();
  await expect(rail).toHaveAttribute("aria-valuenow", "424");

  const railBeforeNarrowing = await rail.boundingBox();
  expect(railBeforeNarrowing).not.toBeNull();
  await page.mouse.move(
    railBeforeNarrowing!.x + railBeforeNarrowing!.width / 2,
    railBeforeNarrowing!.y + railBeforeNarrowing!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    railBeforeNarrowing!.x + railBeforeNarrowing!.width / 2 + 64,
    railBeforeNarrowing!.y + railBeforeNarrowing!.height / 2,
  );
  await page.mouse.up();
  await expect(rail).toHaveAttribute("aria-valuenow", "360");

  const riskCopy = page.getByTestId("observation-reason-card").locator("dd").nth(1);
  const typography = await riskCopy.evaluate((element) => {
    const styles = getComputedStyle(element);
    return { fontSize: Number.parseFloat(styles.fontSize), lineHeight: Number.parseFloat(styles.lineHeight) };
  });
  expect(typography.fontSize).toBeGreaterThanOrEqual(16);
  expect(typography.lineHeight).toBeGreaterThanOrEqual(24);
});

test("a new location raises the hourly forecast even after a saved collapse", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "时间轴提升交互先测桌面");
  await page.addInitScript(() => {
    localStorage.setItem("perseids-cloud-timeline-expand-v1", "0");
  });
  await page.goto("/?lat=30.4694&lng=119.5978&name=%E5%A4%A9%E8%8D%92%E5%9D%AA");
  const lift = page.getByRole("button", { name: /逐小时预报/ });
  await expect(lift).toBeVisible({ timeout: 20000 });
  await expect(lift).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#hourly-forecast-panel")).toBeVisible();
});

test("workspace command bar carries search and locate above the three columns", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "顶部命令栏几何只测桌面");
  await page.goto("/?overlay=forecast-cloud&view=combined");
  const commandBar = page.getByTestId("workspace-commandbar");
  await expect(commandBar).toBeVisible();
  await expect(commandBar.getByRole("combobox")).toBeVisible();
  await expect(commandBar.getByRole("button", { name: /当前位置/ })).toBeVisible();
  const barBox = await commandBar.boundingBox();
  const bodyBox = await page.locator(".workspace-shell-body").boundingBox();
  expect(barBox).not.toBeNull();
  expect(bodyBox).not.toBeNull();
  expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(bodyBox!.y + 2);
  await expect(page.getByTestId("workspace-input").locator(".map-search-card")).toHaveCount(0);
});

test("command bar exposes recommendation-only filtering after locate", async ({ page }, testInfo) => {
  await page.goto("/?overlay=forecast-cloud&view=combined");
  const disclosure = page.getByRole("button", { name: "时间与地点筛选" });
  if (await disclosure.isVisible()) await disclosure.click();
  const commandBar = page.getByTestId("workspace-commandbar");
  const locate = commandBar.locator(".locate-button");
  const filterScope = testInfo.project.name === "mobile" ? page.getByRole("dialog", { name: "时间与地点筛选", exact: true }) : commandBar;
  const toggle = filterScope.getByRole("checkbox", {
    name: "仅显示达到推荐门槛的地点",
  });

  await expect(locate).toBeVisible();
  await expect(toggle).toBeVisible();
  const followsLocate = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="workspace-commandbar"]')!;
    const locateButton = bar.querySelector(".locate-button");
    const filterInput = document.querySelector(
      '[aria-label="仅显示达到推荐门槛的地点"]',
    );
    return Boolean(
      locateButton &&
        filterInput &&
        (locateButton.compareDocumentPosition(filterInput) &
          Node.DOCUMENT_POSITION_FOLLOWING),
    );
  });
  expect(followsLocate).toBe(true);
  await expect(toggle).not.toBeChecked();

  const map = page.locator(".leaflet-container").first();
  await expect(map).toHaveAttribute("data-observing-site-count", /\d+/, {
    timeout: 30_000,
  });
  const before = Number(await map.getAttribute("data-observing-site-count"));
  expect(before).toBeGreaterThan(0);

  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect.poll(async () =>
    Number(await map.getAttribute("data-observing-site-count")),
  ).toBeLessThan(before);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("jovi-observing-recommended-only-v1"),
    ),
  ).toBe("true");
});

test("command bar exposes direct Bortle and score controls without an extra panel", async ({ page }, testInfo) => {
  await page.goto("/?overlay=forecast-cloud&view=combined");
  const disclosure = page.getByRole("button", { name: "时间与地点筛选" });
  if (await disclosure.isVisible()) await disclosure.click();
  const commandBar = page.getByTestId("workspace-commandbar");
  const filterScope = testInfo.project.name === "mobile" ? page.getByRole("dialog", { name: "时间与地点筛选", exact: true }) : commandBar;
  const quickControls = filterScope.getByTestId("recommendation-quick-controls");
  const bortle = quickControls.getByTestId("bortle-filter-bar");
  const threshold = quickControls.getByRole("slider", { name: "推荐分数门槛" });
  const scoreTime = quickControls.getByRole("slider", { name: "观星评分时间滑窗" });
  const toggle = quickControls.getByRole("checkbox", {
    name: "仅显示达到推荐门槛的地点",
  });

  await expect(commandBar.getByTestId("recommendation-settings")).toHaveCount(0);
  await expect(commandBar.locator(".observing-map-control")).toHaveCount(0);
  await expect(quickControls).toBeVisible();
  await expect(bortle).toBeVisible();
  await expect(threshold).toBeVisible();
  await expect(scoreTime).toBeVisible();
  await expect(toggle).toBeVisible();
  await expect(threshold).toHaveValue("70");
  await expect(bortle).toContainText("B1");
  await expect(bortle).toContainText("极暗");
  await expect(bortle).toContainText("B2");
  await expect(bortle).toContainText("自然暗夜");
  await expect(bortle).toContainText("B3");
  await expect(bortle).toContainText("乡村夜空");
  await expect(bortle).toContainText("B4");
  await expect(bortle).toContainText("乡村/郊区过渡");

  const order = await page.evaluate(() => {
    const bar = document;
    const elements = [
      bar.querySelector(".locate-button"),
      bar.querySelector('[aria-label="观星评分时间滑窗"]'),
      bar.querySelector('[data-testid="bortle-filter-bar"]'),
      bar.querySelector('[aria-label="推荐分数门槛"]'),
      bar.querySelector('[data-testid="recommended-only-toggle"]'),
    ];
    return elements.every((element, index) =>
      element && elements.slice(index + 1).every((next) =>
        Boolean(next && (element.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)),
      ),
    );
  });
  expect(order).toBe(true);

  if (testInfo.project.name === "desktop") {
    const quickBoxes = await quickControls.locator(":scope > *").evaluateAll((elements) =>
      elements.map((element) => ({
        top: Math.round(element.getBoundingClientRect().top),
        height: Math.round(element.getBoundingClientRect().height),
      })),
    );
    expect(new Set(quickBoxes.map((box) => box.top)).size).toBe(1);
    expect(
      Math.max(...quickBoxes.map((box) => box.height)) -
        Math.min(...quickBoxes.map((box) => box.height)),
    ).toBeLessThanOrEqual(1);
  }

  await expect(bortle.getByRole("button", { name: /参考 B1 点位/ })).toContainText("≥85");
  await expect(bortle.getByRole("button", { name: /参考 B2 点位/ })).toContainText("≥70");
  await expect(bortle.getByRole("button", { name: /参考 B3 点位/ })).toContainText("≥55");
  await expect(bortle.getByRole("button", { name: /参考 B4 点位/ })).toContainText("≥50");
  await bortle.getByRole("button", { name: /参考 B1 点位/ }).click();
  await expect(threshold).toHaveValue("85");
  await bortle.getByRole("button", { name: /参考 B2 点位/ }).click();
  await expect(threshold).toHaveValue("70");
  await bortle.getByRole("button", { name: /参考 B3 点位/ }).click();
  await expect(threshold).toHaveValue("55");
  await bortle.getByRole("button", { name: /参考 B4 点位/ }).click();
  await expect(threshold).toHaveValue("50");
  await bortle.getByRole("button", { name: /参考 B2 点位/ }).click();
  await expect(threshold).toHaveValue("70");

  await threshold.press("ArrowRight");
  await expect(threshold).toHaveValue("75");
  expect(
    await page.evaluate(() => localStorage.getItem("jovi-observing-threshold-v1")),
  ).toBe("75");
  await expect(scoreTime).toHaveAttribute("aria-valuetext", /.+/);

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("left input column is adjustable by pointer, keyboard, presets and reset", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "输入栏宽度只测桌面");
  await page.goto("/?overlay=forecast-cloud&view=combined");
  const rail = page.getByTestId("workspace-input-resizer");
  const input = page.getByTestId("workspace-input");
  await expect(rail).toBeVisible();
  await expect(rail).toHaveAttribute("role", "separator");
  await expect(rail).toHaveAttribute("aria-valuemin", "260");
  await expect(rail).toHaveAttribute("aria-valuemax", "420");
  await expect(rail).toHaveAttribute("aria-valuenow", "300");
  const before = await input.boundingBox();
  expect(before).not.toBeNull();

  const standard = page.getByRole("button", { name: "输入栏标准宽度" });
  const wide = page.getByRole("button", { name: "输入栏加宽" });
  await expect(standard).toBeVisible();
  await wide.click();
  await expect(rail).toHaveAttribute("aria-valuenow", "420");
  const widened = await input.boundingBox();
  expect(widened!.width).toBeGreaterThan(before!.width);

  // The step/pointer expectations below are written against the 300px default,
  // and 420px is the ceiling, so a keyboard step must start from "standard" —
  // pressing ArrowRight at the maximum is correctly a no-op (see clamp in
  // useInspectorWidth.ts) and would prove nothing about the step size.
  await standard.click();
  await expect(rail).toHaveAttribute("aria-valuenow", "300");

  await rail.focus();
  await rail.press("ArrowRight");
  await expect(rail).toHaveAttribute("aria-valuenow", "316");

  // Aim at the inner half of the 24px rail. The outer half overlaps the map
  // column, where Leaflet's panes (z-index 400 escaping the canvas) cover it —
  // the same condition the inspector resizer has. The inner half is the part
  // that carries the visible grip and is reliably interactive.
  const railBox = await rail.boundingBox();
  expect(railBox).not.toBeNull();
  const railCenterY = railBox!.y + railBox!.height / 2;
  const railGrabX = railBox!.x + railBox!.width * 0.25;
  await page.mouse.move(railGrabX, railCenterY);
  await page.mouse.down();
  await page.mouse.move(railGrabX + 60, railCenterY);
  await page.mouse.up();
  await expect(rail).toHaveAttribute("aria-valuenow", "376");

  await rail.press("Enter");
  await expect(rail).toHaveAttribute("aria-valuenow", "300");
  const reset = await input.boundingBox();
  expect(Math.abs(reset!.width - before!.width)).toBeLessThanOrEqual(2);
});

test("mobile full data sheet contains the hourly timeline without covering map controls", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "手机把手几何只测移动端");
  await page.goto("/?lat=30.4694&lng=119.5978&name=%E5%A4%A9%E8%8D%92%E5%9D%AA");
  const sheet = page.getByTestId("mobile-data-sheet");
  for (let n = 0; n < 2 && await sheet.getAttribute("data-level") !== "full"; n++) {
    await page.getByRole("button", { name: "展开数据面板" }).click();
  }
  await expect(sheet).toHaveAttribute("data-level", "full");
  const timeline = sheet.locator(".cloud-timeline");
  await expect(timeline).toBeVisible();
  await expect(timeline.getByRole("button", { name: /^(展开|收起)逐小时预报$/ })).toBeVisible();
  await expect(page.locator(".leaflet-control-zoom")).toBeVisible();
  await expect(page.getByTestId("mobile-map-panel-dock")).toBeVisible();
  await sheet.evaluate(async element => {
    await Promise.all(element.getAnimations({ subtree: true })
      .filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {})));
  });
  const [sheetBox, timelineBox, ...controls] = await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="mobile-data-sheet"]');
    return [sheet, sheet?.querySelector(".cloud-timeline"), document.querySelector(".leaflet-control-zoom"),
      document.querySelector('[data-testid="mobile-map-panel-dock"]')]
      .map(element => element?.getBoundingClientRect().toJSON() ?? null);
  });
  expect(sheetBox).not.toBeNull();
  expect(timelineBox).not.toBeNull();
  expect(timelineBox!.y).toBeGreaterThanOrEqual(sheetBox!.y);
  expect(timelineBox!.x).toBeGreaterThanOrEqual(sheetBox!.x);
  expect(timelineBox!.x + timelineBox!.width).toBeLessThanOrEqual(sheetBox!.x + sheetBox!.width + 1);
  expect(timelineBox!.y + timelineBox!.height).toBeLessThanOrEqual(sheetBox!.y + sheetBox!.height + 1);
  for (const box of controls) {
    expect(box).not.toBeNull();
    const width = Math.min(box!.x + box!.width, sheetBox!.x + sheetBox!.width) - Math.max(box!.x, sheetBox!.x);
    const height = Math.min(box!.y + box!.height, sheetBox!.y + sheetBox!.height) - Math.max(box!.y, sheetBox!.y);
    expect(width <= 0 || height <= 0).toBe(true);
  }
});

test("static night-light reference does not masquerade as an expanded hourly forecast", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "静态参考语义先测桌面");
  await page.goto("/?lat=30.4694&lng=119.5978&name=%E5%A4%A9%E8%8D%92%E5%9D%AA&overlay=night-lights");
  await expect(page.locator(".cloud-timeline")).toHaveClass(/is-collapsed/);
  await expect(page.getByRole("button", { name: /逐小时预报/ })).toHaveCount(0);
});

test("planner compatibility link keeps the unified map clipped", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "规划地图几何只测桌面");
  await page.goto("/planner");
  await expect.poll(() => new URL(page.url()).pathname).toBe("/");
  const map = page.locator(".map-viewport");
  const leaflet = map.locator(".leaflet-container");
  await expect(map).toBeVisible();
  await expect(leaflet).toBeVisible();
  const mapBox = await map.boundingBox();
  const leafletBox = await leaflet.boundingBox();
  expect(mapBox).not.toBeNull();
  expect(leafletBox).not.toBeNull();
  expect(leafletBox!.x).toBeGreaterThanOrEqual(mapBox!.x - 1);
  expect(leafletBox!.x + leafletBox!.width).toBeLessThanOrEqual(mapBox!.x + mapBox!.width + 1);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test("mobile keeps one tool drawer beside the persistent data sheet", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "手机单抽屉");
  await page.goto("/?overlay=forecast-cloud&view=combined");
  await expect(page.getByTestId("mobile-map-panel-dock")).toBeVisible();
  await expect(page.locator(".cloud-control")).toHaveCount(0);
  await page.getByTestId("mobile-map-panel-open-tools").click();
  const drawer = page.getByTestId("mobile-map-panel-drawer");
  await expect(drawer).toHaveAttribute("aria-hidden", "false");
  await drawer.getByRole("tab", { name: "云量" }).click();
  await expect(drawer.locator(".cloud-control")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveAttribute("aria-hidden", "true");
});
