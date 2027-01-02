import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { listenLoopback } from "../support/listenLoopback.mjs";

const root = mkdtempSync(join(tmpdir(), "star-worker-receipts-"));
const activeChildren = new Set<ReturnType<typeof spawn>>();

afterAll(() => {
  for (const child of activeChildren) child.kill();
});

async function exerciseWorker(directory: string, behavior: "ok" | "budget" | "limited" | "retry" | "stale" | "hang" | "wrongmodel" | "wrongdate" | "missing" | "expired" | "catalog-mismatch", workerModel = "best_match", workerRevision = "abcdef123456", injectedProduct?: "observing" | "fireglow" | "cloudsea", injectedTimeout = false) {
  const requests: string[] = [];
  const sourceFetchedAt = new Date().toISOString();
  let pending: ServerResponse | undefined;
  let signalPending!: () => void;
  const reachedPending = new Promise<void>((resolve) => { signalPending = resolve; });
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push(`${url.pathname}${url.search}`);
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/healthz") {
      res.end(JSON.stringify({ app: "star-weather-planner", buildRevision: "abcdef123456" }));
      return;
    }
    if (url.pathname === "/api/acceptance-capabilities") {
      res.end(JSON.stringify({ app: "star-weather-planner", buildRevision: behavior === "catalog-mismatch" ? "000000000000" : "abcdef123456", cacheOnlyVersion: 1,
        siteCatalog: { version: 1, fireglow: ["finder-074-location", ...Array.from({ length: 281 }, (_, i) => `finder-test-${i}`)], cloudsea: ["cs-longwangshan", ...Array.from({ length: 53 }, (_, i) => `cs-test-${i}`)] } }));
      return;
    }
    if (url.pathname === "/api/observing/snapshot") {
      res.end(JSON.stringify({ stale: false, integrityVersion: "weather-integrity-v3", sourceFetchedAt, model: url.searchParams.get("model"), date: url.searchParams.get("date") }));
      return;
    }
    if (behavior === "hang") {
      pending = res;
      signalPending();
      return;
    }
    if (behavior === "limited") {
      res.writeHead(429, { "retry-after": "28800", "X-Fireglow-Cache": "cache-only-miss" });
      res.end(JSON.stringify({ error: "limited" }));
      return;
    }
    const cloudsea = url.pathname.includes("cloudsea");
    if (cloudsea && behavior === "budget" && requests.filter(r => r.includes("/cloudsea/")).length === 1) {
      res.writeHead(429, { "Retry-After": "1", "X-Weather-Limit-Source": "local-budget" });
      res.end(JSON.stringify({ error: "wait" }));
      return;
    }
    const partialPressure = cloudsea && behavior === "budget";
    const id = cloudsea ? "cs-longwangshan" : "finder-074-location";
    const model = url.searchParams.get("model");
    const badBestMatch = workerModel === "icon" && model === "best_match";
    const responseModel = badBestMatch && behavior === "wrongmodel" ? "icon" : model;
    const responseDate = badBestMatch && behavior === "wrongdate" ? "2020-01-01" : url.searchParams.get("date");
    res.setHeader(cloudsea ? "X-Cloudsea-Cache" : "X-Fireglow-Cache", partialPressure ? "degraded" : "fresh");
    if (behavior === "retry") res.setHeader("retry-after", "28800");
    res.end(JSON.stringify({
      date: responseDate, model: responseModel, generatedAt: "2026-11-28T00:05:00Z",
      stale: behavior === "stale", sites: { [id]: {} },
      ...(partialPressure ? { refreshError: "partial pressure", surface: { availableSites: 54 },
        pressure: { receivedSites: 53, receiptCountsVerified: true, partialSites: 11 }, inputFailures: { pressure: { "cs-test-1": "unknown" } } } : {}),
      provenance: { version: 1, sourcesBySite: behavior === "budget" && cloudsea
        ? { [id]: ["surface", "pressure"].map(dataset => ({ provider: "Open-Meteo", dataset, model, sourceFetchedAt })) }
        : badBestMatch && behavior === "missing" ? {} : { [id]: [{ provider: "Open-Meteo", dataset: "surface", model: responseModel, sourceFetchedAt: badBestMatch && behavior === "expired" ? new Date(Date.now() - 31 * 60_000).toISOString() : sourceFetchedAt, providerRunAt: null }] } },
    }));
  });
  const port = await listenLoopback(server);
  const receiptDir = join(directory, "worker-receipts");
  const readEntries = () => {
    try {
      return readdirSync(receiptDir).flatMap((file) => readFileSync(join(receiptDir, file), "utf8").trim().split("\n").map((line) => JSON.parse(line)));
    } catch {
      return [];
    }
  };
  const previousEnds = readEntries().filter((entry) => entry.event === "end").length;
  const injection = join(root, "inject-worker-error.cjs");
  if (injectedProduct) writeFileSync(injection, `const original = globalThis.fetch;
    globalThis.fetch = (url, ...args) => {
      if (new URL(url).pathname === '/api/' + process.env.TEST_FAIL_PRODUCT + '/snapshot') {
        throw new Error((process.env.TEST_TIMEOUT ? 'timeout ' : '') + 'https://synthetic-user:synthetic-secret@example.invalid/?token=synthetic-token');
      }
      return original(url, ...args);
    };`);
  const child = spawn(process.execPath, ["scripts/observing-snapshot-worker.mjs"], {
    cwd: process.cwd(),
    env: { ...process.env, SNAPSHOT_BASE_URL: `http://127.0.0.1:${port}`, OBSERVING_SNAPSHOT_DIR: directory, SNAPSHOT_MODEL: workerModel, NEXT_PUBLIC_BUILD_REVISION: workerRevision,
      SNAPSHOT_CLOUDSEA_DAYS: behavior === "budget" ? "3" : "1",
      ...(injectedProduct ? { TEST_FAIL_PRODUCT: injectedProduct, TEST_TIMEOUT: injectedTimeout ? "1" : "", NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require="${injection.replaceAll("\\", "/")}"` } : {}) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  activeChildren.add(child);
  const childClosed = new Promise<void>((resolve) => { child.once("close", () => resolve()); });
  let errors = "";
  child.once("error", (error) => { errors += error.message; });
  child.stderr?.on("data", (value) => { errors += String(value); });
  try {
    if (behavior === "hang") {
      await Promise.race([
        reachedPending,
        childClosed.then(() => { throw new Error("worker exited before the interrupted request"); }),
      ]);
      child.kill("SIGKILL");
      await childClosed;
      return { requests, errors, entries: readEntries() };
    }
    for (let i = 0; i < 300; i += 1) {
      const entries = readEntries();
      if (child.exitCode !== null || child.signalCode !== null) break;
      if (directory.endsWith("unwritable") ? errors.includes("receipt_write_failed") && requests.some((x) => x.includes("cloudsea")) : entries.filter((entry) => entry.event === "end").length > previousEnds) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return { requests, errors, entries: readEntries() };
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await childClosed;
    activeChildren.delete(child);
    pending?.destroy();
    await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
  }
}

describe("natural worker receipts", () => {
  it.each(["observing", "fireglow", "cloudsea"] as const)("redacts credential-bearing %s errors from stderr and receipts", async (product) => {
    const result = await exerciseWorker(join(root, `redacted-${product}`), "ok", "best_match", "abcdef123456", product);
    expect(result.errors).toContain("request failed");
    expect(result.entries.some((entry) => entry.event === "end")).toBe(true);
    const output = `${result.errors}\n${JSON.stringify(result.entries)}`;
    expect(output).not.toContain("synthetic-user");
    expect(output).not.toContain("synthetic-secret");
    expect(output).not.toContain("synthetic-token");
    expect(output).not.toContain("example.invalid");
  });

  it("keeps the timeout classification without exposing the error", async () => {
    const result = await exerciseWorker(join(root, "redacted-timeout"), "ok", "best_match", "abcdef123456", "observing", true);
    expect(result.errors).toContain("request timeout");
    expect(`${result.errors}\n${JSON.stringify(result.entries)}`).not.toContain("synthetic-secret");
  });

  it("binds two actual worker starts to distinct runs and preserves each source time", async () => {
    const directory = join(root, "restart");
    const first = await exerciseWorker(directory, "ok");
    const second = await exerciseWorker(directory, "ok");
    const starts = second.entries.filter((entry) => entry.event === "start");
    expect(starts).toHaveLength(2);
    expect(starts[0].runId).not.toBe(starts[1].runId);
    expect(starts[0]).toMatchObject({ buildRevision: "abcdef123456", appBuildRevision: "abcdef123456", workerBuildRevision: "abcdef123456", revisionMatch: "match" });
    const cloud = first.entries.find((entry) => entry.product === "cloudsea");
    expect(cloud).toMatchObject({ requestedModel: "gfs", httpStatus: 200, cacheStatus: "fresh", generatedAt: "2026-11-28T00:05:00Z", sites: { "cs-longwangshan": { siteEntryPresent: true, sourceStatus: "unknown", sources: [{ sourceFetchedAt: expect.any(String), providerRunAt: null }] } } });
    expect(Object.keys(cloud.sites)).toHaveLength(54);
    expect(Object.keys(first.entries.find((entry) => entry.product === "fireglow").sites)).toHaveLength(282);
    expect(first.entries.find((entry) => entry.product === "fireglow")).toMatchObject({ sourceCompleteness: "partial", sites: { "finder-074-location": { sourceFreshness: "fresh" } } });
    expect(first.entries.find((entry) => entry.event === "end").receiptPersisted).toBe(true);
    expect(first.requests.filter((request) => request.includes("cloudsea"))).toHaveLength(1);
    expect(first.requests.filter((request) => request.includes("fireglow"))).toHaveLength(3);
    expect(first.requests.filter((request) => request.includes("cloudsea"))[0]).not.toContain("refresh=");
  });

  it("queues only local waits, then completes both outlook dates before today", async () => {
    const result = await exerciseWorker(join(root, "budget"), "budget");
    const requests = result.requests.filter(s => s.includes("/cloudsea/")).map(s => new URL(s, "http://localhost").searchParams);
    expect(requests).toHaveLength(4);
    const current = requests[0].get("batch_day")!;
    const offsets = requests.map(q => (Date.parse(q.get("date")!) - Date.parse(current)) / 86400000);
    expect(offsets).toEqual([1, 1, 2, 0]);
    expect(result.entries.find(r => r.event === "budget-wait")).toMatchObject({ waitMs: 1000, limitSource: "local-budget" });
    expect(result.entries.at(-1)).toMatchObject({ event: "end", rateLimited: false });
  });

  it.each(["limited", "retry", "stale"] as const)("stops later requests when a provider is %s", async (behavior) => {
    const result = await exerciseWorker(join(root, behavior), behavior);
    if (behavior === "limited") expect(result.errors).toContain("rate limited");
    expect(result.requests.filter((request) => request.includes("fireglow"))).toHaveLength(1);
    expect(result.requests.filter((request) => request.includes("cloudsea"))).toHaveLength(0);
    const cloud = result.entries.find((entry) => entry.product === "cloudsea");
    expect(cloud).toMatchObject({ skipped: behavior === "stale" ? "provider-stale" : "provider-cooldown", httpStatus: null });
    expect(Object.keys(cloud.sites)).toHaveLength(54);
    expect(cloud.sites["cs-longwangshan"]).toMatchObject({ siteEntryPresent: null, sourceStatus: "unknown", sources: [] });
  });

  it.each(["wrongmodel", "wrongdate", "missing"] as const)("fails closed before GFS when Best Match returns %s", async (behavior) => {
    const result = await exerciseWorker(join(root, behavior), behavior, "icon");
    expect(result.requests.filter((request) => request.includes("cloudsea"))).toHaveLength(0);
    expect(result.entries.find((entry) => entry.product === "cloudsea")).toMatchObject({ skipped: "provider-stale" });
    const bestMatch = result.entries.find((entry) => entry.product === "fireglow" && entry.requestedModel === "best_match");
    expect(bestMatch.sites["finder-074-location"].sourceStatus).toBe("unknown");
  });

  it("stops later prewarming and records expired source time", async () => {
    const result = await exerciseWorker(join(root, "expired"), "expired", "icon");
    expect(result.requests.filter((request) => request.includes("cloudsea"))).toHaveLength(0);
    const bestMatch = result.entries.find((entry) => entry.product === "fireglow" && entry.requestedModel === "best_match");
    expect(bestMatch.sites["finder-074-location"]).toMatchObject({ sourceStatus: "present", sourceFreshness: "expired" });
  });

  it.each([["fedcba654321", "mismatch"], ["local", "unknown"]])("keeps app and worker revisions distinct", async (workerRevision, expected) => {
    const result = await exerciseWorker(join(root, `revision-${expected}`), "ok", "best_match", workerRevision);
    expect(result.entries.find((entry) => entry.event === "start")).toMatchObject({
      buildRevision: "abcdef123456", appBuildRevision: "abcdef123456",
      workerBuildRevision: expected === "unknown" ? null : workerRevision, revisionMatch: expected,
    });
  });

  it("leaves the catalog unknown when application identities differ", async () => {
    const result = await exerciseWorker(join(root, "catalog-mismatch"), "catalog-mismatch");
    expect(result.entries.find((entry) => entry.event === "start").catalogStatus).toBe("unknown");
    const cloud = result.entries.find((entry) => entry.product === "cloudsea");
    expect(cloud.catalogStatus).toBe("unknown");
    expect(Object.keys(cloud.sites)).toHaveLength(1);
  });

  it("keeps running when the receipt directory cannot be created", async () => {
    const path = join(root, "unwritable");
    writeFileSync(path, "file blocks directory");
    const result = await exerciseWorker(path, "ok");
    expect(result.errors).toContain("receipt_write_failed");
    expect(result.entries).toHaveLength(0);
    expect(result.requests.some((request) => request.includes("cloudsea"))).toBe(true);
  });

  it("keeps an incomplete start after interruption", async () => {
    const result = await exerciseWorker(join(root, "interrupted"), "hang");
    expect(result.entries.some((entry) => entry.event === "start")).toBe(true);
    expect(result.entries.some((entry) => entry.event === "end")).toBe(false);
  }, 15_000);
});
