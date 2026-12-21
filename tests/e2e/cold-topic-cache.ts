import type { Route } from "@playwright/test";

/** These scenarios start with an empty snapshot cache, separate from the active load. */
export function replyToColdTopicCache(route: Route): Promise<void> | undefined {
  const query = new URL(route.request().url()).searchParams;
  if (query.get("cache_only") !== "1") return;
  return route.fulfill({ status: 429, headers: { "Retry-After": "60" }, json: { error: "cache-only-miss" } });
}
