// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/store", () => ({ useStore: () => ({ setDetailOpen: vi.fn() }) }));
vi.mock("@/components/MapLayerBar", () => ({ default: () => null }));
vi.mock("@/hooks/useMobilePanelViewport", () => ({ useMobilePanelViewport: () => true, getMobilePanelSnapshot: () => true }));
import ResponsiveMapControls from "@/components/ResponsiveMapControls";
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });
it("returns to the actual tool button when a pointer click did not focus it", () => {
  const frames = new Map<number, FrameRequestCallback>(); let next = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++next, callback); return next; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const flush = () => act(() => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback(0)); });
  const previous = document.createElement("input"); document.body.append(previous); previous.focus();
  const view = render(createElement(ResponsiveMapControls, { mapRef: { current: null }, ready: true, onRecommendationsChange: vi.fn(), variant: "mobile" }));
  const trigger = view.getByTestId("mobile-map-panel-open-tools");
  fireEvent.click(trigger); flush();
  fireEvent.keyDown(document, { key: "Escape" }); flush();
  expect(document.activeElement).toBe(trigger);
});
