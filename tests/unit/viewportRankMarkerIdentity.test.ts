// @vitest-environment jsdom
import { createElement, useLayoutEffect, useRef } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { DivIcon } from "leaflet";
import type { ViewportRecommendation } from "@/lib/viewportRecommendations";

const fixture = vi.hoisted(() => ({
  state: { selectedLocation: null as null | { id: string }, forecastRevision: 0 },
  selectLocation: vi.fn(), setDetailOpen: vi.fn(),
}));
vi.mock("@/lib/store", () => ({ useStore: () => fixture }));
vi.mock("react-leaflet", () => ({
  useMap: () => ({ flyTo: vi.fn(), getZoom: () => 8 }),
  Tooltip: () => null,
  Marker: ({ icon }: { icon: DivIcon }) => {
    const host = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      const previous = host.current!.firstElementChild as HTMLElement | null;
      // React Leaflet calls setIcon; Leaflet reuses the outer DIV but rewrites its contents.
      host.current!.replaceChildren(icon.createIcon(previous ?? undefined));
    }, [icon]);
    return createElement("div", { ref: host, "data-testid": "rank-marker" });
  },
}));
import ViewportRecommendationMarkers from "@/components/ViewportRecommendationMarkers";
afterEach(() => { cleanup(); fixture.state.selectedLocation = null; });

it("preserves a pointer's inner rank target through unrelated forecast and equivalent result updates", () => {
  const item = { rank: 1, site: { id: "rank-site", name: "参考站", latitude: 30, longitude: 120, bortle: 2 }, score: { band: "priority", score: 90 }, stars: 4, reason: "fixture" } as ViewportRecommendation;
  const view = render(createElement(ViewportRecommendationMarkers, { recommendations: [item] }));
  const target = view.container.querySelector(".viewport-rank-marker-dot")!;
  fixture.state.forecastRevision++;
  view.rerender(createElement(ViewportRecommendationMarkers, { recommendations: [{ ...item, score: { ...item.score! } }] }));
  expect(view.container.querySelector(".viewport-rank-marker-dot")).toBe(target);
  fixture.state.selectedLocation = { id: item.site.id };
  view.rerender(createElement(ViewportRecommendationMarkers, { recommendations: [item] }));
  expect(view.container.querySelector(".viewport-rank-marker-dot")?.getAttribute("style")).toContain("--viewport-rank-scale:1.16");
  view.rerender(createElement(ViewportRecommendationMarkers, { recommendations: [{ ...item, rank: 2 }] }));
  expect(view.container.querySelector(".viewport-rank-marker-dot b")?.textContent).toBe("2");
});
