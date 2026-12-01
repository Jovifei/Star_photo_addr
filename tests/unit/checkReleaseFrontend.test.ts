import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const { checkReleaseFrontend } = await import("../../scripts/check-release-frontend.mjs");
const tempRoot = resolve(tmpdir());
const root = mkdtempSync(join(tempRoot, "star-release-check-"));
const appDir = join(root, ".next", "server", "app");
const assets = { "static/chunks/current.js": "current build JS", "static/chunks/current.css": "current build CSS", "static/chunks/extra.css": "extra build CSS" };
for (const [path, body] of Object.entries(assets)) {
  const file = join(root, ".next", path);
  mkdirSync(join(root, ".next", "static", "chunks"), { recursive: true });
  writeFileSync(file, body);
}
for (const page of ["page", "fireglow/page", "cloudsea/page"]) {
  const directory = join(appDir, page);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "build-manifest.json"), JSON.stringify({ rootMainFiles: ["static/chunks/current.js"], polyfillFiles: [] }));
  const layout = "[project]/src/app/layout";
  const route = `[project]/src/app/${page}`;
  const manifest = { entryCSSFiles: { [layout]: [], [route]: [{ path: "static/chunks/current.css", inlined: true }] },
    entryJSFiles: { [layout]: [], [route]: ["static/chunks/current.js"] } };
  writeFileSync(join(appDir, `${page}_client-reference-manifest.js`),
    `globalThis.__RSC_MANIFEST = {};\nglobalThis.__RSC_MANIFEST[${JSON.stringify(`/${page}`)}] = ${JSON.stringify(manifest)};\n`);
}

afterEach(() => vi.unstubAllGlobals());
afterAll(() => {
  if (!resolve(root).startsWith(`${tempRoot}\\`) && !resolve(root).startsWith(`${tempRoot}/`)) throw new Error("Unexpected test path");
  rmSync(root, { recursive: true });
});

describe("release frontend check", () => {
  function mockFetch(options: { omitCurrent?: boolean; alteredAsset?: boolean; inline?: boolean; inlineTampered?: boolean; inlineMissing?: boolean; traversal?: boolean; fakeTags?: boolean; html?: string } = {}) {
    vi.stubGlobal("fetch", async (value: URL) => {
      const path = value.pathname;
      if (path.startsWith("/_next/")) {
        const name = path.slice("/_next/".length) as keyof typeof assets;
        return new Response(options.alteredAsset && name.endsWith(".js") ? "old build JS" : assets[name], { status: 200 });
      }
      if (options.html !== undefined) return new Response(options.html, { status: 200 });
      const script = options.omitCurrent ? "old.js" : "current.js";
      const second = options.inlineMissing ? "missing.css" : options.traversal ? "../escape.css" : "extra.css";
      const inline = `<style data-precedence="next" data-href="/_next/static/chunks/current.css /_next/static/chunks/${second}">${assets["static/chunks/current.css"]}${options.inlineTampered ? "forged" : assets["static/chunks/extra.css"]}</style>`;
      const stylesheet = options.inline ? inline + (options.inlineTampered ? '<link href="/_next/static/chunks/current.css">' : "")
        : options.fakeTags ? `<script>const fake = "<link href='/_next/static/chunks/current.css'>"</script><link data-other=" href='/_next/static/chunks/current.css'"><div data-href="/_next/static/chunks/current.css"></div>`
          : '<link rel="stylesheet" href="/_next/static/chunks/current.css">';
      return new Response(`<script nonce="different-each-request" src="/_next/static/chunks/${script}"></script>${stylesheet}`, { status: 200 });
    });
  }

  it("matches each dynamic page against its build manifest and asset bytes", async () => {
    mockFetch();
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).resolves.toBeUndefined();
  });

  it("rejects HTML missing the current build script", async () => {
    mockFetch({ omitCurrent: true });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow("absent from HTML");
  });

  it("rejects an old asset served under the current path", async () => {
    mockFetch({ alteredAsset: true });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow("differs from the packaged build");
  });

  it("checks concatenated inline CSS against each packaged file in order", async () => {
    mockFetch({ inline: true });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).resolves.toBeUndefined();
  });

  it("rejects missing inline CSS files", async () => {
    mockFetch({ inline: true, inlineMissing: true });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow();
  });

  it("rejects tampered inline CSS even when the expected stylesheet is also linked", async () => {
    mockFetch({ inline: true, inlineTampered: true });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow("inline CSS differs");
  });

  it("rejects inline CSS paths that escape the static tree", async () => {
    mockFetch({ inline: true, traversal: true });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow("invalid inline CSS path");
  });

  it("does not count data-href or a link inside a script as a stylesheet", async () => {
    mockFetch({ fakeTags: true });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow("absent from HTML");
  });

  const script = '<script src="/_next/static/chunks/current.js"></script>';
  const css = '<link rel="stylesheet" href="/_next/static/chunks/current.css">';
  it.each([
    ["CSS preload", `${script}<link rel="preload" as="style" href="/_next/static/chunks/current.css">`],
    ["JS link", `<link rel="preload" as="script" href="/_next/static/chunks/current.js">${css}`],
    ["nested template CSS", `${script}<template><template>${css}</template></template>`],
    ["nested template script", `<template><template>${script}</template></template>${css}`],
    ["noscript", `${script}<noscript>${css}</noscript>`],
    ["disabled stylesheet", `${script}<link rel="stylesheet" disabled href="/_next/static/chunks/current.css">`],
    ["alternate stylesheet", `${script}<link rel="alternate stylesheet" title="备用" href="/_next/static/chunks/current.css">`],
    ["non CSS type", `${script}<link rel="stylesheet" type="application/json" href="/_next/static/chunks/current.css">`],
    ["print media", `${script}<link rel="stylesheet" media="print" href="/_next/static/chunks/current.css">`],
    ["non JS script", `<script type="application/json" src="/_next/static/chunks/current.js"></script>${css}`],
  ])("rejects %s as an active build resource", async (_name, html) => {
    mockFetch({ html });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow("absent from HTML");
  });

  it.each(['disabled', 'type="application/json"', 'media="print"'])("rejects invalid next inline style %s even with a stylesheet link", async (attrs) => {
    mockFetch({ html: `${script}${css}<style data-precedence="next" data-href="/_next/static/chunks/current.css" ${attrs}>${assets["static/chunks/current.css"]}</style>` });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).rejects.toThrow("unusable inline CSS");
  });

  it("accepts a module script and screen stylesheet reference", async () => {
    mockFetch({ html: '<script type="module" src="/_next/static/chunks/current.js"></script><link rel="stylesheet" type="text/css" media="screen" href="/_next/static/chunks/current.css">' });
    await expect(checkReleaseFrontend(root, "http://127.0.0.1:3000")).resolves.toBeUndefined();
  });
});
