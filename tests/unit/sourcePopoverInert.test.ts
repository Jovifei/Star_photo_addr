// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, useCallback, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SourcePopover from "@/components/SourcePopover";

vi.mock("@/lib/store", () => ({ useStore: () => ({ state: {
  selectedLocation: null, selectedNight: "2026-11-29",
  cloudState: { model: "best_match", activeForecastTime: null, activeObservationTime: null, overlayMode: "forecast-cloud" },
} }) }));

function Harness() {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return createElement("main", null,
    createElement("button", { onClick: () => setOpen(true) }, "打开来源"),
    createElement(SourcePopover, { open, onClose: close }));
}

let app: HTMLDivElement;
let sidebar: HTMLDivElement;
let alreadyInert: HTMLDivElement;
let script: HTMLScriptElement;

beforeEach(() => {
  app = document.createElement("div");
  sidebar = document.createElement("div");
  alreadyInert = document.createElement("div");
  alreadyInert.setAttribute("inert", "");
  script = document.createElement("script");
  document.body.append(app, sidebar, alreadyInert, script);
});
afterEach(() => { cleanup(); app.remove(); sidebar.remove(); alreadyInert.remove(); script.remove(); });

it("isolates background and restores focus and prior inert state across two openings", () => {
  render(createElement(Harness), { container: app });
  const trigger = screen.getByRole("button", { name: "打开来源" });
  const focusInertStates: boolean[] = [];
  trigger.addEventListener("focus", () => focusInertStates.push(app.hasAttribute("inert")));
  for (let cycle = 0; cycle < 2; cycle += 1) {
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "数据依据与局限" });
    expect(app.hasAttribute("inert")).toBe(true);
    expect(sidebar.hasAttribute("inert")).toBe(true);
    expect(alreadyInert.hasAttribute("inert")).toBe(true);
    expect(script.hasAttribute("inert")).toBe(false);
    expect(dialog.parentElement?.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(app.hasAttribute("inert")).toBe(false);
    expect(sidebar.hasAttribute("inert")).toBe(false);
    expect(alreadyInert.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(focusInertStates.at(-1)).toBe(false);
  }
});

it("restores background if the open dialog is unmounted", () => {
  const view = render(createElement(Harness), { container: app });
  fireEvent.click(screen.getByRole("button", { name: "打开来源" }));
  expect(sidebar.hasAttribute("inert")).toBe(true);
  view.unmount();
  expect(app.hasAttribute("inert")).toBe(false);
  expect(sidebar.hasAttribute("inert")).toBe(false);
  expect(alreadyInert.hasAttribute("inert")).toBe(true);
});
