import { afterEach, expect, it, vi } from "vitest";
import { fetchWithRetry } from "../../scripts/live-smoke-fetch.mjs";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits for the supplier's Retry-After and reuses the same forecast request", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T00:00:00Z"));
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "Retry-After": "Tue, 01 Dec 2026 00:00:07 GMT" } }))
    .mockResolvedValueOnce(new Response("ok"));
  vi.stubGlobal("fetch", fetch);
  const url = "http://127.0.0.1/forecast?model=example";
  const result = fetchWithRetry(url);
  await vi.advanceTimersByTimeAsync(6_999);
  expect(fetch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(await (await result).text()).toBe("ok");
  expect(fetch.mock.calls.map(([requested]) => requested)).toEqual([url, url]);
});

it("fails on persistent 503 after bounded waits", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  const rejected = expect(fetchWithRetry("http://127.0.0.1/forecast")).rejects.toThrow("HTTP 503");
  await vi.advanceTimersByTimeAsync(49_999);
  expect(fetch).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  await rejected;
  expect(fetch).toHaveBeenCalledTimes(4);
});

it("fails instead of retrying before a supplier cooldown outside the budget", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 503, headers: { "Retry-After": "61" } }));
  vi.stubGlobal("fetch", fetch);
  await expect(fetchWithRetry("http://127.0.0.1/forecast")).rejects.toThrow("Retry-After=61");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("fails fast on a rejected request rather than retrying the same invalid input", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 400 }));
  vi.stubGlobal("fetch", fetch);
  await expect(fetchWithRetry("http://127.0.0.1/forecast")).rejects.toThrow("HTTP 400");
  expect(fetch).toHaveBeenCalledTimes(1);
});
