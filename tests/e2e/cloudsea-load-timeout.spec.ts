import { expect, test } from "./offline-test.js";

function shanghaiToday(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

// STAR-20261217-01：快照接口挂起时，页面必须有界结束加载并给出可重试的错误，
// 而不是永久停在骨架屏。
test("云海快照请求挂起时在时限后给出超时与重试，而不是永久骨架", async ({ page }) => {
  const today = shanghaiToday();
  const mobile = (page.viewportSize()?.width ?? 1440) < 500;
  await page.clock.install();
  let primaryAttempts = 0;
  await page.route("**/api/cloudsea/snapshot**", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    // Outlook reads for tomorrow/after are unrelated to the primary retry bound.
    if (params.get("date") === today && params.get("cache_only") !== "1") primaryAttempts += 1;
    // Never fulfil: the client timeout must abort this request.
  });
  await page.goto("/cloudsea");
  await expect(page.locator(".cloudsea-site-list")).toContainText("正在读取云海条件…");

  const sheet = page.getByTestId("mobile-data-sheet");
  const slowRetry = mobile
    ? sheet.getByRole("button", { name: "重试读取" })
    : page.locator(".cloudsea-site-list").getByRole("button", { name: "重试读取" });
  await page.clock.fastForward(9_000);
  if (mobile) {
    for (let step = 0; step < 2; step += 1) {
      if (await sheet.getAttribute("data-level") === "full") break;
      await sheet.getByRole("button", { name: "展开数据面板" }).click();
    }
  }
  await expect(slowRetry).toBeVisible();

  await page.clock.fastForward(13_000);
  await expect(page.locator("body")).toContainText("读取超时");
  const retry = mobile
    ? sheet.getByRole("button", { name: "重新获取数据" })
    : page.locator(".cloudsea-site-list").getByRole("button", { name: "重新获取数据" });
  await expect(retry).toBeVisible();
  // A timed-out date is not immediately retried: one bounded wait per date.
  expect(primaryAttempts).toBe(1);
});
