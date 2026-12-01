// @vitest-environment jsdom
import { createElement, Fragment, useEffect, useRef } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CUSTOM_CANDIDATES_STORAGE_KEY, DEFAULT_CANDIDATE_SEEDS, SELECTED_LOCATION_STORAGE_KEY } from "@/lib/constants";

const pending = vi.hoisted(() => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  return { gate, release, loads: 0 };
});

vi.mock("@/lib/chineseText", async () => {
  pending.loads += 1;
  await pending.gate;
  return {
    normalizeLocationTexts: <T extends { name?: string | null }>(location: T): T => ({
      ...location,
      name: location.name?.replaceAll("臺", "台").replaceAll("臨", "临"),
    }),
  };
});
vi.mock("@/lib/forecastClient", async (original) => ({
  ...await original<object>(),
  requestForecastResponse: () => new Promise(() => {}),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => noCoordinates,
}));

import { StoreProvider, useStore } from "@/lib/store";
import ProductStateBridge from "@/components/ProductStateBridge";

const noCoordinates = new URLSearchParams("name=%E8%87%BA%E7%81%A3");

const nextLocation = { id: "next", name: "新地点", latitude: 30.2, longitude: 120.2, elevation: null, source: "搜索" as const };
const finalLocation = { id: "final", name: "最终地点", latitude: 30.3, longitude: 120.3, elevation: null, source: "搜索" as const };

function Probe() {
  const { state, selectLocation, removeCandidate, addCandidate } = useStore();
  return createElement("div", null,
    createElement("div", { "data-testid": "location" }, state.selectedLocation?.name ?? "none"),
    createElement("div", { "data-testid": "candidates" }, state.candidates.map((candidate) => candidate.name).join("|")),
    createElement("button", { onClick: () => void selectLocation({ ...nextLocation, name: "臺中" }, "gfs", true) }, "old url"),
    createElement("button", { onClick: () => void selectLocation(finalLocation, "gfs") }, "new choice"),
    createElement("button", { onClick: () => removeCandidate(DEFAULT_CANDIDATE_SEEDS[0].id) }, "remove"),
    createElement("button", { onClick: () => addCandidate(nextLocation) }, "add"),
  );
}

function InitialSelection() {
  const { selectLocation } = useStore();
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void selectLocation(finalLocation, "gfs");
  }, [selectLocation]);
  return null;
}

afterEach(() => { cleanup(); localStorage.clear(); });

it("does not load the dictionary with no persisted data or URL point", async () => {
  render(createElement(StoreProvider, { initialNow: "2026-11-28T12:00:00Z", children: createElement(Fragment, null, createElement(Probe), createElement(ProductStateBridge)) }));
  await act(async () => { await Promise.resolve(); });
  expect(pending.loads).toBe(0);
});

it("does not load the dictionary for an unchanged persisted default shortlist", async () => {
  localStorage.setItem(CUSTOM_CANDIDATES_STORAGE_KEY, JSON.stringify(DEFAULT_CANDIDATE_SEEDS));
  render(createElement(StoreProvider, { initialNow: "2026-11-28T12:00:00Z", children: createElement(Probe) }));
  await waitFor(() => expect(screen.getByTestId("candidates").textContent).toContain(DEFAULT_CANDIDATE_SEEDS[0].name));
  await act(async () => { await Promise.resolve(); });
  expect(pending.loads).toBe(0);
});

it("loads the dictionary when an otherwise default shortlist contains a changed traditional name", async () => {
  const changed = DEFAULT_CANDIDATE_SEEDS.map((candidate, index) => index === 0 ? { ...candidate, name: "臺灣" } : candidate);
  localStorage.setItem(CUSTOM_CANDIDATES_STORAGE_KEY, JSON.stringify(changed));
  render(createElement(StoreProvider, { initialNow: "2026-11-28T12:00:00Z", children: createElement(Probe) }));
  await waitFor(() => expect(pending.loads).toBe(1));
});

it("does not let persisted hydration overwrite an initial URL selection", async () => {
  localStorage.setItem(SELECTED_LOCATION_STORAGE_KEY, JSON.stringify({ ...nextLocation, id: "stored", name: "臺北" }));
  render(createElement(StoreProvider, { initialNow: "2026-11-28T12:00:00Z", children: createElement(Fragment, null, createElement(Probe), createElement(InitialSelection)) }));
  await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("最终地点"));
});

it("does not let delayed conversion overwrite newer locations or shortlist edits", async () => {
  const first = { ...DEFAULT_CANDIDATE_SEEDS[0], name: "臺灣" };
  const second = { ...DEFAULT_CANDIDATE_SEEDS[1], name: "臨安" };
  localStorage.setItem(SELECTED_LOCATION_STORAGE_KEY, JSON.stringify({ ...nextLocation, id: "stored", name: "臺北" }));
  localStorage.setItem(CUSTOM_CANDIDATES_STORAGE_KEY, JSON.stringify([first, second]));
  const abandoned = render(createElement(StoreProvider, { initialNow: "2026-11-28T12:00:00Z", children: createElement(Probe) }));
  await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("臺北"));
  abandoned.unmount();
  localStorage.setItem(SELECTED_LOCATION_STORAGE_KEY, JSON.stringify({ ...nextLocation, id: "stored", name: "臺北" }));
  localStorage.setItem(CUSTOM_CANDIDATES_STORAGE_KEY, JSON.stringify([first, second]));
  render(createElement(StoreProvider, { initialNow: "2026-11-28T12:00:00Z", children: createElement(Probe) }));
  await waitFor(() => expect(screen.getByTestId("candidates").textContent).toBe("臺灣|臨安"));
  fireEvent.click(screen.getByRole("button", { name: "old url" }));
  fireEvent.click(screen.getByRole("button", { name: "new choice" }));
  fireEvent.click(screen.getByRole("button", { name: "remove" }));
  fireEvent.click(screen.getByRole("button", { name: "add" }));
  await act(async () => { pending.release(); await pending.gate; });
  await waitFor(() => expect(screen.getByTestId("candidates").textContent).toBe("临安|新地点"));
  expect(screen.getByTestId("location").textContent).toBe("最终地点");
  expect(pending.loads).toBe(1);
});
