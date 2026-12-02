import { readFileSync } from "node:fs";
import { expect, test } from "./offline-test.js";
import { closeMobileMapPanel } from "./mobile-map-panel.js";
import { expandMobileDataSheet } from "./mobile-data-sheet.js";

const currentVersion = `v${(JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string }).version}`;
const [major, minor, patch] = currentVersion.slice(1).split(".").map(Number);
const previousPatchVersion = patch > 0 ? `v${major}.${minor}.${patch - 1}` : null;

function buildForecastResponse(requestUrl: string) {
  const url = new URL(requestUrl);
  const latitude = Number(url.searchParams.get("latitude") ?? 0);
  const longitude = Number(url.searchParams.get("longitude") ?? 0);
  const model = url.searchParams.get("model") ?? "icon";
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const start = Date.parse(`${date}T00:00:00Z`);
  const fetchedAt = new Date().toISOString();
  const hourly = Array.from({ length: 48 }, (_, index) => ({
    time: new Date(start + index * 3_600_000).toISOString().slice(0, 16),
    temperature: 12 + (index % 8),
    humidity: 62,
    dewPoint: 8,
    precipitationProbability: 0,
    precipitation: 0,
    weatherCode: 0,
    cloudCover: 18,
    cloudLow: 10,
    cloudMid: 8,
    cloudHigh: 12,
    visibility: 25_000,
    windSpeed: 2,
    windGust: 4,
  }));

  return {
    locations: [
      {
        locationId: `e2e-${latitude.toFixed(5)}-${longitude.toFixed(5)}`,
        requestedLatitude: latitude,
        requestedLongitude: longitude,
        modelLatitude: latitude,
        modelLongitude: longitude,
        modelElevation: 0,
        timezone: "Asia/Shanghai",
        utcOffsetSeconds: 28_800,
        fetchedAt,
        metadata: {
          source: "E2E",
          model,
          fetchedAt,
          stale: false,
          units: {
            cloudCover: "%",
            precipitation: "mm",
            windSpeed: "m/s",
            windDirection: "°",
          },
        },
        hourly,
      },
    ],
    metadata: {
      source: "E2E",
      model,
      fetchedAt,
      sourceFetchedAt: fetchedAt,
      providerRunAt: null,
      stale: false,
      units: {
        cloudCover: "%",
        precipitation: "mm",
        windSpeed: "m/s",
        windDirection: "°",
      },
    },
  };
}

test(`version history shows ${currentVersion} and keeps recent releases`, async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.route("**/api/forecast?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildForecastResponse(route.request().url())),
    });
  });
  await page.goto("/");
  if (await page.evaluate(() => window.matchMedia("(max-width: 1199px)").matches)) {
    await expandMobileDataSheet(page);
  }
  await page.getByRole("button", { name: `查看版本更新记录 ${currentVersion}` }).click();
  const dialog = page.getByRole("dialog", { name: "版本更新记录" });
  const releases = dialog.locator(".changelog-release");
  await expect(releases.first()).toContainText(currentVersion);
  await expect(releases.first()).toContainText("当前版本");
  if (previousPatchVersion) {
    await expect(releases.nth(1)).toContainText(previousPatchVersion);
  }
  await expect(dialog).toContainText("v1.0.20");
  await expect(dialog).toContainText("v1.0.19");
  await expect(dialog).toContainText("v1.0.18");
});

test("sites compatibility route preserves context and opens the dark-sky site panel", async ({
  page,
  request,
}) => {
  const response = await request.get(
    "/sites?lat=30.1234&lng=120.5678&name=%E4%B8%9C%E7%99%BD%E5%B1%B1&" +
      "elevation=1188&model=gfs&overlay=forecast-cloud",
    { maxRedirects: 0 },
  );

  expect([307, 308]).toContain(response.status());
  const location = response.headers().location;
  expect(location).toBeTruthy();

  const target = new URL(location!, "http://127.0.0.1:3100");
  expect(target.pathname).toBe("/");
  expect(target.searchParams.get("lat")).toBe("30.1234");
  expect(target.searchParams.get("lng")).toBe("120.5678");
  expect(target.searchParams.get("name")).toBe("东白山");
  expect(target.searchParams.get("elevation")).toBe("1188");
  expect(target.searchParams.get("model")).toBe("gfs");
  expect(target.searchParams.get("overlay")).toBe("forecast-cloud");
  expect(target.searchParams.get("view")).toBe("light-pollution");
  expect(target.searchParams.get("panel")).toBe("sites");

  await page.goto("/?view=light-pollution&panel=sites");
  await expect(page.getByTestId("workspace-shell")).toBeVisible();
  await expect(page.locator(".nav-tabs .nav-tab")).toHaveText([
    "今夜观测天气与窗口",
    "暗夜选址长期暗空",
    "火烧云晨晚霞窗口",
    "云海云顶与日出",
  ]);
  await expect(
    page.getByRole("navigation", { name: "页面导航" }).locator("a.nav-tab", { hasText: "暗夜选址" }),
  ).toHaveAttribute("aria-current", "page");
});

test("legacy light-pollution entry points preserve bookmark context", async ({
  request,
}) => {
  for (const path of ["/viirs", "/stargazing-finder-dark"]) {
    const response = await request.get(
      `${path}?lat=29.447&lng=118.579&name=%E5%BC%80%E5%8C%96%E6%9A%97%E5%A4%9C%E7%82%B9&` +
        "elevation=980&model=aifs&overlay=night-lights",
      { maxRedirects: 0 },
    );

    expect([307, 308]).toContain(response.status());
    const location = response.headers().location;
    expect(location).toBeTruthy();
    const target = new URL(location!, "http://127.0.0.1:3100");
    expect(target.pathname).toBe("/");
    expect(target.searchParams.get("lat")).toBe("29.447");
    expect(target.searchParams.get("lng")).toBe("118.579");
    expect(target.searchParams.get("name")).toBe("开化暗夜点");
    expect(target.searchParams.get("elevation")).toBe("980");
    expect(target.searchParams.get("model")).toBe("aifs");
    expect(target.searchParams.get("overlay")).toBe("night-lights");
    expect(target.searchParams.get("view")).toBe("light-pollution");
    expect(target.searchParams.has("panel")).toBe(false);
  }
});

test("historical home links are normalized without re-running the bridge", async ({
  page,
}, info) => {
  let selectedLocationRequests = 0;
  await page.route("**/api/forecast?**", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (
      requestUrl.searchParams.get("model") === "gfs" &&
      requestUrl.searchParams.get("latitude") === "30.1234" &&
      requestUrl.searchParams.get("longitude") === "120.5678"
    ) {
      selectedLocationRequests += 1;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildForecastResponse(route.request().url())),
    });
  });

  await page.goto(
    "/?lat=30.1234&lng=120.5678&name=%E4%B8%9C%E7%99%BD%E5%B1%B1&" +
      "night=2000-01-01&forecastTime=2000-01-01T22%3A00&model=gfs",
  );

  await expect.poll(() => {
    const target = new URL(page.url());
    return `${target.searchParams.has("night")}|${target.searchParams.has("forecastTime")}`;
  }).toBe("false|false");
  const mobile = info.project.name === "mobile";
  if (mobile) await expandMobileDataSheet(page);
  await expect(page.getByTestId(mobile ? "mobile-data-sheet" : "workspace-inspector").getByTestId("observation-reason-card")).toBeVisible();
  await expect.poll(() => selectedLocationRequests).toBe(1);
});

test("source disclosure keeps the current observation context when opening dark-sky site selection", async ({
  page,
}) => {
  await page.route("**/api/forecast?**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(buildForecastResponse(route.request().url())),
    });
  });

  await page.goto(
    "/?lat=30.1234&lng=120.5678&name=%E4%B8%9C%E7%99%BD%E5%B1%B1&" +
      "elevation=1188&model=gfs&overlay=forecast-cloud",
  );
  const mobile = await page.evaluate(() => window.matchMedia("(max-width: 1199px)").matches);
  if (mobile) {
    await expandMobileDataSheet(page);
  }
  await expect(page.getByTestId(mobile ? "mobile-data-sheet" : "workspace-inspector").getByTestId("observation-reason-card")).toBeVisible();
  if (await page.getByTestId("mobile-map-panel-drawer").count() &&
      await page.getByTestId("mobile-map-panel-drawer").getAttribute("aria-hidden") === "false") {
    await closeMobileMapPanel(page);
  }
  const sourceArea = mobile ? page.getByTestId("mobile-data-sheet") : page.getByRole("banner");
  await sourceArea.getByRole("button", { name: "数据依据与局限" }).click();
  const dialog = page.getByRole("dialog", { name: "数据依据与局限" });
  const recommendationLink = dialog.getByRole("link", {
    name: "暗夜选址",
  });

  await expect.poll(async () => {
    const href = await recommendationLink.getAttribute("href");
    if (!href) return "";
    const target = new URL(href, "http://127.0.0.1:3100");
    return [
      target.pathname,
      target.searchParams.get("lat"),
      target.searchParams.get("lng"),
      target.searchParams.get("name"),
      target.searchParams.get("elevation"),
      target.searchParams.get("model"),
      target.searchParams.get("overlay"),
    ].join("|");
  }).toBe("/sites|30.1234|120.5678|东白山|1188|gfs|forecast-cloud");

  await recommendationLink.click();
  await expect(page).toHaveURL(/panel=sites/);
  const finalUrl = new URL(page.url());
  expect(finalUrl.searchParams.get("lat")).toBe("30.1234");
  expect(finalUrl.searchParams.get("lng")).toBe("120.5678");
  expect(finalUrl.searchParams.get("name")).toBe("东白山");
  expect(finalUrl.searchParams.get("model")).toBe("gfs");
  expect(finalUrl.searchParams.get("view")).toBe("light-pollution");
  await expect(
    page.getByRole("navigation", { name: "页面导航" }).locator("a.nav-tab", { hasText: "暗夜选址" }),
  ).toHaveAttribute("aria-current", "page");
});

test.describe("mobile product header", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("keeps data-source disclosure reachable without crowding the navigation", async ({
    page,
  }) => {
    await page.goto("/");
    await expandMobileDataSheet(page);
    const sourceButton = page.getByRole("button", { name: "数据依据与局限" });
    await expect(sourceButton).toBeVisible();
    await expect(page.getByRole("navigation", { name: "页面导航" })).toBeVisible();

    await sourceButton.click();
    await expect(
      page.getByRole("dialog", { name: "数据依据与局限" }),
    ).toBeVisible();
  });
});

test("first paint does not prefetch other workspaces before a user navigates", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "cold navigation is measured on mobile");
  const backgroundRoutes: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (["/sites", "/fireglow", "/cloudsea"].includes(url.pathname) && url.searchParams.has("_rsc")) {
      backgroundRoutes.push(url.pathname);
    }
  });
  await page.goto("/?lat=30.175599&lng=118.899697&name=太子尖&model=gfs");
  const nav = page.getByRole("navigation", { name: "页面导航" });
  await expect(nav.getByRole("link", { name: /今夜观测/ })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".map-canvas.leaflet-container")).toBeVisible();
  await expect(page.getByTestId("mobile-data-sheet")).toHaveAttribute("aria-label", "太子尖数据面板");
  expect(backgroundRoutes).toEqual([]);

  await nav.getByRole("link", { name: /火烧云/ }).click();
  await expect(page).toHaveURL(/\/fireglow\?/);
  await expect(page.locator(".fireglow-root")).toBeVisible();
});
