import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import SnapshotSourceDisclosure from "@/components/SnapshotSourceDisclosure";

it("discloses original acquisition, native grid and exact valid times without inventing old fields", () => {
  const source = {
    provider: "Open-Meteo" as const, dataset: "surface" as const, model: "gfs" as const,
    sourceFetchedAt: "2026-12-06T00:00:00Z", providerRunAt: null, observedAt: null,
    transport: "open-meteo-api", timeZone: "Asia/Shanghai",
    nativeGrid: { providerModel: "ncep_gfs013", latitude: 0, longitude: 120, elevationM: 0 },
    effectiveTimes: ["2026-12-07T05:00", "2026-12-07T07:00"],
  };
  const render = (value: typeof source | Omit<typeof source, "transport" | "nativeGrid" | "timeZone" | "effectiveTimes">) =>
    renderToStaticMarkup(createElement(SnapshotSourceDisclosure, {
      siteId: "site", snapshot: { generatedAt: "2026-12-06T00:01:00Z", provenance: { version: 1, sourcesBySite: { site: [value] } } },
    }));
  const current = render(source);
  expect(current).toContain("原始采集 2026-12-06T00:00:00Z");
  expect(current).toContain("模型起报 未知");
  expect(current).toContain("Open-Meteo API");
  expect(current).toContain("ncep_gfs013");
  expect(current).toContain("0, 120");
  expect(current).toContain("2026-12-07T05:00");
  expect(current).not.toContain("2026-12-07T06:00");
  const { transport, nativeGrid, timeZone, effectiveTimes, ...legacy } = source;
  void [transport, nativeGrid, timeZone, effectiveTimes];
  const old = render(legacy);
  expect(old).toContain("传输渠道 未知");
  expect(old).toContain("原生网格 未知");
  expect(old).toContain("有效时次 未知");
});
