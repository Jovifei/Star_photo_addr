import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const workerSource = readFileSync(
  new URL("../../scripts/observing-snapshot-worker.mjs", import.meta.url),
  "utf8",
);
const helperSource = readFileSync(
  new URL("../../scripts/observing-snapshot-worker-utils.mjs", import.meta.url),
  "utf8",
);
const { cloudBudgetWait, cloudTargets, snapshotHealth, retryAfterDelay, observingContext, resolveSnapshotModel, topicReceipt, topicPayloadHealthy, appendWorkerReceipt } = (await import("../../scripts/observing-snapshot-worker-utils.mjs")) as {
  cloudBudgetWait: (response: Response, attempt: number) => number;
  cloudTargets: (day: string, count: number) => string[];
  observingContext: (now: Date) => { date: string; calendarDate: string; time: string };
  retryAfterDelay: (value: string | null, now?: number) => number;
  snapshotHealth: (payload: unknown, model?: string, date?: string, now?: number) => { stale: boolean; logLabel: string; shouldPrewarm: boolean };
  topicPayloadHealthy: (payload: unknown, date: string, model: string, product?: string, now?: number) => boolean;
  resolveSnapshotModel: (model?: string) => string;
  topicReceipt: (product: string, date: string, model: string, response: unknown, payload: unknown, expectedIds?: string[], now?: number) => {
    cacheStatus: string | null;
    generatedAt: string | null;
    sites: Record<string, { siteEntryPresent: boolean | null; sourceStatus: string; sources: Array<{ model: string | null; sourceFetchedAt: string | null; providerRunAt: string | null }> }>;
  };
  appendWorkerReceipt: (dir: string, entry: unknown) => void;
};

describe("observing snapshot worker stale contract", () => {
  it("limits queue retries to the local minute window and preserves upstream cooldown", () => {
    const response = (source: string, delay: string, extra = {}) => new Response(null, { status: 429,
      headers: { "X-Weather-Limit-Source": source, "Retry-After": delay, ...extra } });
    expect(cloudBudgetWait(response("local-budget", "56"), 0)).toBe(56000);
    expect(cloudBudgetWait(response("local-budget", "55"), 1)).toBe(55000);
    expect(cloudBudgetWait(response("local-budget", "56"), 2)).toBe(0);
    expect(cloudBudgetWait(response("local-budget", "61"), 0)).toBe(0);
    expect(cloudBudgetWait(response("upstream-429", "3"), 0)).toBe(0);
    expect(cloudBudgetWait(response("local-budget", "3", {"X-Weather-Limit":"daily"}), 0)).toBe(0);
    expect(cloudTargets("2026-12-31", 3)).toEqual(["2027-01-01", "2027-01-02", "2026-12-31"]);
  });

  it("respects provider seconds and HTTP dates beyond two hours", () => {
    const now = Date.parse("2026-09-30T12:00:00Z");
    expect(retryAfterDelay("28800", now)).toBe(8 * 3600_000);
    expect(retryAfterDelay("Wed, 30 Sep 2026 20:00:00 GMT", now)).toBe(8 * 3600_000);
    expect(retryAfterDelay(null, now)).toBe(0);
    expect(retryAfterDelay("invalid", now)).toBe(0);
    expect(retryAfterDelay("-3", now)).toBe(0);
    expect(retryAfterDelay("999999", now)).toBe(24 * 3600_000);
  });
  it("classifies stale or identity-less snapshots as non-prewarmable", () => {
    expect(helperSource).toContain('payload?.stale !== false');
    expect(helperSource).toContain('payload?.integrityVersion !== "weather-integrity-v3"');
    expect(helperSource).toContain("!hasSourceFetchedAt");
    expect(helperSource).toContain("shouldPrewarm: !stale");
    expect(snapshotHealth({ stale: false, integrityVersion: "weather-integrity-v3", sourceFetchedAt: "2026-09-13T12:00:00Z" }, undefined, undefined, Date.parse("2026-09-13T12:30:00Z"))).toEqual({
      stale: false,
      logLabel: "fresh",
      shouldPrewarm: true,
    });
    expect(snapshotHealth({ stale: true, integrityVersion: "weather-integrity-v3", sourceFetchedAt: "2026-09-13T12:00:00Z" }).shouldPrewarm).toBe(false);
    expect(snapshotHealth({ stale: false, integrityVersion: "weather-integrity-v3" }).logLabel).toBe("stale");
  });

  it("does not log stale HTTP-200 snapshots as fresh or prewarm fireglow", () => {
    expect(workerSource).toContain("lastRefreshWasStale = health.stale");
    expect(workerSource).toContain("${health.logLabel}");
    expect(workerSource).toContain("!lastErrorWasRateLimit && !lastRefreshWasStale");
    expect(workerSource).toContain("lastErrorWasRateLimit || lastRefreshWasStale");
  });
});

describe("worker receipt integrity", () => {
  it("does not manufacture source dates or accept another model", () => {
    const payload = { date: "2026-11-28", model: "gfs", stale: false, sites: { "cs-longwangshan": {} }, provenance: { version: 1, sourcesBySite: { "cs-longwangshan": [{ provider: "Open-Meteo", dataset: "surface", model: "icon", sourceFetchedAt: "2026-11-28T00:00:00Z" }] } } };
    const receipt = topicReceipt("cloudsea", "2026-11-28", "gfs", new Response(null, { headers: { "X-Cloudsea-Cache": "memory" } }), payload);
    expect(receipt.cacheStatus).toBe("memory");
    expect(receipt.sites["cs-longwangshan"].sourceStatus).toBe("unknown");
    expect(receipt.sites["cs-longwangshan"].sources[0]).toMatchObject({ model: null, sourceFetchedAt: null, providerRunAt: null });
    const mismatched = topicReceipt("cloudsea", "2026-11-28", "best_match", null, payload, ["cs-longwangshan"]);
    expect(mismatched.generatedAt).toBeNull();
    expect(mismatched.sites["cs-longwangshan"]).toMatchObject({ siteEntryPresent: null, sources: [] });
  });

  it("requires fresh required datasets while preserving partially covered sites", () => {
    const now = Date.parse("2026-11-28T01:00:00Z");
    const source = (dataset: string, sourceFetchedAt = "2026-11-28T00:30:00Z") => ({ provider: "Open-Meteo", dataset, model: "gfs", sourceFetchedAt });
    const payload = { date: "2026-11-28", model: "gfs", stale: false, sites: { a: {}, b: {} },
      provenance: { version: 1, sourcesBySite: { a: [source("surface"), source("pressure")], b: [source("surface")] } } };
    expect(topicPayloadHealthy(payload, "2026-11-28", "gfs", "cloudsea", now)).toBe(true);
    const partial = topicReceipt("cloudsea", "2026-11-28", "gfs", null, payload, ["a", "b"], now) as unknown as { sourceCompleteness: string; sites: Record<string, { sourceFreshness: string }> };
    expect(partial.sourceCompleteness).toBe("partial");
    expect(partial.sites.a.sourceFreshness).toBe("fresh");
    expect(partial.sites.b.sourceFreshness).toBe("unknown");
    const missingPressure = { ...payload, provenance: { version: 1, sourcesBySite: { a: [source("surface")] } } };
    expect(topicPayloadHealthy(missingPressure, "2026-11-28", "gfs", "cloudsea", now)).toBe(false);
    const expired = { ...payload, provenance: { version: 1, sourcesBySite: { a: [source("surface", "2026-11-28T00:29:59Z"), source("pressure")] } } };
    expect(topicPayloadHealthy(expired, "2026-11-28", "gfs", "cloudsea", now)).toBe(false);
    expect(snapshotHealth({ stale: false, integrityVersion: "weather-integrity-v3", sourceFetchedAt: "2026-11-28T00:29:59Z" }, undefined, undefined, now).shouldPrewarm).toBe(false);
  });

  it("bounds only its own date-named receipt files", () => {
    const dir = mkdtempSync(join(tmpdir(), "star-receipt-retention-"));
    const receipts = join(dir, "worker-receipts");
    mkdirSync(receipts);
    for (let day = 1; day <= 15; day += 1) {
      writeFileSync(join(receipts, `natural-worker-2020-01-${String(day).padStart(2, "0")}.jsonl`), '{"schemaVersion":1,"writer":"star-weather-snapshot-worker"}\n');
    }
    writeFileSync(join(receipts, "natural-worker-2020-01-16.jsonl"), '{"writer":"someone-else"}\n');
    writeFileSync(join(receipts, "keep.jsonl"), "keep\n");
    appendWorkerReceipt(dir, { event: "test" });
    const files = readdirSync(receipts);
    expect(files.filter((file) => file.startsWith("natural-worker-") && file.endsWith(".jsonl"))).toHaveLength(15);
    expect(readFileSync(join(receipts, "natural-worker-2020-01-16.jsonl"), "utf8")).toContain("someone-else");
    expect(readFileSync(join(receipts, "keep.jsonl"), "utf8")).toBe("keep\n");
  });

  it("does not append to another file at today's receipt path", () => {
    const dir = mkdtempSync(join(tmpdir(), "star-receipt-collision-"));
    const receipts = join(dir, "worker-receipts");
    mkdirSync(receipts);
    const current = join(receipts, `natural-worker-${new Date().toISOString().slice(0, 10)}.jsonl`);
    writeFileSync(current, '{"writer":"someone-else"}\n');
    expect(() => appendWorkerReceipt(dir, { event: "test" })).toThrow("receipt path belongs to another file");
    expect(readFileSync(current, "utf8")).toBe('{"writer":"someone-else"}\n');
  });

  it("starts a new line after an interrupted write", () => {
    const dir = mkdtempSync(join(tmpdir(), "star-receipt-interrupted-"));
    const receipts = join(dir, "worker-receipts");
    mkdirSync(receipts);
    const current = join(receipts, `natural-worker-${new Date().toISOString().slice(0, 10)}.jsonl`);
    writeFileSync(current, '{"schemaVersion":1,"writer":"star-weather-snapshot-worker","event":');
    appendWorkerReceipt(dir, { event: "start", runId: "next" });
    const lines = readFileSync(current, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1])).toMatchObject({ event: "start", runId: "next" });
  });
});


describe("worker observing identity", () => {
  it("prewarms Best Match by default while preserving explicit ICON", () => {
    expect(resolveSnapshotModel()).toBe("best_match");
    expect(resolveSnapshotModel("invalid")).toBe("best_match");
    expect(resolveSnapshotModel("icon")).toBe("icon");
  });
  it("keeps midnight through 05:00 on the previous night", () => {
    expect(observingContext(new Date("2026-10-01T16:00:00Z"))).toEqual({ date: "2026-10-01", calendarDate: "2026-10-02", time: "2026-10-02T00:00" });
    expect(observingContext(new Date("2026-10-01T21:00:00Z")).date).toBe("2026-10-01");
    expect(observingContext(new Date("2026-10-01T22:00:00Z")).date).toBe("2026-10-02");
  });
  it("withholds prewarm for malformed source time or mismatched model/date", () => {
    const good = { stale: false, integrityVersion: "weather-integrity-v3", sourceFetchedAt: "2026-10-01T12:00:00Z", model: "icon", date: "2026-10-01" };
    const now = Date.parse("2026-10-01T12:01:00Z");
    expect(snapshotHealth(good, "icon", "2026-10-01", now).shouldPrewarm).toBe(true);
    expect(snapshotHealth(good, "gfs", "2026-10-01", now).shouldPrewarm).toBe(false);
    expect(snapshotHealth(good, "icon", "2026-10-02", now).shouldPrewarm).toBe(false);
    expect(snapshotHealth({ ...good, sourceFetchedAt: "not-a-date" }).shouldPrewarm).toBe(false);
    expect(snapshotHealth({ ...good, sourceFetchedAt: "2026-10-01T12:00:00" }).shouldPrewarm).toBe(false);
  });
});
