import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("the build does not register Server Actions while page POST is disabled", async () => {
  const raw = await readFile(".next/server/server-reference-manifest.json", "utf8");
  const manifest = JSON.parse(raw) as { node: Record<string, unknown>; edge: Record<string, unknown> };
  expect(Object.keys(manifest.node).length + Object.keys(manifest.edge).length).toBe(0);
});

test("standalone serves read-only pages and rejects POST before rendering them", async ({ request }) => {
  for (const path of ["/", "/fireglow", "/cloudsea", "/integration-plan", "/planner", "/sites", "/stargazing-finder-dark", "/viirs", "/unknown/nested-page"]) {
    const response = await request.post(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(405);
    expect(response.headers()["allow"], path).toBe("GET, HEAD");
    expect(await response.text(), path).toBe("");
  }

  const home = await request.get("/");
  expect(home.ok()).toBe(true);
  expect(home.headers()["strict-transport-security"]).toContain("max-age=");
  expect(home.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(await home.text()).toContain("逐星");
  expect((await request.head("/")).ok()).toBe(true);
  expect((await request.get("/fireglow?from=page-method-check")).ok()).toBe(true);
  expect((await request.get("/unknown/nested-page")).status()).toBe(404);
  expect((await request.get("/healthz")).ok()).toBe(true);

  const llms = await request.get("/llms.txt");
  expect(llms.ok()).toBe(true);
  expect(llms.headers()["content-type"]).toMatch(/^text\/plain\b/);
  expect(await llms.text()).toContain("# 逐星 PERSEIDS OBSERVATORY");
});
