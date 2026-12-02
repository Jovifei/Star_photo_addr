// @vitest-environment jsdom
import { createElement, Fragment, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ params: new URLSearchParams(), forecast: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useSearchParams: () => mocks.params }));
vi.mock("@/hooks/useMobilePanelViewport", () => ({ useMobilePanelViewport: () => true }));
vi.mock("@/hooks/useNightEvidence", () => ({ useNightEvidence: () => ({ evaluation: null, loading: false, error: null }) }));
vi.mock("@/lib/forecastClient", async (original) => ({ ...await original<object>(), requestForecastResponse: mocks.forecast }));
vi.mock("@/lib/darksky", async (original) => ({ ...await original<object>(), sampleBortle: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/components/CloudTimeline", () => ({ default: () => null }));
import { StoreProvider, useStore } from "@/lib/store";
import { SELECTED_LOCATION_STORAGE_KEY } from "@/lib/constants";
import HomeDataSheet from "@/components/HomeDataSheet";
import ProductStateBridge from "@/components/ProductStateBridge";

const location = { id: "point", name: "用户所选点", latitude: 30, longitude: 120, elevation: null, source: "搜索" as const };
function Harness({ bridge = false }: { bridge?: boolean }) {
  const [showBridge, setShowBridge] = useState(bridge);
  const { state, selectLocation, sampleAt } = useStore();
  return createElement(Fragment, null,
    showBridge ? createElement(ProductStateBridge) : null,
    createElement("button", { onClick: () => setShowBridge(true) }, "恢复链接"),
    createElement("button", { onClick: () => void selectLocation(location) }, "选择地点"),
    createElement("button", { onClick: () => void sampleAt(31, 121) }, "手点地图"),
    createElement("button", { onClick: () => void sampleAt(29.15, 118.41, null, "开化暗夜公园") }, "选择目录名称"),
    createElement("button", { onClick: () => void sampleAt(31, 121, null, undefined, undefined, true) }, "刷新原地点"),
    createElement("output", { "data-testid": "selected-elevation" }, state.selectedLocation?.elevation ?? "未知"),
    createElement(HomeDataSheet, { children: null, compactContent: null, candidatePane: null }),
  );
}
function setup(bridge = false) {
  render(createElement(StoreProvider, { initialNow: new Date().toISOString(), children: createElement(Harness, { bridge }) }));
  return screen.getByTestId("mobile-data-sheet");
}
beforeEach(() => { mocks.params = new URLSearchParams(); mocks.forecast.mockImplementation(() => new Promise(() => {})); });
afterEach(() => { cleanup(); localStorage.clear(); sessionStorage.clear(); mocks.forecast.mockReset(); });

it("keeps the sheet at peek when a saved location is hydrated", async () => {
  localStorage.setItem(SELECTED_LOCATION_STORAGE_KEY, JSON.stringify(location));
  const sheet = setup();
  await waitFor(() => expect(sheet.getAttribute("aria-label")).toContain("用户所选点"));
  expect(sheet.getAttribute("data-level")).toBe("peek");
});

it("keeps the sheet at peek when URL coordinates are restored", async () => {
  mocks.params = new URLSearchParams("lat=30&lng=120&name=链接地点&model=best_match");
  const sheet = setup(true);
  await waitFor(() => expect(sheet.getAttribute("aria-label")).toContain("链接地点"));
  expect(sheet.getAttribute("data-level")).toBe("peek");
});

it("opens for a user map selection and does not reopen for the same location", async () => {
  const sheet = setup();
  fireEvent.click(screen.getByRole("button", { name: "手点地图" }));
  await waitFor(() => expect(sheet.getAttribute("data-level")).toBe("half"));
  fireEvent.click(sheet.querySelector('button[aria-label="收起数据面板"]')!);
  expect(sheet.getAttribute("data-level")).toBe("peek");
  fireEvent.click(screen.getByRole("button", { name: "手点地图" }));
  expect(sheet.getAttribute("data-level")).toBe("peek");
  fireEvent.click(screen.getByRole("button", { name: "刷新原地点" }));
  expect(sheet.getAttribute("data-level")).toBe("peek");
  fireEvent.click(screen.getByRole("button", { name: "选择地点" }));
  await waitFor(() => expect(sheet.getAttribute("data-level")).toBe("half"));
});

it("makes the exact catalog elevation available as soon as a named point is selected", () => {
  const sheet = setup();
  fireEvent.click(screen.getByRole("button", { name: "选择目录名称" }));
  expect(sheet.getAttribute("aria-label")).toContain("开化暗夜公园");
  expect(sheet.getAttribute("data-level")).toBe("half");
  expect(screen.getByTestId("selected-elevation").textContent).toBe("432");
});

it("does not shrink a manually expanded sheet when a URL is restored later", async () => {
  mocks.params = new URLSearchParams("lat=30&lng=120&name=链接地点&model=best_match");
  const sheet = setup();
  fireEvent.click(screen.getByRole("button", { name: "展开数据面板" }));
  fireEvent.click(screen.getByRole("button", { name: "展开数据面板" }));
  expect(sheet.getAttribute("data-level")).toBe("full");
  fireEvent.click(screen.getByRole("button", { name: "恢复链接" }));
  await waitFor(() => expect(sheet.getAttribute("aria-label")).toContain("链接地点"));
  expect(sheet.getAttribute("data-level")).toBe("full");
});
