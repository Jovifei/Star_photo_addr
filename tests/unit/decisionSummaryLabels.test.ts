// @vitest-environment jsdom
import { createElement, Fragment } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/store", () => ({ useStore: () => ({ state: {
  nightKeys: ["2026-11-28"], selectedNight: "2026-11-28", selectedLocation: null, forecast: null,
  cloudState: { model: "best_match", activeForecastTime: null }, loading: false,
  forecastAvailability: { error: null, lastSuccessAt: null, staleInUse: false },
} }) }));

import DecisionSummary from "@/components/workspace/DecisionSummary";

afterEach(cleanup);

it("gives each simultaneously mounted decision summary its own title", () => {
  render(createElement(Fragment, null, createElement(DecisionSummary, { evaluation: null }), createElement(DecisionSummary, { evaluation: null })));
  const summaries = screen.getAllByTestId("observation-reason-card");
  expect(summaries).toHaveLength(2);
  const titleIds = summaries.map((summary) => {
    const title = summary.querySelector("h2");
    expect(title).not.toBeNull();
    expect(title!.id).not.toBe("");
    expect(summary.getAttribute("aria-labelledby")).toBe(title!.id);
    expect(document.getElementById(title!.id)).toBe(title);
    return title!.id;
  });
  expect(new Set(titleIds).size).toBe(2);
  expect(screen.getAllByRole("region", { name: "选择一个地点" })).toHaveLength(2);
});
