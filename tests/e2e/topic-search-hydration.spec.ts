import { expect, test } from "./offline-test.js";

for (const topic of [
  { path: "/cloudsea", query: "龙王", name: "安吉龙王山", canonicalId: "cloudsea:cs-longwangshan" },
  { path: "/fireglow", query: "阿里", name: "阿里暗夜公园", canonicalId: "observing:finder-001-location" },
] as const) {
  test(`${topic.path} blocks pre-hydration search then preserves a real directory selection`, async ({ page, context }, info) => {
    test.skip(!["mobile", "webkit-mobile"].includes(info.project.name), "移动专题搜索接管回归");
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return route.abort("blockedbyclient");
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "offline fixture" } });
      return route.continue();
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/_next/static/**/*.js*", async (route) => { await gate; await route.continue(); });
    try {
      await page.goto(topic.path, { waitUntil: "commit" });
      const search = page.getByRole("searchbox", { name: "搜索目录摄影点位" });
      await expect(search).toBeDisabled();
      await expect(page.getByRole("button", { name: "在地图定位我的位置" })).toBeDisabled();
      release();
      await expect(search).toBeEnabled();
      await search.fill(topic.query);
      await page.getByRole("option", { name: topic.name }).click();
      await expect(search).toHaveValue(topic.name);
      await expect.poll(() => new URL(page.url()).searchParams.get("canonicalId")).toBe(topic.canonicalId);
    } finally { release(); }
  });
}
