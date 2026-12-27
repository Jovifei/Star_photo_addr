import { afterEach, describe, expect, it, vi } from "vitest";
import { readFireglowPair, requestManualWeather } from "@/lib/manualPublicWeather";

const dates = ["2026-12-28", "2026-12-29"];
const signal = new AbortController().signal;
const response = (date: string, batch: string, scope = "catalogue") => Response.json(
  { date, model: "gfs", sites: { example: {} } },
  { headers: { "X-Star-Weather-Batch": batch, "X-Star-Fireglow-Scope": scope } },
);

describe("manual weather preview", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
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
  it("accepts a complete pair without any write", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response(dates[0], "new"))
      .mockResolvedValueOnce(response(dates[1], "new"));
    vi.stubGlobal("fetch", fetch);
    expect(Object.keys(await readFireglowPair(dates, signal, "new"))).toEqual(dates);
    expect(fetch.mock.calls.every(([url, options]) => url.endsWith("cache_only=1") && !options.method)).toBe(true);
  });
  it.each([["old", "catalogue"], ["new", "regional"], ["", "catalogue"]])(
    "rejects batch %s scope %s", async (batch, scope) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(response(dates[0], "new"))
        .mockResolvedValueOnce(response(dates[1], batch, scope)));
      await expect(readFireglowPair(dates, signal, "new")).rejects.toThrow();
    });
});
