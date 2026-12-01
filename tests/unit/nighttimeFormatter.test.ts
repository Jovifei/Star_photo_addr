import { describe, expect, it, vi } from "vitest";
import { addDays, localDateKey, nightRangeKeys } from "@/lib/nighttime";

describe("UTC calendar arithmetic", () => {
  it("matches Intl across leap days, year boundaries and uncommon years", () => {
    const reference = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
    for (const iso of ["2024-02-29T23:59:59Z", "2026-12-31T23:59:59Z", "1000-01-01T00:00:00Z", "0001-01-01T00:00:00Z", "0000-01-01T00:00:00Z", "+010000-01-01T00:00:00Z"]) {
      const date = new Date(iso);
      expect(localDateKey(date)).toBe(reference.format(date));
    }
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(nightRangeKeys("2026-12-30", 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(() => localDateKey(new Date("invalid"))).toThrow(RangeError);
  });

  it("does not invoke ICU for repeated ordinary UTC date arithmetic", async () => {
    vi.resetModules();
    const { addDays: addUtcDays } = await import("@/lib/nighttime");
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    try {
      for (let i = 0; i < 100; i++) expect(addUtcDays("2026-12-31", 1)).toBe("2027-01-01");
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});
describe("reusable date-key formatter", () => {
  it("reuses one timezone formatter across distinct dates and preserves calendar boundaries", () => {
    const Original = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) { return new Original(locales, options); });
    try {
      expect(localDateKey(new Date("2026-10-01T12:00:00Z"), "Pacific/Auckland")).toBe("2026-10-02");
      expect(localDateKey(new Date("2026-12-31T12:00:00Z"), "Pacific/Auckland")).toBe("2027-01-01");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(localDateKey(new Date("2026-12-31T12:00:00Z"), "America/New_York")).toBe("2026-12-31");
      expect(spy).toHaveBeenCalledTimes(2);
      expect(() => localDateKey(new Date("invalid"), "Pacific/Auckland")).toThrow(RangeError);
      expect(() => localDateKey(new Date(), "Invalid/Timezone")).toThrow(RangeError);
    } finally { spy.mockRestore(); }
  });
});

describe("reusable calendar and hour formatters", () => {
  it("reuses the weekday formatter without caching labels", async () => {
    vi.resetModules();
    const { formatCalendarDate } = await import("@/lib/nighttime");
    const Original = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) { return new Original(locales, options); });
    try {
      expect(formatCalendarDate("2026-11-28")).toBe("11月28日 周六");
      expect(formatCalendarDate("2026-11-29")).toBe("11月29日 周日");
      expect(spy).toHaveBeenCalledTimes(1);
    } finally { spy.mockRestore(); }
  });

  it("shares hour formatters by timezone while respecting DST transitions", async () => {
    vi.resetModules();
    const { currentNightKey, initialForecastTime, nextNightKeys } = await import("@/lib/nighttime");
    const Original = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) { return new Original(locales, options); });
    try {
      const before = new Date("2026-03-08T06:30:00Z");
      const after = new Date("2026-03-08T07:30:00Z");
      expect(initialForecastTime(before, "America/New_York")).toBe("2026-03-08T01:00");
      expect(initialForecastTime(after, "America/New_York")).toBe("2026-03-08T03:00");
      expect(currentNightKey(after, "America/New_York")).toBe("2026-03-07");
      expect(nextNightKeys(1, after)).toEqual(["2026-03-08"]);
      expect(initialForecastTime(after)).toBe("2026-03-08T15:00");
      const hourConstructors = spy.mock.calls.filter(([, options]) => options?.hour === "2-digit");
      expect(hourConstructors).toHaveLength(2);
    } finally { spy.mockRestore(); }
  });
});
