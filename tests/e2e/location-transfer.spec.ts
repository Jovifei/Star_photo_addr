import { expect, test } from "./offline-test.js";
import { replyToColdTopicCache } from "./cold-topic-cache.js";
import { expandMobileDataSheet } from "./mobile-data-sheet.js";

for (const view of ["", "view=light-pollution&panel=sites&"]) {
  test(`home ${view} starts the shared point without loading a nationwide basemap`, async ({ page }) => {
    const basemapZooms: number[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      const tile = url.pathname.match(/^\/(\d+)\/\d+\/\d+\.png$/);
      if (url.hostname.endsWith("tile.openstreetmap.org") && tile) basemapZooms.push(Number(tile[1]));
    });
    await page.goto(`/?${view}lat=30.1755988&lng=118.899697&name=临安太子尖&model=gfs`);
    const map = page.locator(".leaflet-container[data-map-center]");
    await expect(map).toHaveAttribute("data-map-zoom", "8");
    await expect.poll(async () => {
      const [lat, lng] = (await map.getAttribute("data-map-center"))!.split(",").map(Number);
      return Math.abs(lat - 30.1755988) + Math.abs(lng - 118.899697);
    }).toBeLessThan(0.001);
    expect(basemapZooms).toContain(8);
    expect(basemapZooms.every(zoom => zoom === 8)).toBe(true);
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
    await expect(map).toHaveAttribute("data-map-zoom", "7");
  });
}

for (const topic of [
  { path: "/fireglow", group: "晨昏窗口" },
  { path: "/cloudsea", group: "云海时段选择" },
] as const) {
  test(`${topic.path} restores the shared point on the map once and preserves later user zoom`, async ({ page }) => {
    const basemapZooms: number[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      const tile = url.pathname.match(/^\/(\d+)\/\d+\/\d+\.png$/);
      if (url.hostname.endsWith("tile.openstreetmap.org") && tile) basemapZooms.push(Number(tile[1]));
    });
    await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
    await page.goto(`${topic.path}?lat=30.1755988&lng=118.899697&name=临安太子尖&model=gfs`);
    const map = page.locator(".leaflet-container[data-map-center]");
    await expect(map).toHaveAttribute("data-map-zoom", "8");
    await expect.poll(async () => {
      const center = (await map.getAttribute("data-map-center"))!.split(",").map(Number);
      return Math.abs(center[0] - 30.1755988) + Math.abs(center[1] - 118.899697);
    }).toBeLessThan(0.001);
    expect(basemapZooms).toContain(8);
    expect(basemapZooms.every(zoom => zoom === 8)).toBe(true);
    await page.getByRole("button", { name: "Zoom out", exact: true }).click();
    await expect(map).toHaveAttribute("data-map-zoom", "7");
    const phase = page.getByRole("group", { name: topic.group }).getByRole("button").last();
    await phase.click();
    await expect(phase).toHaveAttribute("aria-pressed", "true");
    await expect(map).toHaveAttribute("data-map-zoom", "7");
  });
}

for (const topic of [
  { path: "/fireglow", phase: "morning", label: "朝霞", group: "晨昏窗口" },
  { path: "/cloudsea", phase: "evening", label: "傍晚云海", group: "云海时段选择" },
] as const) {
  test(`${topic.path} server renders real controls and preserves the shared phase during hydration`, async ({ page }) => {
    await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const response = await page.goto(`${topic.path}?contextVersion=2&model=icon&phase=${topic.phase}`);
    expect(response?.status()).toBe(200);
    const html = await response!.text();
    expect(html).toContain(`aria-label="${topic.group}"`);
    expect(html).toContain(topic.label);
    const serverPhase = await page.evaluate(({ html, group, label }) => {
      const document = new DOMParser().parseFromString(html, "text/html");
      const controls = document.querySelector(`[role="group"][aria-label="${group}"]`);
      return Array.from(controls?.querySelectorAll("button") ?? [])
        .find(control => control.textContent?.trim() === label)?.getAttribute("aria-pressed");
    }, { html, group: topic.group, label: topic.label });
    expect(serverPhase).toBe("true");
    const button = page.getByRole("group", { name: topic.group }).getByRole("button", { name: topic.label });
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("main")).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}

for (const topic of [
  { path: "/fireglow", group: "晨昏窗口", before: "朝霞", after: "晚霞", nav: "火烧云" },
  { path: "/cloudsea", group: "云海时段选择", before: "晨间云海", after: "傍晚云海", nav: "云海" },
] as const) {
  test(`${topic.path} accepts a same-route Next Link with a new query`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.assign(window, { __originalHistoryMethod: history.replaceState, __originalReplaceState: history.replaceState.bind(history), __sameRouteSentinel: false });
    });
    await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
    // Start at the normalized URL so the initial date publication cannot race the new query.
    const night = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const before = `${topic.path}?contextVersion=2&phase=morning&night=${night}&model=gfs&forecastTime=${night}T05%3A00`;
    const after = `${topic.path}?contextVersion=2&model=icon&phase=evening`;
    await page.goto(before);
    // Native history writes exercise Next routing only after client takeover and initial URL publication.
    await page.waitForFunction(() => history.replaceState !== (window as unknown as { __originalHistoryMethod: History["replaceState"] }).__originalHistoryMethod, undefined, { timeout: 15000 });
    await expect.poll(() => {
      const params = new URL(page.url()).searchParams;
      return params.has("night") && params.has("forecastTime") && params.get("model") === "gfs" && params.get("phase") === "morning";
    }).toBe(true);
    await page.evaluate(() => { (window as unknown as { __sameRouteSentinel: boolean }).__sameRouteSentinel = true; });
    const group = page.getByRole("group", { name: topic.group });
    await expect(group.getByRole("button", { name: topic.before })).toHaveAttribute("aria-pressed", "true");
    const link = page.getByRole("navigation", { name: "页面导航" }).getByRole("link", { name: new RegExp(`^${topic.nav}`) });
    await expect(link).toHaveAttribute("href", /model=gfs/);
    await expect(link).toHaveAttribute("href", /forecastTime=/);
    await page.evaluate(url => history.replaceState(null, "", url), after);
    await expect(link).toHaveAttribute("href", /model=icon/);
    await page.evaluate(url => {
      (window as unknown as { __originalReplaceState: typeof history.replaceState }).__originalReplaceState(null, "", url);
    }, before);
    await link.click();
    await expect(group.getByRole("button", { name: topic.after })).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => (window as unknown as { __sameRouteSentinel: boolean }).__sameRouteSentinel)).toBe(true);
  });

  test(`${topic.path} advances the forecast day after Shanghai midnight`, async ({ page }) => {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const next = new Date(`${date}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const nextDate = next.toISOString().slice(0, 10);
    await page.clock.install({ time: new Date(`${date}T15:59:30Z`) });
    const requestedDates: string[] = [];
    await page.route("**/api/**", route => {
      const url = new URL(route.request().url());
      if (url.pathname === `/api${topic.path}/snapshot`) requestedDates.push(url.searchParams.get("date") ?? "");
      return route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } });
    });
    await page.goto(topic.path);
    await expect.poll(() => requestedDates).toContain(date);
    await page.clock.fastForward(70_000);
    await expect.poll(() => requestedDates).toContain(nextDate);
  });
}

test("only the relevant Niubeishan transfer reports a coordinate conflict and keeps the selected coordinate", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
  await page.goto("/fireglow?contextVersion=2&lat=29.782&lng=102.582&name=雅安牛背山&sourceScope=observing&sourceId=finder-147-location&night=2026-10-08");
  await expect(page.getByTestId("location-transfer-conflict")).toHaveCount(0);
  const cloudsea = page.getByRole("link", { name: /^云海/ });
  await expect(cloudsea).toHaveAttribute("href", /lat=29.782.*lng=102.582/);
  await cloudsea.click();
  await expect(page.getByTestId("location-transfer-conflict")).toContainText("未自动合并");
  const outgoing = new URL(await page.getByRole("link", { name: /^今夜观测/ }).getAttribute("href") ?? "", "http://localhost");
  expect(outgoing.searchParams.get("lat")).toBe("29.782");
  expect(outgoing.searchParams.get("lng")).toBe("102.582");
  expect(outgoing.searchParams.get("night")).toBe("2026-10-08");
});
test("an unrelated custom coordinate does not show catalogue conflicts", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
  await page.goto("/cloudsea?contextVersion=2&lat=31.2&lng=121.5&name=自定义点位");
  await expect(page.getByRole("link", { name: /^火烧云/ })).toHaveAttribute("href", /lat=31.2/);
  await expect(page.getByTestId("location-transfer-conflict")).toHaveCount(0);
});

test("an unsupported incoming date remains in peer links until a topic date is explicitly chosen", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
  await page.goto("/fireglow?contextVersion=2&lat=31.2&lng=121.5&name=自定义点位&night=2030-01-02");
  await expect(page.getByRole("link", { name: /^云海/ })).toHaveAttribute("href", /night=2030-01-02/);
  await expect(page.getByText(/跨入口保留原日期/)).toBeVisible();
  await page.getByRole("group", { name: "预测日期" }).getByRole("button", { name: /明日/ }).click();
  await expect(page.getByRole("link", { name: /^云海/ })).not.toHaveAttribute("href", /night=2030-01-02/);
  await expect(page.getByText(/跨入口保留原日期/)).toHaveCount(0);
});

test("a home round-trip retains the source scope and source ID when the selected coordinates still match", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
  await page.goto("/?contextVersion=2&lat=29.782&lng=102.582&name=雅安牛背山&sourceScope=observing&sourceId=finder-147-location&canonicalId=observing%3Afinder-147-location&night=2026-10-08&phase=morning&forecastTime=2026-10-08T05%3A00");
  const fireglow = page.getByRole("link", { name: /^火烧云/ });
  await expect(fireglow).toHaveAttribute("href", /lat=29.782.*lng=102.582/);
  await expect(fireglow).toHaveAttribute("href", /sourceScope=observing.*sourceId=finder-147-location/);
  await expect(fireglow).toHaveAttribute("href", /canonicalId=observing%3Afinder-147-location/);
  await expect(fireglow).toHaveAttribute("href", /night=2026-10-08/);
  await expect(fireglow).toHaveAttribute("href", /phase=morning/);
});

test("a versioned unsupported home date is retained without substituting today's forecast context", async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 502, json: { error: "fixture: no supplier request" } }));
  await page.goto("/?contextVersion=2&lat=31.2&lng=121.5&name=自定义点位&night=2030-01-02&forecastTime=2030-01-02T20%3A00");
  const fireglow = page.getByRole("link", { name: /^火烧云/ });
  await expect(fireglow).toHaveAttribute("href", /lat=31.2.*lng=121.5/);
  await expect(fireglow).toHaveAttribute("href", /night=2030-01-02/);
  await expect(fireglow).toHaveAttribute("href", /forecastTime=2030-01-02T20%3A00/);
});

test("selected model survives both topic requests and the home return link", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/**", route => {
    requests.push(route.request().url());
    return route.fulfill({ status: 502, json: { error: "fixture no supplier" } });
  });
  await page.goto("/fireglow?contextVersion=2&lat=31.2&lng=121.5&model=gfs");
  await expect.poll(() => requests.filter(url => url.includes("/api/fireglow/snapshot")).length).toBeGreaterThan(0);
  expect(requests.filter(url => url.includes("/api/fireglow/snapshot")).every(url => new URL(url).searchParams.get("model") === "gfs")).toBe(true);
  await expect(page.getByRole("link", { name: /^云海/ })).toHaveAttribute("href", /model=gfs/);
  await page.getByRole("link", { name: /^云海/ }).click();
  await expect.poll(() => requests.filter(url => url.includes("/api/cloudsea/snapshot")).length).toBeGreaterThan(0);
  expect(requests.filter(url => url.includes("/api/cloudsea/snapshot")).every(url => new URL(url).searchParams.get("model") === "gfs")).toBe(true);
  await expect(page.getByRole("link", { name: /^今夜观测/ })).toHaveAttribute("href", /model=gfs/);
});

test("browser Back retains the observation layer changed before entering a topic", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop shows the map layer controls directly");
  await page.goto("/?lat=30.1755988&lng=118.899697&name=临安太子尖&model=gfs");
  const satellite = page.locator('button[data-layer="satellite-cloud"]');
  const topic = page.getByRole("link", { name: /^火烧云/ });
  await expect(topic).toHaveAttribute("href", /model=gfs/);
  await satellite.click();
  await expect(satellite).toHaveAttribute("aria-pressed", "true");
  expect(new URL(page.url()).searchParams.has("overlay")).toBe(false);

  await topic.click();
  await expect(page).toHaveURL(/\/fireglow\?/);
  await expect(page.getByRole("link", { name: /^今夜观测/ })).toHaveAttribute("href", /overlay=satellite-cloud/);
  await page.goBack();
  await expect(page).toHaveURL(/\/\?lat=/);
  await expect(satellite).toHaveAttribute("aria-pressed", "true");
  await expect(topic).toHaveAttribute("href", /model=gfs/);
});

test("cloudsea stops retries and later dates on provider cooldown", async ({ page }, testInfo) => {
  let calls = 0;
  await page.route("**/api/cloudsea/snapshot**", route => {
    const cached = replyToColdTopicCache(route);
    if (cached) return cached;
    calls += 1;
    return route.fulfill({ status: 429, headers: { "Retry-After": "600" }, json: { error: "fixture provider cooldown" } });
  });
  await page.goto("/cloudsea");
  if (testInfo.project.name === "mobile") await expandMobileDataSheet(page);
  const evidence = testInfo.project.name === "mobile"
    ? page.getByTestId("mobile-data-sheet").getByRole("status")
    : page.getByTestId("cloudsea-evidence-status");
  await expect(evidence).toContainText("fixture provider cooldown");
  await expect(evidence).toBeVisible();
  // The UI has processed the error; no timer-based retry is permitted.
  await page.waitForTimeout(700);
  expect(calls).toBe(1);
});
