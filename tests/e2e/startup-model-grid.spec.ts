import { expect, test } from "./offline-test.js";
import { readFileSync } from "node:fs";
import { installGeocodingMock, installNextApiMock, installOpenMeteoMock } from "./mock-open-meteo.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/open-meteo.json", import.meta.url), "utf8"));

test("a GFS deep link never starts a default-model map grid", async ({ page }) => {
  await page.addInitScript(() => { localStorage.clear(); sessionStorage.clear(); });
  await installNextApiMock(page, fixture);
  await installOpenMeteoMock(page, fixture);
  await installGeocodingMock(page);
  const gridModels: string[] = [];
  await page.route("**/api/forecast?**", route => {
    const params = new URL(route.request().url()).searchParams;
    const latitudes = (params.get("latitude") ?? "").split(",");
    if (latitudes.length > 1 && new Set(latitudes).size < latitudes.length) gridModels.push(params.get("model") ?? "missing");
    return route.fallback();
  });
  await page.goto("/?lat=30.1755988&lng=118.899697&name=临安太子尖&model=gfs&overlay=forecast-cloud");
  await expect(page.locator(".leaflet-container").first()).toBeVisible();
  await expect.poll(() => gridModels.length).toBeGreaterThan(0);
  expect([...new Set(gridModels)]).toEqual(["gfs"]);
});
