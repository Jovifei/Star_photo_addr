import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { MobileViewportProvider, useMobilePanelViewport } from "../../src/hooks/useMobilePanelViewport";

function Probe() {
  return createElement("span", null, useMobilePanelViewport() ? "mobile" : "desktop");
}

it("uses the request hint on the server without accessing browser media queries", () => {
  expect(renderToStaticMarkup(createElement(Probe))).toBe("<span>desktop</span>");
  expect(renderToStaticMarkup(createElement(MobileViewportProvider, {
    initialMobile: true, children: createElement(Probe),
  }))).toBe("<span>mobile</span>");
});
