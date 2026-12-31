import { afterEach, describe, expect, it, vi } from "vitest";
import { manualFireAge, readFireglowPair, requestManualWeather, watchManualDay } from "@/lib/manualPublicWeather";
import type { FireGlowSnapshot } from "@/lib/fireglow";
import { OBSERVING_SITES } from "@/lib/observingSitePresentation";
import { CLOUD_SEA_OUTLOOK_DAYS, isManualCloudHistory } from "@/app/cloudsea/CloudSeaOutlook";
import { CLOUD_SEA_SITES } from "@/lib/cloudseaSites";
import type { CloudSeaSnapshot } from "@/lib/cloudsea";

const dates = ["2026-12-28", "2026-12-29"];
const signal = new AbortController().signal;
function full(date: string) {
  const bySite = Object.fromEntries(OBSERVING_SITES.map(({ id }) => [id, { status: "available" }]));
  const sites = Object.fromEntries(OBSERVING_SITES.map(({ id }) => [id, { morning: {}, evening: {} }]));
  return { date, model: "gfs", sites, sourceQuality: { bySite }, stale: false };
}
const response = (date: string, batch: string, scope = "catalogue", body = full(date)) => Response.json(
  body,
  { headers: { "X-Star-Weather-Batch": batch, "X-Star-Fireglow-Scope": scope } },
);

describe("manual weather preview", () => {
  it("only compares two retained cloud days from the same local run and acquisition", () => {
    const fetched = "2026-12-27T06:00:00Z";
    const now = Date.parse(fetched);
    const make = (date: string) => ({
      date, model: "gfs", stale: true,
      sites: Object.fromEntries(CLOUD_SEA_SITES.map(({ id }) => [id, {}])),
      provenance: { version: 1, sourcesBySite: Object.fromEntries(CLOUD_SEA_SITES.map(({ id }) => [id,
        ["surface", "pressure"].map(dataset => ({ dataset, model: "gfs", provider: "Open-Meteo",
          transport: "Open-Meteo AWS Open Data", providerRunAt: "2026-12-27T00:00Z", sourceFetchedAt: fetched })),
      ])) },
    }) as unknown as CloudSeaSnapshot;
    const days = CLOUD_SEA_OUTLOOK_DAYS.map((day, i) => ({ ...day, date: dates[i], snapshot: make(dates[i]) }));
    expect(isManualCloudHistory(days, now + 1800000)).toBe(false);
    expect(isManualCloudHistory(days, now + 1800001)).toBe(true);
    expect(isManualCloudHistory(days, now + 21600001)).toBe(false);
    const source = days[1].snapshot.provenance!.sourcesBySite[CLOUD_SEA_SITES[0].id][1];
    source.providerRunAt = "2026-12-26T18:00Z";
    expect(isManualCloudHistory(days, now + 1800001)).toBe(false);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
  it("separates same-run manual reference from fresh results and drops both beyond retention", () => {
    const now = Date.parse("2026-12-27T06:00Z");
    const make = (date: string) => ({ date, model: "gfs", sites: { a: {} },
      sourceQuality: { staleScope: "site", bySite: { a: { status: "available" } } },
      provenance: { sourcesBySite: { a: [{ providerRunAt: "2026-12-27T00:00Z", sourceFetchedAt: new Date(now).toISOString(),
        dataset: "surface", model: "gfs", provider: "Open-Meteo" }] } } }) as unknown as FireGlowSnapshot;
    const pair = { first: make(dates[0]), second: make(dates[1]) };
    expect(manualFireAge(pair, now + 1800000)).toBe("fresh");
    expect(manualFireAge(pair, now + 1800001)).toBe("reference");
    expect(manualFireAge(pair, now + 21600001)).toBe("unavailable");
    pair.second.provenance!.sourcesBySite.a[0].providerRunAt = "2026-12-26T18:00Z";
    expect(manualFireAge(pair, now + 1800001)).toBe("unavailable");
  });
  it("uses one same-origin manual request followed by status reads and checks Shanghai dates", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T15:50Z"));
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ id: "job", state: "running", doneHours: 0, totalHours: 14 }))
      .mockResolvedValueOnce(Response.json({ id: "job", state: "ready", dates }));
    vi.stubGlobal("fetch", fetch);
    const onProgress = vi.fn();
    const pending = requestManualWeather(signal, onProgress);
    await vi.advanceTimersByTimeAsync(2100);
    await expect(pending).resolves.toEqual({ id: "job", requiredDates: dates });
    expect(fetch).toHaveBeenNthCalledWith(1, "/api/manual-public-weather/refresh", expect.objectContaining({
      method: "POST", headers: { "X-Star-Weather-Mode": "manual-open-meteo-s3" },
    }));
    expect(fetch.mock.calls[1][0]).toBe("/api/manual-public-weather/refresh?id=job");
    expect(onProgress).toHaveBeenCalledWith({ doneHours: 0, totalHours: 14 });
    vi.setSystemTime(new Date("2026-12-27T16:00Z"));
    fetch.mockResolvedValueOnce(Response.json({ id: "job", state: "ready", dates }));
    await expect(requestManualWeather(signal, onProgress)).rejects.toThrow("明日或后日");
  });
  it("expires at Shanghai midnight and checks again on resume, without duplicate events", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T15:59:59.990Z"));
    const page = new EventTarget(), doc = new EventTarget();
    vi.stubGlobal("window", page);
    vi.stubGlobal("document", doc);
    const expire = vi.fn();
    const cleanup = watchManualDay("2026-12-27", expire);
    vi.advanceTimersByTime(9);
    expect(expire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(expire).toHaveBeenLastCalledWith("2026-12-28");
    vi.setSystemTime(new Date("2026-12-28T16:01Z"));
    doc.dispatchEvent(new Event("visibilitychange"));
    page.dispatchEvent(new Event("pageshow"));
    expect(expire.mock.calls).toEqual([["2026-12-28"], ["2026-12-29"]]);
    cleanup();
    vi.setSystemTime(new Date("2026-12-29T16:01Z"));
    page.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(61_000);
    expect(expire).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["missing", "same size wrong ID", "source unavailable", "stale"])(
    "keeps a bad %s response out of a newly activated pair", async (fault) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T15:59Z"));
      const body = full(dates[1]);
      const id = OBSERVING_SITES[0].id;
      if (fault === "missing") delete body.sites[id];
      if (fault === "same size wrong ID") { body.sites.unknown = body.sites[id]; delete body.sites[id]; }
      if (fault === "source unavailable") body.sourceQuality.bySite[id].status = "unavailable";
      if (fault === "stale") body.stale = true;
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response(dates[0], "new"))
        .mockResolvedValueOnce(response(dates[1], "new", "catalogue", body)));
      await expect(readFireglowPair(dates, signal, "new")).rejects.toThrow(/全目录|过期/);
    },
  );

  it("does not install a previously valid pair if the last response spans midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T15:59:59Z"));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response(dates[0], "ok"))
      .mockImplementationOnce(async () => {
        vi.setSystemTime(new Date("2026-12-27T16:00Z"));
        return response(dates[1], "ok");
      }));
    await expect(readFireglowPair(dates, signal, "ok")).rejects.toThrow("明日或后日");
  });

  it("accepts a complete pair without any write", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T15:59Z"));
    const fetch = vi.fn().mockResolvedValueOnce(response(dates[0], "new"))
      .mockResolvedValueOnce(response(dates[1], "new"));
    vi.stubGlobal("fetch", fetch);
    expect(Object.keys(await readFireglowPair(dates, signal, "new"))).toEqual(dates);
    expect(fetch.mock.calls.every(([url, options]) => url.endsWith("cache_only=1") && !options.method)).toBe(true);
  });
  it.each([["old", "catalogue"], ["new", "regional"], ["", "catalogue"]])(
    "rejects batch %s scope %s", async (batch, scope) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-27T15:59Z"));
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response(dates[0], "new"))
        .mockResolvedValueOnce(response(dates[1], batch, scope)));
      await expect(readFireglowPair(dates, signal, "new")).rejects.toThrow();
    });
});
