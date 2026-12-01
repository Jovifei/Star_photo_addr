import { afterEach, describe, expect, it, vi } from "vitest";
import { formatSourceUpdateTime } from "@/lib/sourceTime";

afterEach(() => vi.unstubAllEnvs());

describe("source update time display", () => {
  it("does no formatter work for imports or unknown times, then reuses the first valid formatter", async () => {
    vi.resetModules();
    const NativeFormatter = Intl.DateTimeFormat;
    const constructor = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (...args) {
      return new NativeFormatter(...args);
    });
    try {
      const { formatSourceUpdateTime: format } = await import("@/lib/sourceTime");
      expect(constructor).not.toHaveBeenCalled();
      for (const value of [null, undefined, "", "not-a-date"]) expect(format(value)).toBeNull();
      expect(constructor).not.toHaveBeenCalled();
      expect(format("2026-10-03T05:15:00Z")).toBe("13:15");
      expect(format("2026-10-03T16:05:00Z")).toBe("00:05");
      expect(constructor).toHaveBeenCalledTimes(1);
    } finally { constructor.mockRestore(); vi.resetModules(); }
  });
  it.each(["UTC", "America/Los_Angeles", "Asia/Shanghai"])(
    "keeps China-time labels under the %s process timezone",
    (timezone) => {
      vi.stubEnv("TZ", timezone);
      expect(formatSourceUpdateTime("2026-10-03T05:15:00.573Z")).toBe("13:15");
      expect(formatSourceUpdateTime("2026-10-03T13:15:00.573+08:00")).toBe("13:15");
      expect(formatSourceUpdateTime("2026-10-03T16:05:00Z")).toBe("00:05");
    },
  );

  it.each([null, undefined, "", "not-a-date"])(
    "leaves absent or invalid timestamps unknown: %s",
    (value) => expect(formatSourceUpdateTime(value)).toBeNull(),
  );
});
