import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); vi.unstubAllEnvs(); });

describe("provider quota cooldown", () => {
  it("preserves a daily cooldown over a process restart without accepting an excessive deadline", async () => {
    vi.resetModules();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "quota-test-"));
    vi.stubEnv("OBSERVING_SNAPSHOT_DIR", directory);
    vi.stubEnv("FINDER_ENABLE_DISK_CACHE", "1");
    try {
      const first = await import("@/lib/forecast");
      first.noteOpenMeteoRateLimit("3600", "Daily API request limit exceeded");
      vi.resetModules();
      const restarted = await import("@/lib/forecast");
      expect(restarted.currentOpenMeteoRateLimit()?.dailyLimit).toBe(true);
      expect(restarted.currentOpenMeteoRateLimit()!.retryAfterMs).toBeLessThanOrEqual(3_600_000);
      fs.writeFileSync(path.join(directory, "weather-quota-cooldown-v1.json"), JSON.stringify({ version: 1, until: Date.now() + 2 * 86_400_000, dailyLimit: true }));
      vi.resetModules();
      expect((await import("@/lib/forecast")).currentOpenMeteoRateLimit()).toBeNull();
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("stops all provider calls for a daily quota window", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const { noteOpenMeteoRateLimit, withOpenMeteoProviderSlot } = await import("@/lib/forecast");
    const error = noteOpenMeteoRateLimit(null, "Daily API request limit exceeded. Please try again tomorrow.");
    expect(error.dailyLimit).toBe(true);
    expect(error.retryAfterMs).toBe(86_400_000);
    const request = vi.fn(async () => "ok");
    await vi.advanceTimersByTimeAsync(120_000);
    await expect(withOpenMeteoProviderSlot(request)).rejects.toMatchObject({ dailyLimit: true });
    expect(request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(86_280_000);
    await expect(withOpenMeteoProviderSlot(request)).resolves.toBe("ok");
  });

  it("honors an explicit daily quota reset supplied by the provider", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const { noteOpenMeteoRateLimit } = await import("@/lib/forecast");
    expect(noteOpenMeteoRateLimit("3600", "Daily API request limit exceeded").retryAfterMs).toBe(3_600_000);
  });

  it("preserves long provider Retry-After even when the rate-limit reason is missing", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const { noteOpenMeteoRateLimit, withOpenMeteoProviderSlot } = await import("@/lib/forecast");
    expect(noteOpenMeteoRateLimit("3600").retryAfterMs).toBe(3_600_000);
    await vi.advanceTimersByTimeAsync(120_000);
    const request = vi.fn(async () => "ok");
    await expect(withOpenMeteoProviderSlot(request)).rejects.toMatchObject({ dailyLimit: false });
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the longest Retry-After when a local refresh cooldown overlaps provider quota", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const {
      noteOpenMeteoRateLimit,
      openMeteoRateLimitHeaders,
    } = await import("@/lib/forecast");
    noteOpenMeteoRateLimit("3600", "Daily API request limit exceeded");
    expect(openMeteoRateLimitHeaders(60)).toEqual({
      "Retry-After": "3600",
      "X-Weather-Limit": "daily",
    });
    expect(openMeteoRateLimitHeaders(7200)).toEqual({
      "Retry-After": "7200",
      "X-Weather-Limit": "daily",
    });
  });

  it("keeps temporary concurrency limits short and obeys Retry-After", async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const { noteOpenMeteoRateLimit, withOpenMeteoProviderSlot } = await import("@/lib/forecast");
    expect(noteOpenMeteoRateLimit("60", "Too many concurrent requests").retryAfterMs).toBe(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(withOpenMeteoProviderSlot(async () => "ok")).resolves.toBe("ok");
  });
});

describe("shared free-tier forecast budget", () => {
  function probeUrl(locations = 1, fields = 1) {
    const params = new URLSearchParams({
      latitude: Array(locations).fill(30).join(","),
      longitude: Array(locations).fill(120).join(","),
      hourly: Array.from({ length: fields }, (_, index) => "field_" + index).join(","),
      forecast_days: "1",
    });
    return "https://api.open-meteo.com/v1/forecast?" + params;
  }

  it("counts locations and fields before dispatch and recovers when the minute rolls off", async () => {
    vi.useFakeTimers();
    const { requestOpenMeteo } = await import("@/lib/openMeteoQuota");
    const upstream = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    for (let batch = 0; batch < 3; batch += 1) await requestOpenMeteo(probeUrl(18, 75), {});
    await expect(requestOpenMeteo(probeUrl(18, 75), {})).rejects.toMatchObject({
      limitSource: "local-budget", retryAfterMs: 60_000,
    });
    await requestOpenMeteo(probeUrl(), {});
    expect(upstream).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(60_000);
    await requestOpenMeteo(probeUrl(18, 75), {});
    expect(upstream).toHaveBeenCalledTimes(5);
  });

  it("keeps two active bodies, removes a canceled waiter and closes admission on a streamed upstream 429", async () => {
    const { requestOpenMeteo, openMeteoRateLimitHeaders } = await import("@/lib/openMeteoQuota");
    let finish429!: () => void;
    let finish200!: () => void;
    const rateLimited = new Promise((resolve) => {
      finish429 = () => resolve({ reason: "Daily API request limit exceeded" });
    });
    const successful = new Promise((resolve) => {
      finish200 = () => resolve({});
    });
    const upstream = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429, headers: new Headers({ "Retry-After": "90" }), json: () => rateLimited })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => successful });
    vi.stubGlobal("fetch", upstream);
    const url = probeUrl();
    const first = requestOpenMeteo(url, {});
    const firstOutcome = first.catch((error: unknown) => error);
    const second = requestOpenMeteo(url, {});
    const controller = new AbortController();
    const canceled = expect(requestOpenMeteo(url, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    const suppressed = expect(requestOpenMeteo(url, {})).rejects.toMatchObject({ limitSource: "provider-cooldown" });
    expect(upstream).toHaveBeenCalledTimes(2);
    controller.abort();
    await canceled;
    finish200();
    expect((await second).status).toBe(200);
    await suppressed;
    finish429();
    const error = await firstOutcome;
    const { OpenMeteoRateLimitError } = await import("@/lib/openMeteoQuota");
    expect(error).toBeInstanceOf(OpenMeteoRateLimitError);
    expect(error).toMatchObject({ limitSource: "upstream-429", dailyLimit: true });
    expect(openMeteoRateLimitHeaders(null, error as InstanceType<typeof OpenMeteoRateLimitError>)).toMatchObject({
      "Retry-After": "90", "X-Weather-Limit": "daily", "X-Weather-Limit-Source": "upstream-429",
    });
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("times out waiting before dispatch when a provider body stays open", async () => {
    vi.useFakeTimers();
    const { requestOpenMeteo } = await import("@/lib/openMeteoQuota");
    let release!: () => void;
    const body = new Promise((resolve) => { release = () => resolve({}); });
    const upstream = vi.fn(async () => ({ ok: true, status: 200, json: () => body }));
    vi.stubGlobal("fetch", upstream);
    const first = requestOpenMeteo(probeUrl(), {});
    const second = requestOpenMeteo(probeUrl(), {});
    const waited = expect(requestOpenMeteo(probeUrl(), {})).rejects.toMatchObject({ limitSource: "local-queue" });
    await vi.advanceTimersByTimeAsync(10_000);
    await waited;
    release();
    await Promise.all([first, second]);
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});
