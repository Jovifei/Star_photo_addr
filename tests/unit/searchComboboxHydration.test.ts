// @vitest-environment jsdom
import { createElement } from "react";
import { act, fireEvent, screen } from "@testing-library/react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import SearchCombobox from "@/components/SearchCombobox";

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("disables server search until hydration, then debounces and selects a result by keyboard", async () => {
  vi.useFakeTimers();
  const result = { id: 123, name: "测试山峰", latitude: 30.1234, longitude: 120.5678, country: "中国" };
  const fetchMock = vi.fn().mockResolvedValue({ json: async () => ({ results: [result] }) });
  vi.stubGlobal("fetch", fetchMock);
  const onPick = vi.fn(), recoverableError = vi.fn();
  const view = createElement(SearchCombobox, { onPick });
  const host = document.createElement("div");
  host.innerHTML = renderToString(view);
  document.body.appendChild(host);
  const input = screen.getByRole("combobox", { name: "搜索地点、城市或观测点" }) as HTMLInputElement;
  expect(input.disabled).toBe(true);
  expect(host.querySelector(".search-combobox")?.getAttribute("aria-busy")).toBe("true");
  await act(async () => { root = hydrateRoot(host, view, { onRecoverableError: recoverableError }); });
  expect(input.disabled).toBe(false);
  expect(recoverableError).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "测试" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(279); });
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toContain(encodeURIComponent("测试"));
  expect(screen.getByText("测试山峰")).toBeTruthy();
  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(onPick).toHaveBeenCalledWith(result);
  expect(input.value).toBe("测试山峰");
});
