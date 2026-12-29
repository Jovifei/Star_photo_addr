import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.resetModules(); vi.unstubAllEnvs(); });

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

  function durableQuota() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "quota-ledger-test-"));
    vi.stubEnv("OBSERVING_SNAPSHOT_DIR", directory);
    vi.stubEnv("FINDER_ENABLE_DISK_CACHE", "1");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    return directory;
  }

  const day = Array.from({ length: 3 }, () => [probeUrl(18, 75), probeUrl(18, 6)]).flat();

  it("records shadow estimates separately from actual usage and never logs URLs", async () => {
    vi.stubEnv("STARPHOTO_BATCH_BUDGET", "shadow");
    vi.stubEnv("STARPHOTO_OPEN_METEO_METRICS", "1");
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const q = await import("@/lib/openMeteoQuota");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    await q.withOpenMeteoBatch(day, async ticket => {
      for (const url of day) await q.requestOpenMeteo(url, {}, 1, ticket);
    });
    expect(log).toHaveBeenCalledWith("[open-meteo-batch]", { shadow: true, estimate: 459, delay: 0, dispatched: 459 });
    expect(JSON.stringify(log.mock.calls)).not.toContain("latitude=");
  });

  it("projects two days without sending or charging, and protects a live reservation from other routes and retries", async () => {
    const q = await import("@/lib/openMeteoQuota");
    const provider = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", provider);
    expect(q.projectOpenMeteoDays(day, 2)).toEqual({ units: 918, delays: [0, 60000] });
    expect(q.projectOpenMeteoDays(day, 3)?.delays).toEqual([0, 60000, 120000]);
    await q.withOpenMeteoBatch(day, async ticket => {
      await expect(q.withOpenMeteoBatch(day, async () => "busy")).rejects.toMatchObject({ limitSource: "local-budget" });
      await expect(q.requestOpenMeteo(day[0], {})).rejects.toMatchObject({ limitSource: "local-budget" });
      await expect(q.requestOpenMeteo(day[0], {}, 2, ticket)).rejects.toMatchObject({ limitSource: "local-budget" });
      expect(provider).not.toHaveBeenCalled();
      await Promise.all(day.map(url => q.requestOpenMeteo(url, {}, 1, ticket)));
      expect(ticket).toMatchObject({ remaining: 0, dispatched: 4590 });
    });
    expect(provider).toHaveBeenCalledTimes(6);
  });

  it("releases only unspent credits on cancel and keeps the charged attempt after restart", async () => {
    const directory = durableQuota();
    const provider = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", provider);
    try {
      const q = await import("@/lib/openMeteoQuota");
      await expect(q.withOpenMeteoBatch(day, async ticket => {
        await q.requestOpenMeteo(day[0], {}, 1, ticket);
        return q.requestOpenMeteo(day[1], { signal: AbortSignal.abort() }, 1, ticket);
      })).rejects.toMatchObject({ name: "AbortError" });
      await q.requestOpenMeteo(day[0], {});
      vi.resetModules();
      const restarted = await import("@/lib/openMeteoQuota");
      await expect(restarted.withOpenMeteoBatch(day, async () => null)).rejects.toMatchObject({ retryAfterMs: 60_000 });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fs.readFileSync(path.join(directory, "weather-quota-ledger-v1.json"), "utf8")).monthWeight).toBe(2700);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("keeps minute dispatches across restart and reserves before calling the provider", async () => {
    const directory = durableQuota();
    const upstream = vi.fn(async () => {
      const ledger = JSON.parse(fs.readFileSync(path.join(directory, "weather-quota-ledger-v1.json"), "utf8"));
      expect(ledger.dispatched.at(-1)).toEqual({ at: Date.now(), weight: 1350 });
      return Response.json({});
    });
    vi.stubGlobal("fetch", upstream);
    try {
      const first = await import("@/lib/openMeteoQuota");
      for (let i = 0; i < 3; i++) await first.requestOpenMeteo(probeUrl(18, 75), {});
      expect(fs.existsSync(path.join(directory, "weather-quota-ledger-v1.json"))).toBe(true);
      vi.resetModules();
      const restarted = await import("@/lib/openMeteoQuota");
      await expect(restarted.requestOpenMeteo(probeUrl(18, 75), {})).rejects.toMatchObject({ limitSource: "local-budget" });
      expect(upstream).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(60_000);
      await restarted.requestOpenMeteo(probeUrl(18, 75), {});
      expect(upstream).toHaveBeenCalledTimes(4);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it.each([
    { name: "hour", entries: 29, age: 61_000, expiresIn: 3_539_000 },
    { name: "day", entries: 51, age: 7_200_000, expiresIn: 79_200_000 },
  ])("restores the $name weighted window at restart", async ({ entries, age, expiresIn }) => {
    const directory = durableQuota();
    const now = Date.now();
    const ledger = { version: 1, updatedAt: now, month: "2026-12", monthWeight: entries * 1350,
      dispatched: Array.from({ length: entries }, () => ({ at: now - age, weight: 1350 })) };
    fs.writeFileSync(path.join(directory, "weather-quota-ledger-v1.json"), JSON.stringify(ledger));
    const upstream = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    try {
      const quota = await import("@/lib/openMeteoQuota");
      await expect(quota.requestOpenMeteo(probeUrl(18, 75), {})).rejects.toMatchObject({ limitSource: "local-budget", retryAfterMs: expiresIn });
      expect(upstream).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(expiresIn);
      await quota.requestOpenMeteo(probeUrl(18, 75), {});
      expect(upstream).toHaveBeenCalledTimes(1);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("restores the monthly budget and resets only at Shanghai month rollover", async () => {
    const directory = durableQuota();
    fs.writeFileSync(path.join(directory, "weather-quota-ledger-v1.json"), JSON.stringify({
      version: 1, updatedAt: Date.now(), month: "2026-12", monthWeight: 2_399_000, dispatched: [],
    }));
    const upstream = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    try {
      const quota = await import("@/lib/openMeteoQuota");
      await expect(quota.requestOpenMeteo(probeUrl(18, 75), {})).rejects.toMatchObject({ limitSource: "local-budget" });
      expect(upstream).not.toHaveBeenCalled();
      await quota.requestOpenMeteo(probeUrl(100), {});
      vi.resetModules();
      const atLimit = await import("@/lib/openMeteoQuota");
      await expect(atLimit.requestOpenMeteo(probeUrl(), {})).rejects.toMatchObject({ limitSource: "local-budget" });
      expect(upstream).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date("2026-12-31T16:00:00Z"));
      await atLimit.requestOpenMeteo(probeUrl(18, 75), {});
      expect(upstream).toHaveBeenCalledTimes(2);
      vi.resetModules();
      const reloaded = await import("@/lib/openMeteoQuota");
      await reloaded.requestOpenMeteo(probeUrl(), {});
      const saved = JSON.parse(fs.readFileSync(path.join(directory, "weather-quota-ledger-v1.json"), "utf8"));
      expect(saved).toMatchObject({ month: "2027-01", monthWeight: 1360 });
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("blocks every provider dispatch when a persisted ledger is corrupt or cannot be written", async () => {
    const directory = durableQuota();
    const filename = path.join(directory, "weather-quota-ledger-v1.json");
    fs.writeFileSync(filename, "{broken");
    const upstream = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    try {
      const invalid = await import("@/lib/openMeteoQuota");
      await expect(invalid.requestOpenMeteo(probeUrl(), {})).rejects.toMatchObject({ limitSource: "local-storage" });
      expect(upstream).not.toHaveBeenCalled();
      fs.writeFileSync(filename, JSON.stringify({
        version: 1, updatedAt: Date.now(), month: "2026-11", monthWeight: 0, dispatched: [],
      }));
      vi.resetModules();
      const inconsistent = await import("@/lib/openMeteoQuota");
      await expect(inconsistent.requestOpenMeteo(probeUrl(), {})).rejects.toMatchObject({ limitSource: "local-storage" });
      expect(upstream).not.toHaveBeenCalled();
      fs.unlinkSync(filename);
      vi.resetModules();
      const unwritable = await import("@/lib/openMeteoQuota");
      vi.spyOn(fs, "renameSync").mockImplementation(() => { throw new Error("disk unavailable"); });
      await expect(unwritable.requestOpenMeteo(probeUrl(), {})).rejects.toMatchObject({ limitSource: "local-storage" });
      expect(upstream).not.toHaveBeenCalled();
    } finally { vi.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("fails closed when the process clock moves backward after a recorded dispatch", async () => {
    const directory = durableQuota();
    const now = Date.now();
    const upstream = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    try {
      const quota = await import("@/lib/openMeteoQuota");
      await quota.requestOpenMeteo(probeUrl(), {});
      vi.setSystemTime(now - 1_000);
      await expect(quota.requestOpenMeteo(probeUrl(), {})).rejects.toMatchObject({ limitSource: "local-storage" });
      expect(upstream).toHaveBeenCalledTimes(1);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

  it("rejects a ledger with dispatches newer than its committed timestamp", async () => {
    const directory = durableQuota();
    const now = Date.now();
    fs.writeFileSync(path.join(directory, "weather-quota-ledger-v1.json"), JSON.stringify({
      version: 1, updatedAt: now - 1_000, month: "2026-12", monthWeight: 10,
      dispatched: [{ at: now, weight: 10 }],
    }));
    const upstream = vi.fn(async () => Response.json({}));
    vi.stubGlobal("fetch", upstream);
    try {
      const quota = await import("@/lib/openMeteoQuota");
      await expect(quota.requestOpenMeteo(probeUrl(), {})).rejects.toMatchObject({ limitSource: "local-storage" });
      expect(upstream).not.toHaveBeenCalled();
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });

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
