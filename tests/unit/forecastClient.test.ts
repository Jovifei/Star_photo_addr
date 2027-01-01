import { afterEach, describe, expect, it, vi } from "vitest";

const POINT = { latitude: 30.182, longitude: 108.882 };

function payload(model = "icon", sourceFetchedAt = new Date().toISOString()) {
  const fetchedAt = new Date().toISOString();
  const metadata = { source: "Open-Meteo", model, fetchedAt, sourceFetchedAt, stale: false, units: {} };
  return {
    metadata,
    locations: [{
      locationId: "loc-0",
      requestedLatitude: POINT.latitude as number | null | undefined,
      requestedLongitude: POINT.longitude as number | null | undefined,
      modelLatitude: POINT.latitude,
      modelLongitude: POINT.longitude,
      modelElevation: 1402,
      timezone: "Asia/Shanghai",
      utcOffsetSeconds: 28_800,
      fetchedAt,
      metadata,
      hourly: [{ time: "2026-09-13T21:00" }],
    }],
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shared forecast client", () => {
  it("admits an older local GFS file only with its issue, explicit build flag, transport and original clock", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_STARPHOTO_MANUAL_NIGHT", "1");
    let now = Date.parse("2026-12-31T14:30:00Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchedAt = "2026-12-31T14:00:00Z";
    const data = payload("gfs", fetchedAt);
    Object.assign(data.metadata, { fetchedAt, manualNight: true, providerRunAt: "2026-12-31T06:00:00Z",
      timeAxisVersion: "epoch-v1", providerValidationVersion: "open-meteo-hourly-v1" });
    Object.assign(data.locations[0], { fetchedAt, hourly: [{ time: "2026-12-31T22:00", utcOffsetSeconds: 28800,
      epochSeconds: Date.parse(fetchedAt) / 1000 }] });
    const headers = new Headers();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(data, { headers })));
    const { requestForecastResponse } = await import("@/lib/forecastClient");
    const read = () => requestForecastResponse([POINT], "gfs");
    expect((await read()).stale).toBe(true);
    headers.set("X-Star-Weather-Mode", "manual-open-meteo-s3-night");
    expect((await read()).stale).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_STARPHOTO_MANUAL_NIGHT", "0");
    expect((await read()).stale).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_STARPHOTO_MANUAL_NIGHT", "1");
    now += 6 * 3600000;
    expect((await read()).stale).toBe(true);
  });

  it("honors a daily provider cooldown across coordinates and manual refresh", async () => {
    vi.resetModules();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetchMock = vi.fn(async (url: string) => url.includes("cache_only=1") ? Response.json(payload()) : Response.json({ error: "daily quota" }, {
      status: 429, headers: { "Retry-After": "3600" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { requestForecastResponse, forecastRecoveryDelay } = await import("@/lib/forecastClient");
    await expect(requestForecastResponse([POINT], "icon")).rejects.toThrow(/daily quota.*3600 秒后重试/);
    expect(forecastRecoveryDelay([POINT], "icon")).toBe(3600_000 + 1_000);
    now += 3 * 60_000;
    await expect(requestForecastResponse([POINT], "icon", 8, true)).resolves.toMatchObject({ stale: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]![0]).toContain("cache_only=1");
    now += 3600_000;
    await expect(requestForecastResponse([POINT], "icon")).rejects.toThrow(/daily quota.*3600 秒后重试/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("coalesces identical store/grid requests and preserves metadata", async () => {
    vi.resetModules();
    const fetchMock = vi.fn(async () => Response.json(payload()));
    vi.stubGlobal("fetch", fetchMock);
    const { requestForecastResponse } = await import("@/lib/forecastClient");
    const [first, second] = await Promise.all([
      requestForecastResponse([POINT], "icon", 14),
      requestForecastResponse([POINT], "icon", 8),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.data.locations[0]?.metadata?.model).toBe("icon");
    expect(first.data.locations[0]?.metadata?.sourceFetchedAt).toBeTruthy();
    expect(second.data.locations[0]?.metadata?.providerRunAt).toBeNull();
  });

  it("retains a legacy undefined source time as the original fetch time, without inventing a model run", async () => {
    vi.resetModules();
    const body = payload();
    const fetchedAt = body.metadata.fetchedAt;
    delete (body.metadata as { sourceFetchedAt?: string }).sourceFetchedAt;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
    const { requestForecastResponse } = await import("@/lib/forecastClient");
    const result = await requestForecastResponse([POINT], "icon");
    expect(result.stale).toBe(false);
    expect(result.data.metadata?.sourceFetchedAt).toBe(fetchedAt);
    expect(result.data.locations[0]?.metadata?.sourceFetchedAt).toBe(fetchedAt);
    expect(result.data.locations[0]?.metadata?.providerRunAt).toBeNull();
  });

  it.each(["batch", "point"] as const)("does not fill an explicitly null %s source time from fetchedAt", async (scope) => {
    vi.resetModules();
    const body = payload();
    const local = { ...body.locations[0]!.metadata };
    if (scope === "batch") {
      body.metadata = { ...body.metadata, sourceFetchedAt: null as unknown as string };
      delete (local as { sourceFetchedAt?: string }).sourceFetchedAt;
    } else {
      local.sourceFetchedAt = null as unknown as string;
    }
    body.locations[0]!.metadata = local;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
    const { requestForecastResponse } = await import("@/lib/forecastClient");
    const result = await requestForecastResponse([POINT], "icon");
    expect(result.stale).toBe(true);
    expect(result.data.locations[0]?.metadata?.sourceFetchedAt).toBeNull();
    expect(result.data.locations[0]?.metadata?.providerRunAt).toBeNull();
    expect(result.data.locations[0]?.metadata?.stale).toBe(true);
  });

  it("bounds different keys and marks an old source or stale header as unusable", async () => {
    vi.resetModules();
    let active = 0;
    let maximum = 0;
    const old = new Date(Date.now() - 11 * 60_000).toISOString();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 2));
      active -= 1;
      const parsed = new URL(url, "http://localhost");
      const latitude = Number(parsed.searchParams.get("latitude"));
      const body = payload("icon", old);
      body.locations[0]!.modelLatitude = latitude;
      body.locations[0]!.requestedLatitude = latitude;
      body.locations[0]!.requestedLongitude = Number(parsed.searchParams.get("longitude"));
      return Response.json(body, { headers: { "X-Data-Stale": "true" } });
    }));
    const { requestForecastResponse } = await import("@/lib/forecastClient");
    const results = await Promise.all(Array.from({ length: 12 }, (_, index) =>
      requestForecastResponse([{ latitude: 30 + index / 100, longitude: 108.8 }], "icon", 14),
    ));
    expect(maximum).toBeLessThanOrEqual(4);
    expect(results.every((result) => result.stale && result.data.locations[0]?.metadata?.stale)).toBe(true);
  });

  for (const fault of ["missing", "partial", "non-finite", "wrong-slot"] as const) {
    it(`rejects ${fault} request-coordinate identity before any local ID binding`, async () => {
      vi.resetModules();
      const body = payload();
      const location = body.locations[0]!;
      if (fault === "missing") { location.requestedLatitude = undefined; location.requestedLongitude = undefined; }
      if (fault === "partial") location.requestedLatitude = undefined;
      if (fault === "non-finite") location.requestedLatitude = NaN;
      if (fault === "wrong-slot") location.requestedLongitude = POINT.longitude + 1;
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
      const { requestForecastResponse } = await import("@/lib/forecastClient");
      await expect(requestForecastResponse([POINT], "icon")).rejects.toThrow("坐标映射不一致");
    });
  }

  it("retains old API coordinate IDs only when they independently match the request", async () => {
    vi.resetModules();
    const body = payload();
    body.locations[0]!.requestedLatitude = undefined;
    body.locations[0]!.requestedLongitude = undefined;
    body.locations[0]!.locationId = `api-${POINT.latitude.toFixed(5)}-${POINT.longitude.toFixed(5)}`;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
    const { requestForecastResponse } = await import("@/lib/forecastClient");
    await expect(requestForecastResponse([POINT], "icon")).resolves.toMatchObject({ stale: false });
  });
});
