// @vitest-environment jsdom
import { createElement, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@/hooks/useMobilePanelViewport", () => ({ useMobilePanelViewport: () => true }));
import MobileDataSheet from "../../src/components/MobileDataSheet";

afterEach(cleanup);

function DetailControl() {
  const [count, setCount] = useState(0);
  return createElement("button", { onClick: () => setCount(value => value + 1) }, `详情计数 ${count}`);
}

it("defers hidden details until expansion and preserves their state when collapsed again", () => {
  render(createElement(MobileDataSheet, {
    title: "云海", conclusion: "选择山峰", collapseToPeek: true, children: createElement(DetailControl),
  }));
  expect(screen.queryByRole("button", { name: "详情计数 0" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "展开数据面板" }));
  fireEvent.click(screen.getByRole("button", { name: "详情计数 0" }));
  fireEvent.click(screen.getByRole("button", { name: "收起数据面板" }));
  expect(screen.getByTestId("mobile-data-sheet").getAttribute("data-level")).toBe("peek");
  fireEvent.click(screen.getByRole("button", { name: "展开数据面板" }));
  expect(screen.getByRole("button", { name: "详情计数 1" })).toBeTruthy();
});
