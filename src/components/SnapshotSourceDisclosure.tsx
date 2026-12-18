import type { SnapshotProvenance } from "@/lib/snapshotProvenance";

const acquisitionClock = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function sourceOverview(provenance?: SnapshotProvenance) {
  const labels = new Set<string>();
  let siteCount = 0;
  let earliest = Infinity;
  let latest = -Infinity;
  for (const group of Object.values(provenance?.sourcesBySite ?? {})) {
    if (!Array.isArray(group)) continue;
    let hasSource = false;
    for (const source of group) {
      const timestamp = source?.sourceFetchedAt;
      if (!source?.provider || typeof source.model !== "string" || !source.model ||
          typeof timestamp !== "string" || !/(Z|[+-]\d{2}:\d{2})$/.test(timestamp)) continue;
      const time = Date.parse(timestamp);
      if (!Number.isFinite(time)) continue;
      hasSource = true;
      labels.add(`${source.provider} · ${source.model.toUpperCase()}`);
      earliest = Math.min(earliest, time);
      latest = Math.max(latest, time);
    }
    if (hasSource) siteCount++;
  }
  if (!siteCount) return "此快照暂无可核验的供应商采集时间。";
  const first = acquisitionClock.format(earliest);
  const last = acquisitionClock.format(latest);
  return `${[...labels].join("、")} · ${siteCount} 个点位有来源记录 · 北京时间 ${first}${first === last ? "" : ` 至 ${last}`} 采集。`;
}

export default function SnapshotSourceDisclosure({ snapshot, siteId }: {
  snapshot?: { generatedAt: string; provenance?: SnapshotProvenance; transport?: { servedAt: string } } | null;
  siteId: string | null;
}) {
  const candidate = siteId ? snapshot?.provenance?.sourcesBySite?.[siteId] : null;
  const sources = Array.isArray(candidate) ? candidate : null;
  const label = (value: unknown, fallback = "未知") => typeof value === "string" && value ? value : fallback;
  const numberLabel = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? String(value) : "未知";
  return <details className="snapshot-source-note" data-testid="snapshot-source-times">
    <summary>来源与时间</summary>
    {!siteId ? <p>{snapshot ? sourceOverview(snapshot.provenance) : "尚未收到该日期的天气快照。"}</p> : sources?.length ? sources.map((source, index) => {
      const grid = source?.nativeGrid;
      const gridLabel = grid ? `${label(grid.providerModel)}（${numberLabel(grid.latitude)}, ${numberLabel(grid.longitude)}；海拔 ${numberLabel(grid.elevationM)} m）` : "未知";
      const times = Array.isArray(source?.effectiveTimes) ? source.effectiveTimes : null;
      const timeLabel = times ? (times.length ? times.join("、") : "无") : "未知";
      return <p key={`${source?.dataset ?? "unknown"}-${index}`}>{label(source?.provider)} · {label(source?.model).toUpperCase()} · {source?.dataset === "surface" ? "地面" : source?.dataset === "pressure" ? "压力层" : "未知数据集"}：
        原始采集 {label(source?.sourceFetchedAt)}；
        模型起报 {label(source?.providerRunAt)}；
        观测时间 {label(source?.observedAt, "未知（数值预报）")}；
        传输渠道 {source?.transport === "open-meteo-api" ? "Open-Meteo API" : label(source?.transport)}；
        原生网格 {gridLabel}；
        有效时次 {timeLabel}{times?.length ? `（${label(source?.timeZone)}）` : ""}</p>;
    })
      : snapshot?.provenance
        ? <p>该地点未取得可核验原始来源时间的数据集；按覆盖缺失处理，不能用生成时间代替。</p>
        : <p>旧快照未记录原始供应商时间，不能用生成时间替代。</p>}
    {snapshot && <p>快照生成 {snapshot.generatedAt ?? "未知"}；本次传输 {snapshot.transport?.servedAt ?? "未知"}。采集时间不等于模型起报或观测时间。</p>}
  </details>;
}
