// @vitest-environment jsdom
import { createElement } from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import TopicMapSearch from "@/components/TopicMapSearch";

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  document.body.replaceChildren();
});

it("keeps server controls disabled until hydration, then supports typing, choosing and Enter", async () => {
  const sites = [
    { id: "taizi", name: "临安太子尖", latitude: 30, longitude: 119 },
    { id: "longwang", name: "安吉龙王山", latitude: 31, longitude: 119 },
  ];
  const onSite = vi.fn(), onCoordinate = vi.fn(), recoverableError = vi.fn();
  const view = createElement(TopicMapSearch, { sites, onSite, onCoordinate });
  const host = document.createElement("div");
  host.innerHTML = renderToString(view);
  document.body.appendChild(host);
  const search = screen.getByRole("searchbox", { name: "搜索目录摄影点位" }) as HTMLInputElement;
  const locate = screen.getByRole("button", { name: "在地图定位我的位置" }) as HTMLButtonElement;
  expect(search.disabled).toBe(true);
  expect(locate.disabled).toBe(true);
  expect(host.querySelector(".topic-map-search")?.getAttribute("aria-busy")).toBe("true");
  await act(async () => { root = hydrateRoot(host, view, { onRecoverableError: recoverableError }); });
  expect(search.disabled).toBe(false);
  expect(locate.disabled).toBe(false);
  expect(recoverableError).not.toHaveBeenCalled();

  fireEvent.change(search, { target: { value: "太子" } });
  fireEvent.click(screen.getByRole("option", { name: "临安太子尖" }));
  expect(onSite).toHaveBeenLastCalledWith(sites[0]);
  expect(search.value).toBe("临安太子尖");
  fireEvent.change(search, { target: { value: "龙王" } });
  fireEvent.keyDown(search, { key: "Enter" });
  expect(onSite).toHaveBeenLastCalledWith(sites[1]);
  expect(search.value).toBe("安吉龙王山");
  expect(onCoordinate).not.toHaveBeenCalled();
});
