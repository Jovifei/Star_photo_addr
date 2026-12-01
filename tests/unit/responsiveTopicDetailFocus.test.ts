// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ResponsiveTopicDetail from "@/components/ResponsiveTopicDetail";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("moves focus from the loading backdrop to the detail close button and restores it on close", async () => {
  const trigger = document.createElement("button");
  document.body.appendChild(trigger);
  trigger.focus();
  const onClose = vi.fn();
  const detail = (children: React.ReactNode) => createElement(ResponsiveTopicDetail, { label: "站点详情", onClose, children });
  const view = render(detail(createElement("p", { role: "status" }, "正在加载点位详情…")));
  const backdrop = screen.getByRole("button", { name: "关闭站点详情" });
  Object.defineProperty(backdrop, "offsetParent", { value: document.body });
  await waitFor(() => expect(document.activeElement).toBe(backdrop));
  view.rerender(detail(createElement("button", { "data-detail-close": "true" }, "关闭详情")));
  const close = screen.getByRole("button", { name: "关闭详情" });
  await waitFor(() => expect(document.activeElement).toBe(close));
  fireEvent.keyDown(close, { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
  view.unmount();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  trigger.remove();
});

it("does not steal focus if the user moved it before the detail loaded", async () => {
  const detail = (showClose: boolean) => createElement(ResponsiveTopicDetail, {
    label: "站点详情", onClose: vi.fn(), children: createElement("div", null,
      createElement("button", null, "其他操作"),
      showClose ? createElement("button", { "data-detail-close": "true" }, "关闭详情") : null,
    ),
  });
  const view = render(detail(false));
  const backdrop = screen.getByRole("button", { name: "关闭站点详情" });
  Object.defineProperty(backdrop, "offsetParent", { value: document.body });
  await waitFor(() => expect(document.activeElement).toBe(backdrop));
  const other = screen.getByRole("button", { name: "其他操作" });
  other.focus();
  view.rerender(detail(true));
  await waitFor(() => expect(screen.getByRole("button", { name: "关闭详情" })).toBeTruthy());
  await Promise.resolve();
  expect(document.activeElement).toBe(other);
});

it("keeps desktop Escape available while loading and focuses the late detail", async () => {
  const trigger = document.createElement("button");
  document.body.appendChild(trigger);
  trigger.focus();
  const onClose = vi.fn();
  const detail = (children: React.ReactNode) => createElement(ResponsiveTopicDetail, { label: "站点详情", onClose, children });
  const view = render(detail(createElement("p", { role: "status" }, "正在加载点位详情…")));
  const backdrop = screen.getByRole("button", { name: "关闭站点详情" });
  backdrop.style.display = "none";
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  expect(document.activeElement).toBe(trigger);
  fireEvent.keyDown(trigger, { key: "Escape" });
  expect(onClose).toHaveBeenCalledOnce();
  view.rerender(detail(createElement("button", { "data-detail-close": "true" }, "关闭详情")));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "关闭详情" })));
  view.unmount();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  trigger.remove();
});

it("does not steal desktop focus after the user moves outside while detail is loading", async () => {
  const trigger = document.createElement("button");
  const other = document.createElement("button");
  document.body.append(trigger, other);
  trigger.focus();
  const onClose = vi.fn();
  const detail = (children: React.ReactNode) => createElement(ResponsiveTopicDetail, { label: "站点详情", onClose, children });
  const view = render(detail(createElement("p", { role: "status" }, "正在加载点位详情…")));
  screen.getByRole("button", { name: "关闭站点详情" }).style.display = "none";
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  other.focus();
  view.rerender(detail(createElement("button", { "data-detail-close": "true" }, "关闭详情")));
  await Promise.resolve();
  expect(document.activeElement).toBe(other);
  fireEvent.keyDown(other, { key: "Escape" });
  expect(onClose).not.toHaveBeenCalled();
  view.unmount();
  trigger.remove();
  other.remove();
});
