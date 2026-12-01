import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import MobileDataSheet from "../../src/components/MobileDataSheet";
import { MobileViewportProvider } from "../../src/hooks/useMobilePanelViewport";

it("renders the mobile summary on the server without mounting hidden details", () => {
  const details = vi.fn(() => "详细天气");
  const sheet = createElement(MobileDataSheet, {
    title: "高山云海", conclusion: "点地图查看山峰", status: "正在读取已有天气", children: details,
  });
  const html = renderToStaticMarkup(createElement(MobileViewportProvider, { initialMobile: true, children: sheet }));
  expect(html).toContain('data-level="peek"');
  expect(html).toContain("点地图查看山峰");
  expect(html).toContain("正在读取已有天气");
  expect(details).not.toHaveBeenCalled();
  expect(html).not.toContain("详细天气");
});
