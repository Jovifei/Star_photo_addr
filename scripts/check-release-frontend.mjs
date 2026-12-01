import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const routes = ["/", "/fireglow", "/cloudsea"];

function packagedAssets(root, route) {
  const page = route === "/" ? "page" : `${route.slice(1)}/page`;
  const appDir = resolve(root, ".next/server/app");
  const build = JSON.parse(readFileSync(resolve(appDir, page, "build-manifest.json"), "utf8"));
  const clientText = readFileSync(resolve(appDir, `${page}_client-reference-manifest.js`), "utf8");
  const prefix = `globalThis.__RSC_MANIFEST[${JSON.stringify(`/${page}`)}] = `;
  const start = clientText.indexOf(prefix);
  if (start < 0) throw new Error(`Frontend ${route}: client manifest entry missing`);
  const client = JSON.parse(clientText.slice(start + prefix.length).trim().replace(/;$/, ""));
  const entries = ["[project]/src/app/layout", `[project]/src/app/${page}`];
  const assets = new Set([...(build.rootMainFiles ?? []), ...(build.polyfillFiles ?? [])]);
  for (const entry of entries) {
    if (!Array.isArray(client.entryCSSFiles?.[entry]) || !Array.isArray(client.entryJSFiles?.[entry])) {
      throw new Error(`Frontend ${route}: packaged entry assets missing for ${entry}`);
    }
    for (const file of client.entryCSSFiles[entry]) assets.add(file.path);
    for (const file of client.entryJSFiles[entry]) assets.add(file);
  }
  if (![...assets].some((path) => path.endsWith(".js")) || ![...assets].some((path) => path.endsWith(".css"))) {
    throw new Error(`Frontend ${route}: packaged JS or CSS is missing`);
  }
  return assets;
}

function attribute(tag, name) {
  const attributes = /(?:^|\s+)([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const match of tag.matchAll(attributes)) {
    if (match[1].toLowerCase() === name) return match[2] ?? match[3] ?? match[4] ?? "";
  }
  return undefined;
}

function validAssetPath(path, extension = "(?:js|css)") {
  return new RegExp(`^static/[a-zA-Z0-9_./-]+\\.${extension}$`).test(path)
    && !path.split("/").includes("..");
}

function htmlAssets(html, root, route) {
  const external = new Set();
  const inlined = new Set();
  let templateDepth = 0;
  // This checks Next build references and bytes, not full HTML execution or style integrity.
  const tags = /<!--[\s\S]*?-->|<noscript\b(?:[^>"']|"[^"]*"|'[^']*')*>(?:[\s\S]*?<\/noscript\s*>|[\s\S]*$)|<\/?template\b(?:[^>"']|"[^"]*"|'[^']*')*>|<(script|style)\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>|<link\b((?:[^>"']|"[^"]*"|'[^']*')*)\/?>/gi;
  for (const match of html.matchAll(tags)) {
    if (/^<template\b/i.test(match[0])) { templateDepth += 1; continue; }
    if (/^<\/template\b/i.test(match[0])) { templateDepth = Math.max(0, templateDepth - 1); continue; }
    if (templateDepth) continue;
    const type = match[1]?.toLowerCase();
    const attrs = match[2] ?? match[4];
    if (!attrs) continue;
    const elementType = (attribute(attrs, "type") ?? "").trim().toLowerCase();
    const media = (attribute(attrs, "media") ?? "").trim().toLowerCase();
    const validStyle = (!elementType || elementType === "text/css")
      && (!media || media === "all" || media === "screen") && attribute(attrs, "disabled") === undefined;
    if (type === "style") {
      if (attribute(attrs, "data-precedence") !== "next") continue;
      if (!validStyle) throw new Error(`Frontend ${route}: unusable inline CSS`);
      const href = attribute(attrs, "data-href");
      if (!href) throw new Error(`Frontend ${route}: inline CSS paths missing`);
      const paths = href.trim().split(/\s+/).map((url) => {
        if (!url.startsWith("/_next/")) throw new Error(`Frontend ${route}: invalid inline CSS path`);
        const path = url.slice("/_next/".length);
        if (!validAssetPath(path, "css")) throw new Error(`Frontend ${route}: invalid inline CSS path`);
        return path;
      });
      const contents = paths.map((path) => readFileSync(resolve(root, ".next", path)));
      if (digest(Buffer.concat(contents)) !== digest(Buffer.from(match[3], "utf8"))) {
        throw new Error(`Frontend ${route}: inline CSS differs from the packaged build`);
      }
      for (const path of paths) inlined.add(path);
      continue;
    }
    if (type === "script") {
      if (elementType && !["module", "text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript"].includes(elementType)) continue;
    } else {
      const rel = (attribute(attrs, "rel") ?? "").toLowerCase().split(/\s+/);
      if (!rel.includes("stylesheet") || rel.includes("alternate") || !validStyle) continue;
    }
    const url = attribute(attrs, type === "script" ? "src" : "href")?.replaceAll("&amp;", "&");
    if (!url?.startsWith("/_next/static/")) continue;
    const path = url.split("?", 1)[0].slice("/_next/".length);
    if (type === "script" ? path.endsWith(".js") : path.endsWith(".css")) external.add(path);
  }
  return { external, inlined };
}

export async function checkReleaseFrontend(root, base) {
  const checked = new Map();
  for (const route of routes) {
    const expected = packagedAssets(root, route);
    const response = await fetch(new URL(route, base), { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Frontend ${route}: HTTP ${response.status}`);
    const { external: served, inlined } = htmlAssets(await response.text(), root, route);
    for (const path of expected) {
      if (!served.has(path) && !inlined.has(path)) throw new Error(`Frontend ${route}: packaged asset ${path} is absent from HTML`);
    }
    for (const path of served) {
      if (!validAssetPath(path)) {
        throw new Error(`Frontend ${route}: invalid asset path`);
      }
      if (!checked.has(path)) {
        const packaged = readFileSync(resolve(root, ".next", path));
        const asset = await fetch(new URL(`/_next/${path}`, base), { signal: AbortSignal.timeout(15_000) });
        if (!asset.ok) throw new Error(`Frontend asset ${path}: HTTP ${asset.status}`);
        const servedHash = digest(Buffer.from(await asset.arrayBuffer()));
        if (servedHash !== digest(packaged)) throw new Error(`Frontend asset ${path} differs from the packaged build`);
        checked.set(path, servedHash);
      }
    }
    console.log(JSON.stringify({ route, matches: true, packagedAssets: expected.size, servedAssets: served.size }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await checkReleaseFrontend(process.argv[2] ?? "/app", process.env.RELEASE_CHECK_BASE_URL ?? "http://127.0.0.1:3000");
}
