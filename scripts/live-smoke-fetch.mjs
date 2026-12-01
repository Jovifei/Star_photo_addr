import { retryAfterDelay } from "./observing-snapshot-worker-utils.mjs";

const overloadBackoffMs = [5_000, 15_000, 30_000];

export async function fetchWithRetry(url, options = {}, attempts = 4) {
  let waitBudgetMs = 60_000;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25_000);
    let retryable = true;
    let waitMs = 500 * 2 ** (attempt - 1);
    let retryAfter;
    let failure;
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
        cache: "no-store",
        headers: {
          Accept: "application/json,application/xml,text/xml,image/*,*/*;q=0.8",
          "User-Agent": "star-weather-planner-live-smoke/0.3.1",
          ...(options.headers ?? {}),
        },
      });
      if (response.ok) return response;

      retryAfter = response.headers.get("Retry-After");
      retryable = [408, 500, 502, 503, 504].includes(response.status);
      if (response.status === 429) {
        throw new Error(`HTTP 429; supplier cooldown: Retry-After=${retryAfter ?? "unknown"}; no automatic retry`);
      }
      if ([502, 503, 504].includes(response.status)) {
        waitMs = overloadBackoffMs[attempt - 1] ?? overloadBackoffMs.at(-1);
      }
      waitMs = Math.max(waitMs, retryAfterDelay(retryAfter));
      const detail = (await response.text().catch(() => "")).slice(0, 180);
      throw new Error(`HTTP ${response.status}${detail ? ` · ${detail}` : ""}`);
    } catch (error) {
      failure = error;
    } finally {
      clearTimeout(timeout);
    }

    if (!retryable || attempt === attempts) throw failure;
    // Stop if the supplier requires a longer wait than this probe can afford.
    if (waitMs > waitBudgetMs) {
      throw new Error(`${failure.message}; Retry-After=${retryAfter ?? "unknown"}; retry wait budget exhausted`, { cause: failure });
    }
    waitBudgetMs -= waitMs;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  throw new Error("Live probe requires at least one attempt");
}
