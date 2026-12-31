import { useState } from "react";
import type { GalleryDay } from "@/components/ForecastGallery";

import {
  hasCompleteCloudSeaCoverage,
  hasValidCloudSeaCoverageCounts,
  type CloudSeaSnapshot,
  type CloudSeaWindowScore,
} from "@/lib/cloudsea";
import { CLOUD_SEA_SITES } from "@/lib/cloudseaSites";
import { dataAgeMs } from "@/lib/forecastIntegrity";
import { formatCompactCalendarDate } from "@/lib/nighttime";
import { filterByScoreThreshold } from "@/lib/scoreThreshold";
import { CLOUD_SEA_SNAPSHOT_FRESH_MS, CLOUD_SEA_SNAPSHOT_RETENTION_MS, snapshotSourceAgeMs } from "@/lib/snapshotProvenance";
import { useComparisonCandidateIds } from "@/hooks/useComparisonCandidateIds";

export type OutlookOffset = 1 | 2;
export const CLOUD_SEA_OUTLOOK_DAYS = [
  { offset: 1, label: "明日" },
  { offset: 2, label: "后日" },
] as const;

type OutlookDay = (typeof CLOUD_SEA_OUTLOOK_DAYS)[number] & {
  date: string;
  snapshot: CloudSeaSnapshot | null | undefined;
};

const sourceTimeFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function describeCloudSeaCoverageFallback(snapshot: CloudSeaSnapshot) {
  const fallback = snapshot.coverageFallback;
  if (!fallback) return null;
  const total = CLOUD_SEA_SITES.length;
  const count = (value: number) => Number.isInteger(value) && value >= 0 && value <= total ? value : "—";
  const coverage = `本次地面 ${count(fallback.surfaceAvailableSites)}/${total} · 压力层收到 ${count(fallback.pressureReceivedSites)}/${total}，沿用上批`;
  if (!fallback.scoredSites) return coverage;
  return `${coverage}。新批可评分：晨间 ${count(fallback.scoredSites.morning)}/${total} · 傍晚 ${count(fallback.scoredSites.evening)}/${total}`;
}

function hasWeather(window: CloudSeaWindowScore) {
  return [window.lowCloud, window.midCloud, window.highCloud, window.humidity, window.windSpeed]
    .some(Number.isFinite);
}

function summarizeDay(
  snapshot: CloudSeaSnapshot,
  phase: "morning" | "evening",
  threshold: number,
) {
  const total = CLOUD_SEA_SITES.length;
  const entries = CLOUD_SEA_SITES.flatMap((site) => {
    const window = snapshot.sites[site.id]?.[phase];
    return window ? [{ site, window }] : [];
  });
  const sourcesBySite = snapshot.provenance?.version === 1 ? snapshot.provenance.sourcesBySite : {};
  const recognizedSource = (source: (typeof sourcesBySite)[string][number]) =>
    source.provider === "Open-Meteo" && source.model === snapshot.model &&
    (source.dataset === "surface" || source.dataset === "pressure") &&
    Number.isFinite(dataAgeMs(source.sourceFetchedAt));
  const scored = entries.filter(({ site, window }) => {
    const sources = sourcesBySite[site.id];
    return window.score != null && Number.isFinite(window.score) && sources?.length && sources.every(recognizedSource);
  }).sort((a, b) => b.window.score! - a.window.score!);
  const eligible = filterByScoreThreshold(scored, threshold, ({ window }) => window.score);
  const tied = eligible.filter(({ window }) => window.score === eligible[0]?.window.score).length;
  const peaks = eligible.slice(0, 2);
  const facts = entries.filter(({ window }) => window.score == null && hasWeather(window)).slice(0, 2 - peaks.length);
  const pressure = hasValidCloudSeaCoverageCounts(snapshot.pressure, total) ? snapshot.pressure?.availableSites : undefined;
  const surface = hasValidCloudSeaCoverageCounts(snapshot.surface, total) ? snapshot.surface?.availableSites : undefined;
  const complete = hasCompleteCloudSeaCoverage(snapshot.pressure, total) && hasCompleteCloudSeaCoverage(snapshot.surface, total);
  const sources = Object.values(sourcesBySite).flat();
  const knownSource = sources.length > 0 && sources.every(recognizedSource) &&
    Number.isFinite(snapshotSourceAgeMs(snapshot.provenance));
  const collectedAt = knownSource
    ? sourceTimeFormat.format(Math.min(...sources.map((source) => Date.parse(source.sourceFetchedAt!))))
    : null;
  const fallbackNotice = describeCloudSeaCoverageFallback(snapshot);
  const status = fallbackNotice ? "旧数据"
    : !knownSource ? "来源时间待核"
    : snapshot.stale ? "旧数据"
    : complete ? "覆盖完整"
    : "部分覆盖";
  return { status, peaks, tied, facts, scored, eligible, scoreCount: knownSource ? scored.length : null, total, pressure, surface, collectedAt,
    reference: !knownSource || snapshot.stale || Boolean(fallbackNotice), fallbackNotice };
}

type SummarizedDay = OutlookDay & { summary: ReturnType<typeof summarizeDay> | null };

function comparisonMessage(day: SummarizedDay, siteId: string, phase: "morning" | "evening", threshold: number, historical = false) {
  if (day.snapshot === undefined) return "读取中";
  if (day.snapshot === null) return "暂无该日快照";
  if (!day.summary) return "日期或模型不符";
  if (day.summary.reference && !historical) return day.summary.status === "旧数据" ? "旧数据，仅供参考" : "来源待核";
  if (day.summary.scored.some(({ site }) => site.id === siteId)) return "低于 " + threshold + " 分门槛";
  const score = day.snapshot.sites[siteId]?.[phase]?.score;
  return Number.isFinite(score) ? "该山峰来源待核" : "该时段无有效评分";
}

function WindowMetrics({ window }: { window: CloudSeaWindowScore }) {
  return <small className="cloudsea-outlook-metrics">
    <span>窗口均分 {window.score}/100</span>
    {Number.isFinite(window.peakScore) ? <span>峰值 {window.peakScore}/100</span> : null}
    <span>最佳时刻 {window.peakTime ?? "—"}</span>
  </small>;
}

// Only the local proxy qualifies an entire GFS run before publishing it.
// A fallback from the hosted cache must never enter this comparison.
export function isManualCloudHistory(days: OutlookDay[], now = Date.now()) {
  const first = days[0]?.snapshot?.provenance?.sourcesBySite?.[CLOUD_SEA_SITES[0].id]?.[0];
  const age = dataAgeMs(first?.sourceFetchedAt, now);
  if (!first || days.length !== 2 || days[0].date === days[1].date ||
      !Number.isFinite(dataAgeMs(first.providerRunAt, now)) ||
      age <= CLOUD_SEA_SNAPSHOT_FRESH_MS || age > CLOUD_SEA_SNAPSHOT_RETENTION_MS) return false;
  return days.every(({ date, snapshot }) => {
    if (!snapshot?.stale || snapshot.date !== date || snapshot.model !== "gfs" || snapshot.refreshError ||
        snapshot.scoresExpired || snapshot.coverageFallback || snapshot.provenance?.version !== 1) return false;
    const groups = snapshot.provenance.sourcesBySite;
    return CLOUD_SEA_SITES.every(({ id }) => {
      const pair = groups[id];
      return snapshot.sites[id] && pair?.length === 2 && pair.some(s => s.dataset === "surface") && pair.some(s => s.dataset === "pressure") &&
        pair.every(source => source.provider === "Open-Meteo" && source.transport === "Open-Meteo AWS Open Data" &&
          source.model === "gfs" && source.sourceFetchedAt === first.sourceFetchedAt && source.providerRunAt === first.providerRunAt);
    });
  });
}

export function cloudGalleryDay(day: OutlookDay, phase: "morning" | "evening", model: string, threshold: number, historical = false): GalleryDay {
  const summary = day.snapshot?.date === day.date && day.snapshot.model === model
    ? summarizeDay(day.snapshot, phase, threshold) : null;
  const eligible = summary && (!summary.reference || historical) ? summary.eligible : [];
  const reason = (id: string) => comparisonMessage({ ...day, summary }, id, phase, threshold, historical);
  return {
    date: day.date, reason,
    collectedAt: summary?.reference ? null : summary?.collectedAt,
    retainedAt: summary?.reference ? summary.collectedAt : null,
    status: historical ? "历史评分，仅供参考" : summary && !summary.reference
      ? [summary.status, threshold ? "门槛 " + threshold + " 分" : ""].filter(Boolean).join(" · ")
      : reason(""),
    values: new Map(eligible.map(({ site, window }) => [site.id,
      { score: window.score!, time: window.peakTime, facts: window.summary,
        clouds: [window.highCloud, window.midCloud, window.lowCloud] }])),
    layers: summary && (!summary.reference || historical) ? day.snapshot?.pressureFull17?.completeSites : undefined,
  };
}

export default function CloudSeaOutlook({
  days, phase, model, range, threshold, cooling, onDate, onSite, onRetry,
}: {
  days: OutlookDay[];
  phase: "morning" | "evening";
  model: string;
  range: number;
  threshold: number;
  cooling: string | null;
  onDate: (offset: OutlookOffset) => void;
  onSite: (offset: OutlookOffset, id: string) => void;
  onRetry?: () => void;
}) {
  const candidateIds = useComparisonCandidateIds();
  const [selection, setSelection] = useState<[string, string]>(["", ""]);
  const summaries = days.map((day) => ({
    ...day,
    summary: day.snapshot?.date === day.date && day.snapshot.model === model
      ? summarizeDay(day.snapshot, phase, threshold) : null,
  }));
  const ready = summaries.length === 2 && summaries.every((day) => day.summary && !day.summary.reference);
  const commonSites = ready ? (summaries[0].summary?.eligible ?? [])
    .filter(({ site }) => summaries[1].summary?.eligible.some((entry) => entry.site.id === site.id))
    .map(({ site }) => site) : [];

  const available = commonSites.filter(({ id }) => !selection.includes(id));
  const defaults = [...available.filter(({ id }) => candidateIds.has(id)), ...available.filter(({ id }) => !candidateIds.has(id))];
  const comparisonSites = selection.map((id, index) => id
    ? CLOUD_SEA_SITES.find((site) => site.id === id)
    : defaults[index === 1 && !selection[0] ? 1 : 0]);

  return (
    <section className="cloudsea-outlook" aria-label="明后日云海山峰">
      <div className="cloudsea-outlook-heading">
        <h2>明后日云海山峰</h2>
        <span>{phase === "morning" ? "晨间 05:00–08:00" : "傍晚 17:00–19:00"} · {model.toUpperCase()}</span>
        {onRetry && days.some((day) => day.snapshot === null) && days.every((day) => day.snapshot !== undefined) ? (
          <button type="button" className="cloudsea-outlook-retry" disabled={Boolean(cooling)} onClick={onRetry}>
            {cooling ?? "重试缺失日期"}
          </button>
        ) : null}
      </div>
      <div className="cloudsea-outlook-days">
        {summaries.map(({ offset, label, date, snapshot, summary }) => {
          return (
            <article key={date} className="cloudsea-outlook-day">
              <button type="button" onClick={() => onDate(offset)} aria-pressed={range === offset}
                aria-label={label + "排行"} className="cloudsea-outlook-date">
                <strong>{label} <small>{formatCompactCalendarDate(date)}</small></strong>
                <span>{summary?.status ?? (snapshot === undefined ? "读取中" : snapshot === null ? "暂无快照" : "日期或模型不符")}　›</span>
              </button>
              {summary ? <>
                <p className="cloudsea-outlook-meta">{summary.reference ? "留存评分" : "有效评分"} {summary.scoreCount ?? "—"}/{summary.total}
                  {summary.reference ? " · 仅供参考" : ""}
                </p>
                <p className="cloudsea-outlook-meta">
                  地面 {summary.surface ?? "—"}/{summary.total} · 压力层完整 {summary.pressure ?? "—"}/{summary.total}
                </p>
                {summary.fallbackNotice ? <p className="cloudsea-outlook-meta">{summary.fallbackNotice}</p> : null}
                {summary.tied > 1 ? <p className="cloudsea-outlook-meta">{summary.tied} 座山峰并列最高</p> : null}
                {summary.peaks.length ? <ul className="cloudsea-outlook-peaks" aria-label="已评分山峰">
                  {summary.peaks.map(({ site, window }) => (
                    <li key={site.id}>
                      <button type="button" onClick={() => onSite(offset, site.id)} aria-label={label + " " + site.name + "证据"}>
                        <span>{site.name}</span>
                        <WindowMetrics window={window} />
                      </button>
                    </li>
                  ))}
                </ul> : <p className="cloudsea-outlook-empty">
                  {summary.scoreCount ? "暂无达到门槛的山峰" : "当前时段暂无可发布评分"}
                </p>}
                {summary.facts.length ? <ul className="cloudsea-outlook-peaks" aria-label="未评分山峰天气">
                  {summary.facts.map(({ site }) => (
                    <li key={site.id}>
                      <button type="button" onClick={() => onSite(offset, site.id)} aria-label={label + " " + site.name + "证据"}>
                        <span>{site.name}</span>
                        <small>仅天气证据</small>
                      </button>
                    </li>
                  ))}
                </ul> : null}
                <p className="cloudsea-outlook-meta">{summary.collectedAt
                  ? "Open-Meteo · 最早采集 " + summary.collectedAt : "采集时间待核"}</p>
              </> : <p className="cloudsea-outlook-empty">{snapshot === undefined ? "正在逐日读取预报"
                : cooling ? cooling + "，稍后按日读取" : "点击日期，读取该日并查看排行"}</p>}
            </article>
          );
        })}
      </div>
      <div className="cloudsea-outlook-comparison">
        <div className="cloudsea-outlook-comparison-heading">
          <h3>同一山峰两日对比</h3>
          <span aria-live="polite">{ready ? "有效共同山峰 " + commonSites.length + " 座" : "有效共同山峰待核"}</span>
        </div>
        {comparisonSites.some(Boolean) ? <>
          <div className="cloudsea-outlook-selection">
            {selection.map((id, index) => {
              const other = comparisonSites[1 - index]?.id;
              const options = commonSites.filter((site) => site.id !== other);
              const selected = comparisonSites[index];
              return (
                <label key={index}>
                  <span>第 {index + 1} 座对照山峰</span>
                  <select value={id} onChange={(event) => {
                    const next = event.currentTarget.value;
                    setSelection(index === 0 ? [next, selection[1]] : [selection[0], next]);
                  }}>
                    <option value="">{id || !selected ? "自动选取" : "自动 · " + selected.name}</option>
                    {id && selected && !options.some((site) => site.id === id) ? <option value={id}>{selected.name}</option> : null}
                    {options.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
                  </select>
                </label>
              );
            })}
          </div>
          <table className="cloudsea-outlook-table" aria-label="同一山峰两日对比">
            <thead>
              <tr>
                <th scope="col">山峰</th>
                {summaries.map(({ date, label }) => <th key={date} scope="col">{label} {formatCompactCalendarDate(date)}</th>)}
              </tr>
            </thead>
            <tbody>
              {comparisonSites.map((site) => site ? (
                <tr key={site.id}>
                  <th scope="row">{site.name}</th>
                  {summaries.map((day) => {
                    const entry = !day.summary?.reference && day.summary?.eligible.find(({ site: ranked }) => ranked.id === site.id);
                    return <td key={day.date}>{entry ? (
                      <button type="button" onClick={() => onSite(day.offset, site.id)}>
                        <WindowMetrics window={entry.window} />
                      </button>
                    ) : <span className="cloudsea-outlook-no-value">— {comparisonMessage(day, site.id, phase, threshold)}</span>}</td>;
                  })}
                </tr>
              ) : null)}
            </tbody>
          </table>
        </> : <p className="cloudsea-outlook-empty">
          {summaries.some(({ snapshot }) => snapshot === undefined)
            ? "等待两日预报"
            : ready ? "两日暂无同时达到门槛的山峰" : "两日需要同一模型、同一时段的可用预报"}
        </p>}
      </div>
    </section>
  );
}
