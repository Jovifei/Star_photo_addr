import { expect, test } from "./offline-test.js";

for (const path of ["/", "/?view=light-pollution&panel=sites"]) {
  test(`${path} delays search until hydration and preserves the selected location`, async ({ page, context }, info) => {
    test.skip(!["mobile", "webkit-mobile"].includes(info.project.name), "移动首页搜索接管回归");
    const queries: string[] = [];
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) return route.abort("blockedbyclient");
      if (url.pathname === "/api/geocode") {
        queries.push(url.searchParams.get("q") ?? "");
        return route.fulfill({ json: { results: [{ id: 123, name: "测试山峰", latitude: 30.1234, longitude: 120.5678, country: "中国" }] } });
      }
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "offline fixture" } });
      return route.continue();
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/_next/static/**/*.js*", async (route) => { await gate; await route.continue(); });
    try {
      await page.goto(path, { waitUntil: "commit" });
      const search = page.getByRole("combobox", { name: "搜索地点、城市或观测点" });
      await expect(search).toBeDisabled();
      release();
      await expect(search).toBeEnabled();
      await search.fill("测试山峰");
      await page.locator(".suggestions li").filter({ hasText: "测试山峰" }).click();
      await expect(search).toHaveValue("测试山峰");
      await expect.poll(() => queries).toContain("测试山峰");
      await expect(page.getByTestId("mobile-data-sheet").locator(".mobile-data-sheet-location")).toHaveText("测试山峰");
      const link = page.getByRole("navigation", { name: "页面导航" }).getByRole("link", { name: /^火烧云/ });
      await expect.poll(async () => {
        const href = await link.getAttribute("href");
        const params = new URL(href ?? "", "http://127.0.0.1").searchParams;
        return [params.get("lat"), params.get("lng"), params.get("name")].join("|");
      }).toBe("30.1234|120.5678|测试山峰");
    } finally { release(); }
  });
}
