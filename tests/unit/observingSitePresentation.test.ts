import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("@/lib/hourScore");
  vi.doUnmock("astronomy-engine");
  vi.resetModules();
});

it("loads presentation without loading scoring or the astronomy engine", async () => {
  const hourScore = vi.fn(() => { throw new Error("scoring must not load"); });
  const astronomy = vi.fn(() => { throw new Error("astronomy must not load"); });
  vi.doMock("@/lib/hourScore", hourScore);
  vi.doMock("astronomy-engine", astronomy);
  vi.resetModules();
  const presentation = await import("@/lib/observingSitePresentation");
  expect(presentation.OBSERVING_SITE_COUNT).toBe(presentation.OBSERVING_SITES.length);
  expect(presentation.OBSERVING_SITES.length).toBeGreaterThan(0);
  expect(presentation.snapshotScoreAtTime(null, "none")).toBeNull();
  expect(hourScore).not.toHaveBeenCalled();
  expect(astronomy).not.toHaveBeenCalled();
});

it("preserves the old public exports and shares the same catalog and helpers", async () => {
  const old = await import("@/lib/observingSites");
  const presentation = await import("@/lib/observingSitePresentation");
  for (const key of ["OBSERVING_SITES", "OBSERVING_SITE_COUNT", "DEFAULT_RECOMMENDATION_THRESHOLD", "MAX_SHORTLIST_SIZE", "finderLocationToObservingSite", "observingSiteToLocation", "snapshotScoreAtTime", "recommendationLabel", "recommendationColor"] as const) {
    expect(old[key]).toBe(presentation[key]);
  }
  expect(typeof old.scoreObservingSite).toBe("function");
  expect(typeof old.scoreObservingSiteAtTime).toBe("function");
  expect(typeof old.findBestContiguousWindow).toBe("function");
  expect(typeof old.buildObservationSnapshot).toBe("function");
});
