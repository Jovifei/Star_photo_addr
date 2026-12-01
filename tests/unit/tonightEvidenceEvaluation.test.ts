// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  state: { current: {} as Record<string, unknown> },
  evaluateNight: vi.fn(),
  buildDecisionSummary: vi.fn(),
}));

vi.mock("@/lib/store", () => ({
  useStore: () => ({
    state: mocks.state.current,
    addCandidate: vi.fn(),
    removeCandidate: vi.fn(),
    setCloud: vi.fn(),
  }),
}));
vi.mock("@/lib/scoring", () => ({ evaluateNight: mocks.evaluateNight }));
vi.mock("@/lib/nightAstronomyFacts", () => ({ nightAstronomyFacts: () => null }));
vi.mock("@/lib/decisionSummary", () => ({ buildDecisionSummary: mocks.buildDecisionSummary }));
vi.mock("@/components/ObservationDetails", () => ({ default: () => null }));
vi.mock("@/components/StarWindowTable", () => ({ default: () => null }));
vi.mock("@/components/HourlyForecastMatrix", () => ({ default: () => null }));
vi.mock("@/components/workspace/ForecastAvailability", () => ({ default: () => null }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

import TonightEvidence from "@/components/TonightEvidence";

const location = { id: "taizijian", name: "太子尖", latitude: 30.1756, longitude: 118.8997 };
const forecast = {
  locationId: location.id,
  modelLatitude: location.latitude,
  modelLongitude: location.longitude,
  modelElevation: 1500,
  metadata: { model: "gfs", stale: false },
  hourly: [],
};
const evaluation = { hours: [], nightKey: "2026-11-29", score: 75 };

beforeEach(() => {
  mocks.state.current = {
    nightKeys: ["2026-11-28", "2026-11-29"],
    selectedNight: "2026-11-29",
    selectedLocation: location,
    forecast,
    cloudState: { model: "gfs", activeForecastTime: null, activeForecastEpoch: null },
    forecastAvailability: { error: null, lastSuccessAt: null, staleInUse: false },
    candidates: [],
    sample: null,
    loading: false,
  };
  mocks.evaluateNight.mockReturnValue(evaluation);
  mocks.buildDecisionSummary.mockReturnValue({
    locationName: location.name,
    gradeTone: "muted",
    gradeLabel: "测试",
    windowLabel: "测试",
    riskTitle: "测试",
    riskText: "测试",
    updatedLabel: "测试",
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([true, false])("shares one evaluation with the decision summary when compact=%s", (compact) => {
  render(createElement(TonightEvidence, { compact }));

  expect(mocks.evaluateNight).toHaveBeenCalledTimes(1);
  expect(mocks.evaluateNight).toHaveBeenCalledWith(forecast, location, "2026-11-29", 1);
  expect(mocks.buildDecisionSummary).toHaveBeenLastCalledWith(expect.objectContaining({ evaluation }));
});

it.each([true, false])("does not score a forecast from another model when compact=%s", (compact) => {
  mocks.state.current.cloudState = { model: "icon", activeForecastTime: null };
  render(createElement(TonightEvidence, { compact }));

  expect(mocks.evaluateNight).not.toHaveBeenCalled();
  expect(mocks.buildDecisionSummary).toHaveBeenLastCalledWith(expect.objectContaining({ evaluation: null }));
});
