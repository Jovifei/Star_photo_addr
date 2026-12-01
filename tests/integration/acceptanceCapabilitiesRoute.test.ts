import { expect, it, vi } from "vitest";
import { GET } from "@/app/api/acceptance-capabilities/route";
import { OBSERVING_SITES } from "@/lib/observingSites";
import { CLOUD_SEA_SITES } from "@/lib/cloudseaSites";
it("declares cache-only support without fetching suppliers or probing weather routes", async () => {
  const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
  try {
    const response = GET();
    expect(response.headers.get("cache-control")).toContain("no-store");
    const payload = await response.json();
    expect(payload).toMatchObject({ app: "star-weather-planner", cacheOnlyVersion: 1, products: ["surface", "pressure", "fireglow", "cloudsea"] });
    expect(payload.siteCatalog).toEqual({ version: 1, fireglow: OBSERVING_SITES.map((site) => site.id), cloudsea: CLOUD_SEA_SITES.map((site) => site.id) });
    expect(payload.siteCatalog.fireglow).toHaveLength(282);
    expect(payload.siteCatalog.cloudsea).toHaveLength(54);
    expect(new Set(payload.siteCatalog.fireglow).size).toBe(282);
    expect(new Set(payload.siteCatalog.cloudsea).size).toBe(54);
    expect([...payload.siteCatalog.fireglow, ...payload.siteCatalog.cloudsea].every((id: string) => /^[a-z0-9][a-z0-9-]{0,100}$/.test(id))).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});
