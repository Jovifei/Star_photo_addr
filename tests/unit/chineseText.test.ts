import { describe, expect, it } from "vitest";
import { normalizeLocationTexts, toSimplifiedChinese } from "@/lib/chineseText";
import { DEFAULT_CANDIDATE_SEEDS, MAX_SHORTLIST_SIZE } from "@/lib/constants";
import { dedupeLocationIdentities } from "@/lib/locationIdentity";

describe("toSimplifiedChinese", () => {
  it("converts traditional place names from GeoNames", () => {
    expect(toSimplifiedChinese("臨安區")).toBe("临安区");
    expect(toSimplifiedChinese("溪頭")).toBe("溪头");
    expect(toSimplifiedChinese("臺灣省")).toBe("台湾省");
  });

  it("leaves simplified and non-CJK text untouched", () => {
    expect(toSimplifiedChinese("太子街")).toBe("太子街");
    expect(toSimplifiedChinese("Hangzhou")).toBe("Hangzhou");
  });

  it("passes through null and undefined without throwing", () => {
    expect(toSimplifiedChinese(null)).toBeNull();
    expect(toSimplifiedChinese(undefined)).toBeUndefined();
    expect(toSimplifiedChinese("")).toBe("");
  });
});

describe("normalizeLocationTexts", () => {
  it("normalizes name, province and area together", () => {
    expect(
      normalizeLocationTexts({ id: "x", name: "霧峰區", province: "臺灣省", area: "溪頭" }),
    ).toEqual({ id: "x", name: "雾峰区", province: "台湾省", area: "溪头" });
  });

  it("returns the same object reference when nothing changes", () => {
    const location = { id: "x", name: "太子街" };
    expect(normalizeLocationTexts(location)).toBe(location);
  });

  it("keeps coordinate deduplication and the shortlist cap stable when normalization is delayed", () => {
    const traditional = { ...DEFAULT_CANDIDATE_SEEDS[0], id: "traditional", name: "臺灣" };
    const simplified = { ...DEFAULT_CANDIDATE_SEEDS[0], id: "simplified", name: "台湾" };
    const tail = Array.from({ length: 5 }, (_, index) => ({
      ...DEFAULT_CANDIDATE_SEEDS[0], id: `tail-${index}`, name: `地点${index}`, latitude: 40 + index, longitude: 10,
    }));
    const saved = [traditional, simplified, ...DEFAULT_CANDIDATE_SEEDS.slice(1), ...tail];
    const previous = dedupeLocationIdentities(saved.map(normalizeLocationTexts)).slice(0, MAX_SHORTLIST_SIZE);
    const delayed = dedupeLocationIdentities(saved).slice(0, MAX_SHORTLIST_SIZE).map(normalizeLocationTexts);
    expect(delayed).toEqual(previous);
    expect(delayed).toHaveLength(MAX_SHORTLIST_SIZE);
    expect(delayed.map((candidate) => candidate.id)).toContain("tail-2");
    expect(delayed.map((candidate) => candidate.id)).not.toContain("tail-3");
  });
});
