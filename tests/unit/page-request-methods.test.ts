import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "@/proxy";

const origin = "https://example.test";

describe("read-only page routes", () => {
  it.each(["/", "/fireglow", "/cloudsea", "/integration-plan", "/planner", "/sites", "/stargazing-finder-dark", "/viirs", "/unknown/nested-page"])("rejects POST to %s without invoking the page renderer", (path) => {
    expect(unstable_doesMiddlewareMatch({ config, url: path })).toBe(true);
    const response = proxy(new NextRequest(`${origin}${path}`, { method: "POST" }));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each(["GET", "HEAD"])("passes normal %s page requests through to Next.js", (method) => {
    const response = proxy(new NextRequest(`${origin}/fireglow`, { method }));
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it.each(["/api", "/api/forecast", "/healthz", "/robots.txt", "/sitemap.xml", "/llms.txt", "/images/logo.png", "/_next/static/app.js"])("lets the existing handler own %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
  });
});
