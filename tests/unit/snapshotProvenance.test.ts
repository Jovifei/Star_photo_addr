import { expect, it, vi } from "vitest";
import { singleBatchDates, snapshotSourceAgeMs, snapshotSourceTime, snapshotTransport } from "@/lib/snapshotProvenance";
import { buildFireGlowSnapshot } from "@/lib/fireglow";
it("retains source acquisition time across later snapshot generation and cache transport", () => {
  vi.useFakeTimers(); vi.setSystemTime("2026-10-07T12:00:00Z");
  try {
    const record = { status: "stale" as const, hourly: null, model: "icon" as const, fetchedAt: "2026-10-07T07:00:00Z" };
    const snapshot = buildFireGlowSnapshot("2026-10-07", "icon", { "2026-10-07": { point: record } });
    expect(snapshot.provenance?.sourcesBySite.point[0].sourceFetchedAt).toBe(record.fetchedAt);
    expect(snapshot.provenance?.sourcesBySite.point[0].providerRunAt).toBeNull();
    expect(snapshot.provenance?.sourcesBySite.point[0].observedAt).toBeNull();
    const transported = snapshotTransport(snapshot, "2026-10-07T13:00:00Z");
    expect(transported.generatedAt).toBe(snapshot.generatedAt);
    expect(transported.provenance).toEqual(snapshot.provenance);
    expect(snapshotSourceAgeMs(snapshot.provenance)).toBe(5 * 3600000);
  } finally { vi.useRealTimers(); }
});
it("retains actual per-site status and does not invent a missing source model", () => {
  const snapshot = buildFireGlowSnapshot("2026-10-07", "icon", { "2026-10-07": {
    fresh: { status: "available", hourly: null, model: "icon", fetchedAt: new Date().toISOString() },
    failed: { status: "error", hourly: null },
  } });
  expect(snapshot.sourceQuality).toMatchObject({ version: 1, staleScope: "site", bySite: {
    fresh: { status: "available", model: "icon" }, failed: { status: "error", model: null },
  } });
  expect(snapshot.provenance?.sourcesBySite.failed).toEqual([]);
  expect(snapshot.stale).toBe(true);
});
it("keeps unknown supplier clocks unknown and cannot mark them fresh", () => {
  expect(snapshotSourceTime("pressure", "gfs").sourceFetchedAt).toBeNull();
  expect(snapshotSourceAgeMs()).toBe(Infinity);
});
it("an empty regenerated snapshot has no supplier clock and stays stale", () => {
  const snapshot = buildFireGlowSnapshot("2026-10-07", "icon", {});
  expect(snapshotSourceAgeMs(snapshot.provenance)).toBe(Infinity);
  expect(snapshot.stale).toBe(true);
});
it("marks an impossible source calendar date stale during snapshot construction", () => {
  vi.useFakeTimers(); vi.setSystemTime("2026-03-02T12:00:00Z");
  try {
    const snapshot = buildFireGlowSnapshot("2026-03-02", "icon", { "2026-03-02": {
      point: { status: "available", hourly: null, model: "icon", fetchedAt: "2026-02-30T12:00:00Z" },
    } });
    expect(snapshot.stale).toBe(true);
    expect(snapshot.sourceQuality?.staleScope).toBe("site");
  } finally { vi.useRealTimers(); }
});
it("keeps one page on a single publication batch and rejects mixed dates", () => {
  // Ordinary API responses carry no batch id and are never constrained.
  expect(singleBatchDates([{ date: "2026-12-11", batch: null }, { date: "2026-12-12", batch: null }]))
    .toEqual({ batch: null, acceptedDates: ["2026-12-11", "2026-12-12"], rejectedDates: [] });
  // Two clients that refresh after a batch switch each see the new batch only.
  expect(singleBatchDates([{ date: "2026-12-11", batch: "batch-b" }, { date: "2026-12-12", batch: "batch-b" }]))
    .toEqual({ batch: "batch-b", acceptedDates: ["2026-12-11", "2026-12-12"], rejectedDates: [] });
  // A slow old tab that received one date from the old batch cannot mix them.
  const mixed = singleBatchDates([
    { date: "2026-12-11", batch: "batch-a" },
    { date: "2026-12-12", batch: "batch-b" },
  ]);
  expect(mixed.batch).toBe("batch-a");
  expect(mixed.acceptedDates).toEqual(["2026-12-11"]);
  expect(mixed.rejectedDates).toEqual(["2026-12-12"]);
  // A missing header while another date has one is ambiguous and also rejected.
  expect(singleBatchDates([{ date: "2026-12-11", batch: "batch-a" }, { date: "2026-12-12", batch: null }]).rejectedDates)
    .toEqual(["2026-12-12"]);
});
