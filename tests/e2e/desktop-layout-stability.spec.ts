import { expect, test } from "./offline-test.js";
import { readFileSync } from "node:fs";
import { installGeocodingMock, installNextApiMock, installOpenMeteoMock } from "./mock-open-meteo.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/open-meteo.json", import.meta.url), "utf8"));
const point = "lat=30.1755988&lng=118.899697&name=临安太子尖&model=gfs&contextVersion=2";

test("desktop weather loading preserves timeline and summary text slots", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await installOpenMeteoMock(page, fixture);
  await installGeocodingMock(page);
  await installNextApiMock(page, fixture);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/**", async route => { await gate; await route.fallback(); });
  try {
    await page.goto(`/?${point}`, { waitUntil: "domcontentloaded" });
    const track = page.locator(".workspace-shell .cloud-track");
    await expect(track).toBeVisible();
    const before = await track.boundingBox();
    release();
    await expect(track.locator(".cloud-tick").first()).toBeVisible();
    await expect.poll(async () => Math.abs((await track.boundingBox())!.height - before!.height)).toBeLessThanOrEqual(1);
    // Long text must grow beyond the reserved slot rather than be clipped.
    const risk = page.locator(".context-inspector .decision-risk-text");
    await expect(risk).toBeVisible();
    const summaryRisk = await risk.evaluate(node => {
      const css = getComputedStyle(node);
      return { height: node.getBoundingClientRect().height, line: parseFloat(css.lineHeight), overflow: css.overflowY };
    });
    expect(summaryRisk.height).toBeGreaterThanOrEqual(summaryRisk.line * 3 - 1);
    expect(summaryRisk.overflow).not.toBe("hidden");
    await info.attach("timeline-loading-geometry", {
      body: JSON.stringify({ before, after: await track.boundingBox(), summaryRisk, url: page.url() }),
      contentType: "application/json",
    });
  } finally { release(); }
});

test("desktop catalog selection reserves its inspector before a failed snapshot", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/cloudsea/snapshot**", async route => {
    await gate;
    await route.fulfill({ status: 503, json: { error: "controlled unavailable snapshot" } });
  });
  try {
    await page.goto(`/cloudsea?${point}`, { waitUntil: "domcontentloaded" });
    const body = page.locator(".cloudsea-body");
    await expect(body).toHaveAttribute("data-inspector-open", "true");
    await expect(page.getByText("正在读取该点位云海快照，条件指数尚未确认。", { exact: true })).toBeVisible();
    const before = await body.evaluate(node => getComputedStyle(node).gridTemplateColumns);
    release();
    await expect(page.getByText("该点位暂无可用云海快照，条件指数未知。", { exact: true })).toBeVisible();
    expect(await body.evaluate(node => getComputedStyle(node).gridTemplateColumns)).toBe(before);
    await page.locator(".cloudsea-detail-pending [data-detail-close]").click();
    await expect(body).toHaveAttribute("data-inspector-open", "false");
  } finally { release(); }
});
