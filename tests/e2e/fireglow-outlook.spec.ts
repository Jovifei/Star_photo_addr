
import { expect, test, type Page } from "./offline-test.js";
import { readFileSync } from "node:fs";
import { FIRE_GLOW_FRESH_MS } from "../../src/lib/fireglowQuality";

const model = "icon";
const directory = JSON.parse(readFileSync(new URL("../../src/data/observingSites/catalog.json", import.meta.url), "utf8")) as {
  locations: Array<{ id: string; name: string }>;
};
const [first, second, tomorrowOnly, afterOnly] = directory.locations;
type Scenario = "partial" | "tie" | "old-and-missing" | "old-and-fresh" | "different-times";

async function installOutlook(page: Page, scenario: Scenario) {
  const now = new Date();
  const today = now.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
  const noon = Date.parse(today + "T12:00:00Z");
  const [tomorrow, after] = [1, 2].map((offset) => new Date(noon + offset * 86_400_000).toISOString().slice(0, 10));
  const requests: URL[] = [];
  await page.clock.setFixedTime(now);
  await page.route("**/api/fireglow/snapshot**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const date = url.searchParams.get("date");
    const isMissing = scenario === "old-and-missing" && date === after;
    if (isMissing) {
      return route.fulfill({
        status: 429, headers: { "Retry-After": "60" }, json: { error: "cache-only-miss" },
      });
    }
    const points = date === tomorrow
      ? [[first, 88], [second, 90], [tomorrowOnly, scenario === "tie" ? 90 : 99]] as const
      : date === after
        ? [[first, 96], [second, 88], [afterOnly, 100]] as const
        : [[first, 76]] as const;
    const expired = (scenario === "old-and-missing" || scenario === "old-and-fresh") && date === tomorrow;
    const sourceFetchedAt = new Date(now.getTime() - (expired ? FIRE_GLOW_FRESH_MS + 1_000 : scenario === "different-times" && date === after ? 600_000 : 0)).toISOString();
    const source = { provider: "Open-Meteo", dataset: "surface", model, sourceFetchedAt, providerRunAt: null, observedAt: null };
    return route.fulfill({ json: {
      date, model, generatedAt: now.toISOString(), source: "outlook test", stale: false,
      sites: Object.fromEntries(points.map(([site, score]) => [
        site.id, {
          morning: date === after && site.id === second.id ? { score: null, peakTime: null }
            : date === tomorrow && site.id === first.id ? { status: "scored", score: 0, peakTime: null }
            : { score: score - 10, peakTime: "06:34" },
          evening: { score, meanScore: site.id === first.id ? score - 20 : undefined, peakTime: "18:30" },
        },
      ])),
      provenance: { version: 1, sourcesBySite: Object.fromEntries(points.map(([site]) => [site.id, [source]])) },
      sourceQuality: {
        version: 1, staleScope: "none",
        bySite: Object.fromEntries(points.map(([site]) => [site.id, { status: "available", model }])),
      },
    } });
  });
  await page.goto("/fireglow?model=icon");
  const outlook = page.getByRole("region", { name: "火烧云明后日比较" });
  return {
    outlook, tomorrow, after, requests, now,
    tomorrowButton: outlook.getByRole("button", { name: /明日/ }),
    afterButton: outlook.getByRole("button", { name: /后日/ }),
  };
}

test("火烧云每日首位包含独有点位，共同点位最高分差有独立口径", async ({ page }) => {
  const { outlook, tomorrowButton, afterButton, tomorrow, after, requests } = await installOutlook(page, "partial");

  await expect(outlook).toContainText("共同 2 点 · 最高分后日较明日 +6 分");
  await expect(tomorrowButton).toContainText(tomorrowOnly.name);
  await expect(tomorrowButton).toContainText("99 分");
  await expect(tomorrowButton).toContainText("ICON · 有效 3");
  await expect(tomorrowButton).toContainText("采集");
  await expect(afterButton).toContainText(afterOnly.name);
  await expect(afterButton).toContainText("100 分");
  expect(requests.filter((url) => url.searchParams.has("cache_only")).map((url) => url.searchParams.get("date")).sort())
    .toEqual([tomorrow, after]);

  await tomorrowButton.click();
  await expect(page.getByRole("group", { name: "预测日期" }).getByRole("button", { name: /明日/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => requests.some((url) =>
    url.searchParams.get("date") === tomorrow && !url.searchParams.has("cache_only"))).toBe(true);
  expect(requests.some((url) => url.searchParams.has("refresh"))).toBe(false);
});

test("火烧云日期前两名与同目录点位双日比较独立，点选保留晨昏和详情日期", async ({ page }) => {
  await page.addInitScript((id) => localStorage.setItem("perseids-custom-candidates-v1", JSON.stringify([{ id }])), first.id);
  const { outlook, tomorrowButton, afterButton, after, requests } = await installOutlook(page, "partial");
  const table = outlook.getByRole("table", { name: "同一地点两日对比" });
  await expect(tomorrowButton).toContainText(tomorrowOnly.name);
  await expect(tomorrowButton).toContainText(second.name);
  await expect(tomorrowButton).not.toContainText(first.name);
  await expect(afterButton).toContainText(afterOnly.name);
  await expect(afterButton).toContainText(first.name);
  await expect(afterButton).not.toContainText(second.name);
  await expect(table.getByRole("rowheader", { name: first.name, exact: true })).toBeVisible();
  await expect(table.getByRole("rowheader").first()).toHaveText(first.name);
  await expect(table.getByRole("rowheader", { name: second.name, exact: true })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: tomorrowOnly.name, exact: true })).toHaveCount(0);
  await expect(table.getByRole("rowheader", { name: afterOnly.name, exact: true })).toHaveCount(0);

  const firstCells = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: first.name, exact: true }) }).getByRole("cell");
  const secondCells = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: second.name, exact: true }) }).getByRole("cell");
  await expect(firstCells.nth(0)).toContainText(/峰值分 88 分.*最佳时刻 18:30/);
  await expect(firstCells.nth(1)).toContainText(/峰值分 96 分.*最佳时刻 18:30/);
  await expect(firstCells.nth(0)).toContainText("窗口均分 68 分");
  await expect(secondCells.nth(0)).toContainText("窗口均分 —");
  const requestCount = requests.length;
  await outlook.getByRole("combobox", { name: "第 2 个对照地点" }).selectOption(second.id);
  await page.getByRole("group", { name: "晨昏窗口" }).getByRole("button", { name: /朝霞/ }).click();
  await expect(secondCells.nth(1)).toContainText("当前时段无有效评分");
  await expect(secondCells.nth(1)).not.toContainText(/\d+ 分/);
  await expect(firstCells.nth(0)).toContainText(/峰值分 0 分.*最佳时刻 —/);
  await expect(firstCells.nth(1)).toContainText(/峰值分 86 分.*最佳时刻 06:34/);
  expect(requests).toHaveLength(requestCount);

  await firstCells.nth(1).getByRole("button").click();
  await expect(page.getByRole("group", { name: "预测日期" }).getByRole("button", { name: /后日/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "晨昏窗口" }).getByRole("button", { name: /朝霞/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(new RegExp("night=" + after + "(?:&|$)"));
  await expect(page).toHaveURL(new RegExp("sourceId=" + first.id + "(?:&|$)"));
});


test("火烧云明日同分时明确呈现并列首位", async ({ page }) => {
  const { outlook, tomorrowButton } = await installOutlook(page, "tie");

  await expect(tomorrowButton).toContainText("2 点并列首位");
  await expect(tomorrowButton).toContainText("90 分");
  await expect(outlook).toContainText("共同 2 点 · 最高分后日较明日 +6 分");
});

test("火烧云过期来源和缓存缺失分别标明，取消共同点位差值", async ({ page }) => {
  const { outlook, tomorrowButton, afterButton, requests } = await installOutlook(page, "old-and-missing");

  await expect(tomorrowButton).toContainText("存在旧数据");
  await expect(tomorrowButton).not.toContainText("99 分");
  await expect(afterButton).toContainText("快照暂缺");
  await expect(afterButton).toContainText("有效 —");
  await expect(outlook).toContainText("共同点位最高分差 —");
  expect(requests.some((url) => url.searchParams.has("refresh"))).toBe(false);
});

test("两日图览保留仅单日有分的火烧云点，支持按名搜索与键盘退出", async ({page}) => {
  const {afterButton} = await installOutlook(page, "partial");
  await expect(afterButton).toContainText(afterOnly.name);
  await page.getByRole("button",{name:"两日图览"}).click();
  const dialog = page.getByRole("dialog", {name:"明后日多地点对比"});
  await expect(dialog.locator(".fg-facts strong")).toHaveText("99");
  await expect(dialog.locator(".fg-stats b")).toHaveText(["3","2"]);
  await dialog.getByRole("searchbox").fill(tomorrowOnly.name);
  await dialog.locator(".fg-row").first().click();
  await dialog.getByRole("group",{name:"选择日期"}).getByRole("button",{name:/后天/}).click();
  await expect(dialog.locator("h2")).toHaveText(tomorrowOnly.name);
  await expect(dialog.locator(".fg-facts strong")).toHaveText("—");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button",{name:"两日图览"})).toBeFocused();
});

test("窄屏从长列表选点后立即切换日期，导航、时段和选中地点仍可见", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installOutlook(page, "partial");
  await page.getByRole("button", { name: "两日图览" }).click();
  const dialog = page.getByRole("dialog", { name: "明后日多地点对比" });
  const target = dialog.locator(".fg-row").last();
  const name = await target.locator(".fg-site").evaluate(site => site.firstChild!.textContent!);
  await target.scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("navigation")).toBeInViewport();
  const later = dialog.getByRole("group", { name: "选择日期" }).getByRole("button", { name: /后天/ });
  await expect(later).toBeInViewport();
  await target.click();
  await later.click();
  await expect(dialog.locator("h2")).toHaveText(name);
  await expect(dialog.locator("h2")).toBeInViewport();
});

test("两日图览不把火烧云旧值和缺槽展示为有效分数", async ({page}) => {
  await installOutlook(page, "old-and-missing");
  await page.getByRole("button",{name:"两日图览"}).click();
  const dialog = page.getByRole("dialog", {name:"明后日多地点对比"});
  await expect(dialog.locator(".fg-note")).toHaveText("旧数据不参与对比");
  await expect(dialog.locator(".fg-number")).toHaveCount(0);
  await dialog.getByRole("group",{name:"选择日期"}).getByRole("button",{name:/后天/}).click();
  await expect(dialog.locator(".fg-note")).toHaveText("暂无该日快照");
  await expect(dialog.locator("summary")).toContainText("时间未知");
});

test("火烧云图览区分两日采集时间和局部搜索，零分参与交集", async ({page}) => {
  const { now, afterButton } = await installOutlook(page, "different-times");
  await expect(afterButton).toContainText(afterOnly.name);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button",{name:"两日图览"}).click();
  const dialog = page.getByRole("dialog",{name:"明后日多地点对比"});
  const format = new Intl.DateTimeFormat("zh-CN", {
    timeZone:"Asia/Shanghai", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hourCycle:"h23",
  });
  await dialog.locator("summary").click();
  await expect(dialog.locator(".fg-time").first()).toContainText(format.format(now));
  await expect(dialog.locator(".fg-time").last()).toContainText(format.format(now.getTime() - 600_000));
  await dialog.getByRole("button",{name:"朝霞",exact:true}).click();
  await expect(dialog.locator(".fg-stats b")).toHaveText(["3","1"]);
  await dialog.getByRole("searchbox").fill(first.name);
  const firstRow = dialog.locator(".fg-row").first();
  await expect(firstRow.locator(".fg-track span").first()).toHaveCSS("animation-name","none");
  await expect(firstRow).not.toContainText("最高");
  await firstRow.click();
  await expect(dialog.locator(".fg-facts strong")).toHaveText("0");
});

test("火烧云图览一新一旧时只显示新数据，旧时间单独标记", async ({page}) => {
  const { afterButton } = await installOutlook(page,"old-and-fresh");
  await expect(afterButton).toContainText(afterOnly.name);
  await page.getByRole("button",{name:"两日图览"}).click();
  const dialog = page.getByRole("dialog",{name:"明后日多地点对比"});
  await expect(dialog.locator(".fg-stats b")).toHaveText(["0","0"]);
  await expect(dialog.locator("summary")).toContainText("旧");
  await dialog.getByRole("group",{name:"选择日期"}).getByRole("button",{name:/后天/}).click();
  await expect(dialog.locator(".fg-stats b")).toHaveText(["3","0"]);
  await expect(dialog.locator(".fg-facts strong")).toHaveText("100");
  await expect(dialog.locator("summary")).not.toContainText("旧");
});
