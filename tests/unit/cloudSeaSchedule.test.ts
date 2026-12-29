import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudSeaSchedule, waitCloudSeaDay } from "@/lib/cloudSeaSchedule";

describe("manual cloud day scheduling", () => {
  const today = "2026-12-29";
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-29T02:00Z")); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

  it.each([
    { delays: [0,120000], elapsed: [1000], sends: [0,120000] },
    { delays: [0,85000,170000], elapsed: [1000,30000], sends: [0,85000,175000] },
  ])("waits for both planned and actual deadlines $delays", async ({ delays, elapsed, sends }) => {
    const start = Date.now();
    const schedule = cloudSeaSchedule(delays, delays.length);
    const controller = new AbortController();
    const actual: number[] = [];
    for (let i = 0; i < delays.length; i++) {
      if (i) await vi.advanceTimersByTimeAsync(elapsed[i - 1]);
      const wait = waitCloudSeaDay(schedule, i, today, controller.signal).then(() => actual.push(Date.now() - start));
      if (i) {
        await vi.advanceTimersByTimeAsync(start + sends[i] - Date.now() - 1);
        expect(actual).toHaveLength(i);
        await vi.advanceTimersByTimeAsync(1);
      }
      await wait;
    }
    expect(actual).toEqual(sends);
  });

  it("cancels without leaving timers and refuses a rollover or malformed schedule", async () => {
    expect(() => cloudSeaSchedule([0, 5, 2], 3)).toThrow();
    const controller = new AbortController();
    const schedule = cloudSeaSchedule([0, 120000], 2);
    const wait = waitCloudSeaDay(schedule, 1, today, controller.signal);
    controller.abort();
    await expect(wait).rejects.toMatchObject({ name: "AbortError" });
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(new Date("2026-12-29T15:59:30Z"));
    const midnight = expect(waitCloudSeaDay(cloudSeaSchedule([0,120000], 2), 1, today, new AbortController().signal))
      .rejects.toThrow("日期");
    await vi.advanceTimersByTimeAsync(120000);
    await midnight;
  });

  it("rechecks budget and cooldown at dispatch when another caller consumes the window", async () => {
    const q = await import("@/lib/openMeteoQuota");
    const url = "https://example.test/?latitude=" + Array(30).fill(1).join(",");
    const pack = Array(15).fill(url);
    const upstream = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    const schedule = cloudSeaSchedule(q.projectOpenMeteoDays(pack, 2)?.delays, 2);
    const waiting = waitCloudSeaDay(schedule, 1, today, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(58000);
    await q.requestOpenMeteo(url, {});
    await q.requestOpenMeteo(url, {});
    await vi.advanceTimersByTimeAsync(2000);
    await waiting;
    const run = vi.fn(async () => true);
    await expect(q.withOpenMeteoBatch(pack, run)).rejects.toMatchObject({ limitSource: "local-budget" });
    q.noteOpenMeteoRateLimit("90");
    await expect(q.withOpenMeteoBatch(pack, run)).rejects.toMatchObject({ retryAfterMs: 90000 });
    expect(run).not.toHaveBeenCalled();
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});
