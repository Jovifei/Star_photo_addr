import { describe, it, expect } from "vitest";
import { FINDER_LOCATIONS } from "../../src/data/observingSites/catalog";
import elevationIndex from "../../src/data/observingSites/elevation-index.json";
import { resolveElevation } from "../../src/lib/elevationLookup";

describe("elevation lookup", () => {
  it("resolves curated elevation for famous peaks", () => {
    expect(resolveElevation("太子尖")).toBe(1557);
    expect(resolveElevation("牵牛岗")).toBe(1490);
    expect(resolveElevation("天荒坪")).toBe(980);
    expect(resolveElevation("牛背山")).toBe(3660);
  });

  it("preserves positive raw elevation", () => {
    expect(resolveElevation("任意地点", 234)).toBe(234);
  });

  it("preserves an explicitly supplied sea-level elevation", () => {
    expect(resolveElevation("太子尖", 0)).toBe(0);
  });

  it("does not present missing elevation as sea level", () => {
    expect(resolveElevation("未知小点")).toBeNull();
  });

  it("does not borrow a nearby peak elevation for a sampled coordinate", () => {
    expect(resolveElevation("浙江 · 太子尖驿站附近取样点")).toBeNull();
  });

  it("resolves exact normalized names using either source", () => {
    expect(resolveElevation(" 太子尖 ")).toBe(1557);
    expect(resolveElevation(" 开化暗夜公园 ")).toBe(432);
  });

  it("keeps the generated index in sync with unique valid catalog names", () => {
    const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase("zh-CN").replace(/[\s·・,，。_-]+/g, "");
    const sites = FINDER_LOCATIONS.filter(({ elevation }) => elevation != null && Number.isFinite(elevation) && elevation >= -500 && elevation <= 9000);
    const names = new Set(sites.flatMap((site) => [normalize(site.name), normalize(site.area ?? "")]).filter(Boolean));
    const expected = {} as Record<string, number>;
    for (const name of names) {
      const matching = sites.filter((site) => normalize(site.name) === name || normalize(site.area ?? "") === name);
      if (matching.length === 1) expected[name] = Math.round(matching[0].elevation!);
    }
    expect(elevationIndex).toEqual(expected);
  });
});
