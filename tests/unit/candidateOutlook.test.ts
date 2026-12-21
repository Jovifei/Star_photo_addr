// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CandidateList from "@/components/CandidateList";
import { projectCandidateNight } from "@/lib/candidateNightEvidence";
import { nightRangeKeys } from "@/lib/nighttime";
import type { CityCandidate, LocationForecast } from "@/lib/types";

const { getForecast, selectCatalogNight, useCandidateForecasts } = vi.hoisted(() => ({
  getForecast: vi.fn(),
  selectCatalogNight: vi.fn(),
  useCandidateForecasts: vi.fn(),
}));
vi.mock("@/hooks/useCandidateForecasts", () => ({ useCandidateForecasts }));
vi.mock("@/lib/store", () => ({
  cachedForecast: (_cache: unknown, id: string) => getForecast(id),
  useStore: () => ({
    selectNight: vi.fn(),
    selectCatalogNight,
    setCandidates: vi.fn(),
    state: {
      catalogNightKeys: nightKeys,
      catalogSelectedNight: nightKeys[1],
      forecastCache: new Map(),
      selectedLocation: null,
      forecast: null,
      candidateForecastModel: "best_match",
    },
  }),
}));

const nightKeys = nightRangeKeys("2026-12-02", 4);
const candidates: CityCandidate[] = ["近山", "远山", "缺测点"].map((name, index) => ({
  id: String(index),
  name,
  latitude: 30,
  longitude: 102,
  elevation: 1000,
  province: "四川",
  adcode: 510100,
  city: "成都",
  bortle: 4,
  kind: "curated",
  note: "fixture",
}));

function makeForecast(candidate: CityCandidate, clouds: [number | null, number | null], stale = false): LocationForecast {
  const fetchedAt = new Date().toISOString();
  return {
    locationId: candidate.id,
    requestedLatitude: candidate.latitude,
    requestedLongitude: candidate.longitude,
    modelLatitude: candidate.latitude,
    modelLongitude: candidate.longitude,
    modelElevation: candidate.elevation ?? 0,
    timezone: "Asia/Shanghai",
    utcOffsetSeconds: 28_800,
    fetchedAt,
    metadata: { model: "best_match", source: "Open-Meteo", fetchedAt, stale, units: {} },
    hourly: clouds.flatMap((cloud, index) =>
      Array.from({ length: 10 }, (_, hour) => ({
        time: hour < 4
          ? nightKeys[index + 1] + "T" + (20 + hour) + ":00"
          : nightKeys[index + 2] + "T0" + (hour - 4) + ":00",
        temperature: 12, humidity: 60, dewPoint: 5, precipitationProbability: 0,
        precipitation: 0, weatherCode: 0, cloudCover: cloud, cloudLow: 5, cloudMid: 3,
        cloudHigh: 8, visibility: 30_000, windSpeed: 2, windGust: 3,
      }))),
  };
}

function renderOutlook(forecasts: LocationForecast[], requestError: string | null = null) {
  getForecast.mockImplementation((id: string) => forecasts.find((forecast) => forecast.locationId === id) ?? null);
  useCandidateForecasts.mockReturnValue(requestError);
  const onPick = vi.fn();
  const screen = render(createElement(CandidateList, { candidates, onPick }));
  const outlook = within(screen.getByRole("group", { name: "明后日候选摘要" }));
  return { outlook, onPick, screen };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("candidate dates outlook", () => {
  it("uses the existing qualified scores separately for each night and switches the original candidate date", () => {
    const first = makeForecast(candidates[0]!, [3, 95]);
    const second = makeForecast(candidates[1]!, [95, 3]);
    const stale = makeForecast(candidates[2]!, [0, 0], true);
    const good = projectCandidateNight(first, { ...candidates[0]!, elevation: candidates[0]!.elevation ?? null, source: "自定义" }, nightKeys[1]!, 1, "best_match").evaluation;
    const poor = projectCandidateNight(second, { ...candidates[1]!, elevation: candidates[1]!.elevation ?? null, source: "自定义" }, nightKeys[1]!, 1, "best_match").evaluation;
    expect(good?.status).toBe("go");
    expect(good!.score).toBeGreaterThan(poor!.score);

    const { outlook, onPick, screen } = renderOutlook([first, second, stale]);
    const tomorrow = outlook.getByRole("button", { name: /明日.*可评分 2\/3.*近山/ });
    const dayAfter = outlook.getByRole("button", { name: /后日.*可评分 2\/3.*远山/ });
    expect(tomorrow.textContent).toContain("领先第二位 " + (good!.score - poor!.score) + " 分");
    expect(tomorrow.textContent).toContain("达到推荐条件");
    expect(tomorrow.textContent).not.toContain("参考分");
    expect(tomorrow.getAttribute("aria-pressed")).toBe("true");
    expect(dayAfter.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("tab", { name: /后日/ })).toBeTruthy();
    fireEvent.click(dayAfter);
    expect(selectCatalogNight).toHaveBeenCalledExactlyOnceWith(nightKeys[2]);
    expect(onPick).not.toHaveBeenCalled();
    expect(useCandidateForecasts).toHaveBeenCalledExactlyOnceWith(candidates);
  });

  it("shows ties and a lone reference score without claiming a recommendation", () => {
    const first = makeForecast(candidates[0]!, [95, null]);
    const second = makeForecast(candidates[1]!, [95, 95]);
    const { outlook } = renderOutlook([first, second]);
    const tomorrow = outlook.getByRole("button", { name: /明日.*可评分 2\/3.*2 地并列第一/ });
    const dayAfter = outlook.getByRole("button", { name: /后日.*可评分 1\/3.*远山/ });
    expect(tomorrow.textContent).toContain("头两位同分");
    expect(dayAfter.textContent).toContain("仅一地可评分");
    expect(dayAfter.textContent).toContain("参考分 · 未达到推荐条件");
  });

  it("shows zero eligible scores and the existing read failure instead of ranking stale or missing data", () => {
    const stale = makeForecast(candidates[0]!, [0, 0], true);
    const missing = makeForecast(candidates[1]!, [null, null]);
    const { outlook } = renderOutlook([stale, missing], "天气服务暂时不可用");
    expect(outlook.getAllByRole("button", { name: /可评分 0\/3.*暂无可评分预报/ })).toHaveLength(2);
    expect(outlook.getByRole("status").textContent).toBe("天气服务暂时不可用");
  });
});
