"use client";

import dynamic from "next/dynamic";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { resolveWallHour } from "@/lib/absoluteForecastTime";
import { forecastSourceFetchedAt } from "@/lib/forecastIntegrity";
import { formatSourceUpdateTime } from "@/lib/sourceTime";
import { useStore } from "@/lib/store";
import { useNightEvidence } from "@/hooks/useNightEvidence";
import { buildDecisionSummary } from "@/lib/decisionSummary";
import MobileDataSheet from "@/components/MobileDataSheet";
import SourcePopover from "@/components/SourcePopover";

const CloudTimeline = dynamic(() => import("@/components/CloudTimeline"));

export default function HomeDataSheet({ children, compactContent, candidatePane }: {
  children: ReactNode;
  compactContent: ReactNode;
  candidatePane: ReactNode;
}) {
  const { state } = useStore();
  const [sourceOpen, setSourceOpen] = useState(false);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const closeSource = useCallback(() => {
    setSourceOpen(false);
    window.requestAnimationFrame(() => sourceButton.current?.focus({ preventScroll: true }));
  }, []);
  const leadIndex = Math.max(0, state.nightKeys.indexOf(state.selectedNight));
  const { evaluation, loading: nightLoading, error: nightError } = useNightEvidence(
    state.forecast, state.selectedLocation, state.cloudState.model, state.selectedNight, leadIndex,
  );
  const model = buildDecisionSummary({
    location: state.selectedLocation,
    evaluation,
    loading: state.loading || nightLoading,
    hasWeatherFacts: state.forecast?.metadata?.model === state.cloudState.model && state.forecast.hourly.some(hour => [hour.cloudCover, hour.precipitation, hour.windSpeed].some(value => value != null && Number.isFinite(value))),
    updatedAt: state.forecast?.metadata?.fetchedAt ?? state.forecast?.fetchedAt ?? state.forecastAvailability.lastSuccessAt ?? null,
  });
  const matchingForecast = state.forecast?.metadata?.model === state.cloudState.model && state.forecast.locationId === state.selectedLocation?.id ? state.forecast : null;
  const rawHour = matchingForecast ? resolveWallHour(matchingForecast.hourly, state.cloudState.activeForecastTime ?? "", state.cloudState.activeForecastEpoch) : null;
  const rawValue = (value: number | null | undefined, unit: string) => value != null && Number.isFinite(value) ? String(Math.round(value * 10) / 10) + unit : "—";
  const manualNight = matchingForecast?.metadata?.manualNight;
  const rawFacts = matchingForecast ? <section className="mobile-sheet-weather-facts" aria-label="当前时次原始天气">
    <div className="small"><b>{matchingForecast.metadata?.model.toUpperCase()}</b> · {rawHour?.time ?? "所选时次暂无数据"} · {matchingForecast.metadata?.stale ? "旧预报，仅供参考" : manualNight ? "手动批次" : "预报原值"}</div>
    <div className="small">云 {rawValue(rawHour?.cloudCover, "%")} · 雨 {rawValue(rawHour?.precipitation, "mm")} · 风 {rawValue(rawHour?.windSpeed, "m/s")}</div>
    {manualNight ? <details>
      <summary>Open-Meteo AWS · 起报 {formatSourceUpdateTime(matchingForecast.metadata?.providerRunAt)} · 采集 {formatSourceUpdateTime(forecastSourceFetchedAt(matchingForecast))}</summary>
      <div>起报 {matchingForecast.metadata?.providerRunAt}<br />采集 {forecastSourceFetchedAt(matchingForecast)}<br />GEFS 三小时降水概率插值，露点、风和天气代码由模型字段推导。</div>
    </details>
      : <div className="small muted">来源 Open-Meteo · 抓取 {forecastSourceFetchedAt(matchingForecast) ?? "未提供"}；评分暂缓不代表这些字段不存在。</div>}
  </section> : null;
  const darkSky = state.mapWorkspace === "sites";
  const bortle = state.sample?.bortle;
  const freshness = state.forecastAvailability.freshnessStatus;
  const forecastStatus = freshness
    ? `${freshness === "expired" ? "天气资料已过期" : "天气来源时间待核"}${state.forecastAvailability.error ? `：${state.forecastAvailability.error}` : ""}`
    : state.forecastAvailability.error
    ? `${state.forecastAvailability.staleInUse ? "旧预报" : "天气不可用"}：${state.forecastAvailability.error}`
    : state.loading ? "正在读取逐小时预报" : nightLoading ? "正在计算夜间观测条件" : nightError ? "夜间评分暂不可用" : null;

  return <MobileDataSheet
    title={state.selectedLocation?.name ?? (darkSky ? "暗夜选址" : "今夜观测")}
    conclusion={darkSky ? (bortle != null && bortle >= 1 && bortle <= 9 ? `暗空参考 B${bortle} · ${model.gradeLabel}` : `暗空资料未知 · ${model.gradeLabel}`) : model.gradeLabel}
    bestTime={darkSky ? `年度夜光参考 · 今晚窗口 ${model.windowLabel}` : `最佳窗口 ${model.windowLabel}`}
    status={forecastStatus}
    selectionKey={String(state.locationSelectionRevision)}
  >{(level) => level === "full" ? <>
    {rawFacts}<CloudTimeline />{children}
    <section className="mobile-sheet-candidates" aria-label="候选地点对比">{candidatePane}</section>
    <button ref={sourceButton} type="button" className="mobile-sheet-source" aria-haspopup="dialog" aria-expanded={sourceOpen}
      onClick={() => setSourceOpen(true)}>数据依据与局限</button>
    <SourcePopover open={sourceOpen} onClose={closeSource} />
  </> : <>{rawFacts}{compactContent}</>}</MobileDataSheet>;
}
