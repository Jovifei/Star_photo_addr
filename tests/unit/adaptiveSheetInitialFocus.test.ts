// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AdaptiveSheet from "@/components/ui/AdaptiveSheet";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });
it("restores focus only after an actual open/close, never on initial closed mount or unrelated updates", () => {
  const frames = new Map<number, FrameRequestCallback>(); let nextFrame = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++nextFrame, callback); return nextFrame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const flush = () => act(() => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback(0)); });
  const trigger = document.createElement("button"); trigger.textContent = "open tools";
  const input = document.createElement("input"); document.body.append(trigger, input); input.focus();
  const triggerRef = { current: trigger };
  const sheet = (open: boolean, title = "tools") => createElement(AdaptiveSheet, { open, title, id: "focus-test", onClose: vi.fn(), triggerRef, header: title, className: "sheet", backdropClassName: "backdrop", bodyClassName: "body", children: createElement("div", null, createElement("input", { "aria-label": "kept value" }), createElement("button", null, "inside")) });
  const view = render(sheet(false)); flush(); expect(document.activeElement).toBe(input);
  const retainedInput = document.querySelector<HTMLInputElement>("#focus-test input")!;
  expect(document.querySelector<HTMLElement>("#focus-test")!.style.contentVisibility).toBe("hidden");
  view.rerender(sheet(true)); flush(); document.querySelector<HTMLButtonElement>("#focus-test button")!.focus();
  retainedInput.value = "keep my selection";
  view.rerender(sheet(false)); flush(); expect(document.activeElement).toBe(trigger);
  input.focus(); view.rerender(sheet(false, "new data")); flush(); expect(document.activeElement).toBe(input);
  view.rerender(sheet(true)); flush();
  expect(document.querySelector("#focus-test input")).toBe(retainedInput);
  expect(retainedInput.value).toBe("keep my selection");
  expect(document.querySelector<HTMLElement>("#focus-test")!.style.contentVisibility).toBe("");
});
