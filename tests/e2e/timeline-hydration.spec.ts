import { expect, test } from "./offline-test.js";
import { readFileSync } from "node:fs";
import { installGeocodingMock, installNextApiMock, installOpenMeteoMock } from "./mock-open-meteo.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/open-meteo.json", import.meta.url), "utf8"));

for (const [query, expanded] of [["view=light-pollution", false], ["overlay=night-lights", false], ["overlay=night-lights&view=combined", true]] as const) {
  test(`desktop initial ${query} respects the restored layer before scripts`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "Desktop rail geometry");
    await page.setViewportSize({ width: 1440, height: 1000 });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/_next/static/**/*.js*", async route => { await gate; await route.continue(); });
    const rail = page.locator(".map-stage > .cloud-timeline");
    try {
      await page.goto(`/?lat=30.1755988&lng=118.899697&name=临安太子尖&model=gfs&${query}`, { waitUntil: "commit" });
      await expect(rail).toHaveAttribute("aria-busy", "true");
      await expect(rail).toHaveClass(expanded ? /is-expanded/ : /is-collapsed/);
      release();
      await expect(page.locator(".leaflet-container")).toBeVisible();
      await expect(rail).toHaveAttribute("data-time-domain", expanded ? "forecast" : "reference");
      await expect(rail).toHaveClass(expanded ? /is-expanded/ : /is-collapsed/);
    } finally { release(); }
  });
}

for (const sites of [false, true]) {
  test(`desktop initial ${sites ? "sites" : "selected observing"} timeline reserves its final geometry before scripts`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "Desktop rail geometry");
    await page.setViewportSize({ width: 1440, height: 1000 });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/_next/static/**/*.js*", async route => { await gate; await route.continue(); });
    const rail = page.locator(".map-stage > .cloud-timeline");
    try {
      await page.goto(`/?lat=30.1755988&lng=118.899697&name=临安太子尖&model=gfs${sites ? "&view=light-pollution&panel=sites" : ""}`, { waitUntil: "commit" });
      await expect(page.getByTestId("basemap-preview")).toBeVisible();
      if (sites) await expect(rail).toHaveCount(0);
      else {
        await expect(rail).toHaveAttribute("aria-busy", "true");
        await expect(rail.getByRole("button")).toHaveCount(0);
        await expect.poll(async () => (await rail.boundingBox())?.height).toBeCloseTo(420, 0);
      }
      release();
      await expect(page.locator(".leaflet-container")).toBeVisible();
      if (sites) await expect(rail).toHaveCount(0);
      else {
        const close = rail.getByRole("button", { name: "收起逐小时预报", exact: true });
        await expect(close).toBeVisible();
        await expect.poll(async () => (await rail.boundingBox())?.height).toBeCloseTo(420, 0);
        await close.click();
        await expect(rail.getByRole("button", { name: "展开逐小时预报", exact: true })).toBeVisible();
      }
    } finally { release(); }
  });
}

test("desktop timeline exposes controls only when their first click can work", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The mobile map keeps this rail hidden");
  await page.setViewportSize({ width: 1440, height: 900 });
  await installOpenMeteoMock(page, fixture);
  await installGeocodingMock(page);
  await installNextApiMock(page, fixture);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/_next/static/**/*.js*", async route => { await gate; await route.continue(); });
  const rail = page.locator(".map-stage > .cloud-timeline");
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(rail).toHaveAttribute("aria-busy", "true");
    await expect(rail.getByRole("button")).toHaveCount(0);
    release();
    const toggle = rail.getByRole("button", { name: "展开逐小时预报", exact: true });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(rail.getByRole("button", { name: "收起逐小时预报", exact: true })).toHaveAttribute("aria-expanded", "true");
    await rail.getByRole("button", { name: "收起逐小时预报", exact: true }).click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  } finally { release(); }
});

test("desktop candidate date tabs become available with their first working click", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The desktop candidate tabs are rendered before scripts");
  let release!: () => void;
  const scripts = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/_next/static/**/*.js*", async (route) => { await scripts; await route.continue(); });
  const tabs = page.getByRole("tablist", { name: "7天日期切换" }).getByRole("tab");
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(tabs).toHaveCount(7);
    await expect(tabs.last()).toBeDisabled();
    release();
    await tabs.last().click();
    await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  } finally {
    release();
  }
});
