import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SnapshotSourceDisclosure from "@/components/SnapshotSourceDisclosure";
import type { SnapshotSourceTime } from "@/lib/snapshotProvenance";

function source(dataset: SnapshotSourceTime["dataset"], sourceFetchedAt: string | null): SnapshotSourceTime {
  return { provider: "Open-Meteo", model: "gfs", dataset, sourceFetchedAt, observedAt: null, providerRunAt: null };
}

describe("source disclosure before a site is selected", () => {
  const generatedAt = "2026-12-02T17:21:00Z";
  it("counts distinct sites with acquisition times and shows the local acquisition range", () => {
    const markup = renderToStaticMarkup(createElement(SnapshotSourceDisclosure, {
      siteId: null, snapshot: { generatedAt, provenance: { version: 1, sourcesBySite: {
        peak: [source("surface", "2026-12-02T16:52:00Z"), source("pressure", "2026-12-02T17:10:00Z")],
        other: [source("surface", "2026-12-02T16:56:00Z")], missing: [source("surface", null)],
      } } },
    }));
    expect(markup).toContain("Open-Meteo · GFS · 2 个点位有来源记录");
    expect(markup).toMatch(/00:52.*至.*01:10 采集/);
  });
  it("keeps generated and received times distinct from missing provider evidence", () => {
    const markup = renderToStaticMarkup(createElement(SnapshotSourceDisclosure, { siteId: null, snapshot: { generatedAt } }));
    expect(markup).toContain("此快照暂无可核验的供应商采集时间");
    expect(markup).not.toContain("个点位有来源记录");
    const empty = renderToStaticMarkup(createElement(SnapshotSourceDisclosure, { siteId: null }));
    expect(empty).toContain("尚未收到该日期的天气快照");
    expect(empty).not.toContain("快照生成");
  });
});
