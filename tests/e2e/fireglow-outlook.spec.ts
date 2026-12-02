
import { expect, test, type Page } from "./offline-test.js";
import { readFileSync } from "node:fs";
import { FIRE_GLOW_FRESH_MS } from "../../src/lib/fireglowQuality";

const model = "icon";
const directory = JSON.parse(readFileSync(new URL("../../src/data/observingSites/catalog.json", import.meta.url), "utf8")) as {
  locations: Array<{ id: string; name: string }>;
};
const [first, second, tomorrowOnly, afterOnly] = directory.locations;
type Scenario = "partial" | "tie" | "old-and-missing";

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
    const expired = scenario === "old-and-missing" && date === tomorrow;
    const sourceFetchedAt = new Date(now.getTime() - (expired ? FIRE_GLOW_FRESH_MS + 1_000 : 0)).toISOString();
    const source = { provider: "Open-Meteo", dataset: "surface", model, sourceFetchedAt, providerRunAt: null, observedAt: null };
    return route.fulfill({ json: {
      date, model, generatedAt: now.toISOString(), source: "outlook test", stale: false,
      sites: Object.fromEntries(points.map(([site, score]) => [
        site.id, { morning: { score, peakTime: "06:34" }, evening: { score, peakTime: "18:30" } },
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
    outlook, tomorrow, after, requests,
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
