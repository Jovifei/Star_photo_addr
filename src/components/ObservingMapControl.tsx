"use client";

import "./deferred-panels.css";

import { SlidersHorizontal } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import {
  OBSERVING_SITES,
  OBSERVING_SITE_COUNT,
  snapshotScoreAtTime,
} from "@/lib/observingSitePresentation";
import {
  describeBortleLevels,
  filterSitesByBortleLevels,
  toggleBortleLevel,
} from "@/lib/bortleFilters";
import {
  forecastTimeWindow,
  formatHourWithDate,
  formatNightLabel,
  isInNight,
  scoreDateForForecastTime,
} from "@/lib/nighttime";
import type { BortleLevel, ObservationSnapshot, RecommendationBand } from "@/lib/types";
import { presentMapRecommendationEligibility } from "@/lib/dataPresentation";

const MOBILE_PANEL_QUERY =
  "(max-width: 768px), (max-height: 520px) and (max-width: 1024px)";

const BAND_FILTERS: Array<{ id: Exclude<RecommendationBand, "unknown">; label: string; range: string; color: string }> = [
  { id: "priority", label: "优先", range: "85–100", color: "#63e6e2" },
  { id: "recommended", label: "推荐", range: "70–84", color: "#76d69b" },
  { id: "watch", label: "观望", range: "55–69", color: "#e8bb72" },
  { id: "not-recommended", label: "不推荐", range: "0–54", color: "#e97979" },
];

export function shouldClampActiveForecastTime(
  activeForecastTime: string | null | undefined,
  scoreTimes: string[],
  selectedNight: string,
): boolean {
  if (!scoreTimes.length) return false;
  if (!activeForecastTime) return true;
  if (scoreTimes.includes(activeForecastTime)) return false;
  return !isInNight(activeForecastTime, selectedNight);
}

export default function ObservingMapControl({
  docked = false,
}: {
  docked?: boolean;
} = {}) {
  const { state, setCloud, setCatalogForecastTime, setRecommendationThreshold, setObservingBortleLevels, setObservingBortleLimit, setRecommendationBands } = useStore();
  const updateCatalogForecastTime = useMemo(() => setCatalogForecastTime ?? ((time: string | null) => setCloud({ activeForecastTime: time, playing: false })), [setCatalogForecastTime, setCloud]);
  const isSitesWorkspace = state.mapWorkspace === "sites";
  // Floating phone panels default to a title strip. Inside the mobile drawer
  // the full form remains expanded because the drawer itself provides the
  // space management and close control.
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    if (docked) return;
    const query = window.matchMedia(MOBILE_PANEL_QUERY);
    if (!query.matches) return;
    queueMicrotask(() => setCollapsed(true));
  }, [docked]);
  // This panel can mount after a rail selection. It must not re-anchor the
  // shared forward window to that selected hour and clamp another control.
  const scoreWindowStart = state.catalogForecastWindowStart ?? state.forecastWindowStart;
  const catalogSelectedNight = state.catalogSelectedNight ?? state.selectedNight;
  const catalogForecastTime = state.catalogForecastTime ?? state.cloudState.activeForecastTime;
  const windowNoteId = useId();
  const scoreTimes = useMemo(() => forecastTimeWindow(scoreWindowStart, 72), [scoreWindowStart]);
  const [snapshot, setSnapshot] = useState<ObservationSnapshot | null>(null);
  const [snapshotErrorTime, setSnapshotErrorTime] = useState<string | null>(null);
  const snapshotRequestId = useRef(0);
  const forwardScoreTime = scoreTimes.includes(catalogForecastTime ?? "")
    ? catalogForecastTime!
    : scoreTimes[0] ?? "";
  const selectedTime = catalogForecastTime;
  const selectedNightOutsideWindow = Boolean(selectedTime && !scoreTimes.includes(selectedTime) && isInNight(selectedTime, catalogSelectedNight));
  const activeScoreTime = selectedNightOutsideWindow ? selectedTime! : forwardScoreTime;
  const snapshotRequestKey = `${activeScoreTime}|${state.cloudState.model}|${catalogSelectedNight}`;

  useEffect(() => {
    if (
      !activeScoreTime ||
      !shouldClampActiveForecastTime(
        catalogForecastTime,
        scoreTimes,
        catalogSelectedNight,
      )
    ) return;
    updateCatalogForecastTime(activeScoreTime);
  }, [activeScoreTime, scoreTimes, updateCatalogForecastTime, catalogForecastTime, catalogSelectedNight]);

  useEffect(() => {
    if (!activeScoreTime) return;
    const requestId = snapshotRequestId.current + 1;
    snapshotRequestId.current = requestId;
    const controller = new AbortController();
    const params = new URLSearchParams({
      date: scoreDateForForecastTime(activeScoreTime, catalogSelectedNight),
      days: "1",
      model: state.cloudState.model,
      time: activeScoreTime,
    });
    fetch(`/api/observing/snapshot?${params.toString()}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok) throw new Error(payload?.error ?? "观星评分暂时不可用");
        return payload as ObservationSnapshot;
      })
      .then((payload) => {
        if (controller.signal.aborted || requestId !== snapshotRequestId.current) return;
        setSnapshot(payload);
        setSnapshotErrorTime(null);
      })
      .catch((error) => {
        if (error?.name !== "AbortError" && !controller.signal.aborted && requestId === snapshotRequestId.current) {
          setSnapshotErrorTime(snapshotRequestKey);
        }
      });
    return () => controller.abort();
  }, [activeScoreTime, snapshotRequestKey, state.cloudState.model, catalogSelectedNight]);

  // A response for the previous slider position must not be used while the
  // new hourly snapshot is in flight. The API cache key includes focusTime,
  // so this check keeps the numbers and marker colours on the same ISO hour.
  const activeSnapshot = snapshot?.focusTime === activeScoreTime && snapshot.model === state.cloudState.model
    ? snapshot
    : null;
  const snapshotStatus = snapshotErrorTime === snapshotRequestKey
    ? "degraded"
    : activeSnapshot
      ? activeSnapshot.stale ? "degraded" : "available"
      : "loading";

  const baseSites = useMemo(
    () => filterSitesByBortleLevels(OBSERVING_SITES, state.observingBortleLevels),
    [state.observingBortleLevels],
  );
  const bortleCounts = useMemo(() => {
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const site of OBSERVING_SITES) {
      counts[site.bortle] = (counts[site.bortle] ?? 0) + 1;
    }
    return counts;
  }, []);
  const bortleThreeCount = bortleCounts[1] + bortleCounts[2] + bortleCounts[3];
  const scoreByBand = useMemo(() => {
    const counts: Record<Exclude<RecommendationBand, "unknown">, number> = {
      priority: 0,
      recommended: 0,
      watch: 0,
      "not-recommended": 0,
    };
    for (const site of baseSites) {
      const score = snapshotScoreAtTime(activeSnapshot, site.id);
      if (score?.band && score.band !== "unknown") counts[score.band] += 1;
    }
    return counts;
  }, [activeSnapshot, baseSites]);
  const thresholdCount = useMemo(
    () => baseSites.filter((site) => {
      const score = snapshotScoreAtTime(activeSnapshot, site.id)?.score;
      return score != null && score >= state.recommendationThreshold;
    }).length,
    [activeSnapshot, baseSites, state.recommendationThreshold],
  );
  const unknownCount = useMemo(
    () => baseSites.filter((site) => snapshotScoreAtTime(activeSnapshot, site.id)?.band === "unknown" || !snapshotScoreAtTime(activeSnapshot, site.id)).length,
    [activeSnapshot, baseSites],
  );
  const mapRecommendationState = presentMapRecommendationEligibility({
    loading: snapshotStatus === "loading",
    requestFailed: snapshotErrorTime === snapshotRequestKey,
    hasSnapshot: Boolean(activeSnapshot),
    stale: Boolean(activeSnapshot?.stale),
    publishableCount: Math.max(0, baseSites.length - unknownCount),
  });
  const visibleCount = useMemo(
    () => baseSites.filter((site) => {
      const score = snapshotScoreAtTime(activeSnapshot, site.id);
      if (state.recommendedOnly && (score?.score == null || score.score < state.recommendationThreshold)) return false;
      if (score?.band && score.band !== "unknown" && !state.visibleRecommendationBands.includes(score.band)) return false;
      return true;
    }).length,
    [activeSnapshot, baseSites, state.recommendedOnly, state.recommendationThreshold, state.visibleRecommendationBands],
  );

  function describeScoreTime(time: string): string {
    if (!time) return "等待预报时间";
    const date = time.slice(0, 10);
    const startDate = scoreWindowStart.slice(0, 10);
    const dayOffset = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${startDate}T12:00:00Z`)) / 86_400_000);
    const dayLabel = dayOffset === 0 ? "今日" : dayOffset === 1 ? "明日" : dayOffset === 2 ? "后日" : `第 ${dayOffset + 1} 天`;
    return `${dayLabel} · ${formatNightLabel(date, true)} ${time.slice(11, 16)}`;
  }

  function setScoreTime(index: number) {
    const time = scoreTimes[Math.min(Math.max(index, 0), Math.max(0, scoreTimes.length - 1))];
    if (time) updateCatalogForecastTime(time);
  }

  return (
    <section
      className="observing-map-control"
      data-collapsed={collapsed ? "true" : "false"}
      data-docked={docked ? "true" : "false"}
      aria-label="全国观星地点筛选与图层"
      data-score-time={activeScoreTime}
      data-score-status={snapshotStatus}
      data-score-threshold-count={activeSnapshot ? thresholdCount : ""}
    >
      <div className="observing-map-control-title">
        <span><SlidersHorizontal size={14} aria-hidden="true" />观星地点</span>
        <b>{isSitesWorkspace ? `${baseSites.length} / ${OBSERVING_SITE_COUNT} 个点` : `${activeSnapshot ? visibleCount : "—"} / ${baseSites.length} 个点`}</b>
        {!docked && (
          <button
            type="button"
            className="observing-collapse-toggle"
            onClick={() => setCollapsed((value) => !value)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "展开观星地点面板" : "折叠观星地点面板"}
          >
            {collapsed ? "▾" : "▴"}
          </button>
        )}
      </div>
      <div className="observing-mode-hint">
        <small>
          {isSitesWorkspace
            ? "选址模式：先用点位库参考 B 与海拔筛长期候选，再结合 VIIRS 夜光参考；参考 B 不是当前栅格/SQM 实测，也不进入今晚天气评分。"
            : "图层（云图 · 预报/实况、光污染）请使用地图顶部图层条；本面板专注地点筛选与评分门槛。"}
        </small>
      </div>
      <label className="observing-filter-row">
        <span>参考 B 筛选 · {describeBortleLevels(state.observingBortleLevels)}</span>
        <select
          value={state.observingBortleLevels.length === 3 && state.observingBortleLevels.every((level, index) => level === index + 1) ? "3" : state.observingBortleLevels.length === 4 ? "4" : "custom"}
          onChange={(event) => {
            if (event.target.value === "3" || event.target.value === "4") {
              setObservingBortleLimit(Number(event.target.value) as 3 | 4);
            }
          }}
          aria-label="目录参考 B 地点范围"
        >
          <option value="3">参考 B1–B3 · {bortleThreeCount} 个</option>
          <option value="4">参考 B1–B4 · {OBSERVING_SITE_COUNT} 个</option>
          <option value="custom" disabled>自定义档位</option>
        </select>
      </label>
      <small className="observing-bortle-legend">
        参考 B 借用 Bortle 1–4 的含义做点位目录标注，数字越小代表整理资料中的暗空条件越好：
        B1 极暗 · B2 自然暗夜 · B3 乡村夜空 · B4 乡村/郊区过渡。
        这些值只用于点位库筛选与着色，不是当前坐标的授权栅格或现场 SQM 实测，也不进入实时天气推荐分。
      </small>
      {isSitesWorkspace ? (
        <div className="observing-baseline-stats" aria-label="全国点位目录参考 B 分布">
          <span className="observing-baseline-title">参考分布 · 全国点位库</span>
          <div className="observing-baseline-grid">
            {[1, 2, 3, 4].map((band) => (
              <button
                key={band}
                type="button"
                className="observing-baseline-chip"
                data-bortle={band}
                aria-pressed={state.observingBortleLevels.includes(band as BortleLevel)}
                aria-label={`筛选参考 B${band} 点位，${bortleCounts[band] ?? 0} 个`}
                onClick={() => setObservingBortleLevels(toggleBortleLevel(state.observingBortleLevels, band as BortleLevel))}
              >
                <b>参考 B{band}</b>
                <span>{bortleCounts[band] ?? 0} 个</span>
              </button>
            ))}
          </div>
          <small>先按目录参考 B 圈出长期候选，再结合 VIIRS 夜光和可用的真实栅格读数复核；最后切回今夜观测核对当天云况与窗口。</small>
        </div>
      ) : (
        <>
          <label className="observing-threshold-row">
            <span>推荐门槛 <b>{state.recommendationThreshold}</b></span>
            <input type="range" min="50" max="90" step="5" value={state.recommendationThreshold} onChange={(event) => setRecommendationThreshold(Number(event.target.value))} aria-label="推荐分数门槛" />
          </label>
          <div className="observing-score-window" aria-label="观星评分时间窗口">
            <div className="observing-score-window-title">
              <span>评分时次</span>
              <strong>{selectedNightOutsideWindow ? `观测夜 · ${formatNightLabel(catalogSelectedNight, true)} ${formatHourWithDate(activeScoreTime, catalogSelectedNight)}` : describeScoreTime(activeScoreTime)}</strong>
            </div>
            <input
              type="range"
              min="0"
              max={Math.max(0, scoreTimes.length - 1)}
              value={Math.max(0, scoreTimes.indexOf(forwardScoreTime))}
              onChange={(event) => setScoreTime(Number(event.target.value))}
              aria-label="观星评分时间滑窗"
              aria-valuetext={describeScoreTime(forwardScoreTime)}
              aria-describedby={selectedNightOutsideWindow ? windowNoteId : undefined}
              disabled={!scoreTimes.length}
            />
            {selectedNightOutsideWindow && <small id={windowNoteId}>当前选择来自观测夜，拖动滑窗切回未来72小时</small>}
            <div className="observing-score-window-ticks" aria-hidden="true">
              <span>现在</span><span>明天</span><span>后天</span><span>+72h</span>
            </div>
            <small data-testid="map-recommendation-eligibility" data-state={mapRecommendationState.code}>
              推荐门禁：{mapRecommendationState.label} · {mapRecommendationState.detail}
            </small>
          </div>
          <div className="observing-score-counts" aria-label="当前时次评分数量">
            <span>当前显示 <b>{activeSnapshot ? visibleCount : "—"}</b></span>
            <span>≥{state.recommendationThreshold}分 <b>{activeSnapshot ? thresholdCount : "—"}</b></span>
          </div>
          <small className="observing-score-provenance" data-testid="observing-score-provenance">
            数据身份：{state.cloudState.model.toUpperCase()} · 预报时次 {activeScoreTime || "—"} · 原始抓取 {activeSnapshot?.sourceFetchedAt ?? "未提供"} ·
            推荐门禁：{mapRecommendationState.label} · 多模型核验：未检查
          </small>
          <div className="observing-score-legend" aria-label="推荐评分颜色筛选">
            {BAND_FILTERS.map((filter) => (
              <label className="observing-band-option" key={filter.id}>
                <input
                  type="checkbox"
                  checked={state.visibleRecommendationBands.includes(filter.id)}
                  onChange={() => {
                    const next = state.visibleRecommendationBands.includes(filter.id)
                      ? state.visibleRecommendationBands.filter((band) => band !== filter.id)
                      : [...state.visibleRecommendationBands, filter.id];
                    setRecommendationBands(next);
                  }}
                  aria-label={`显示${filter.label}地点`}
                />
                <i style={{ background: filter.color }} />
                <span><b>{filter.range}</b> {filter.label} <em>{activeSnapshot ? scoreByBand[filter.id] : "—"}</em></span>
              </label>
            ))}
            <span className="observing-unknown-option">
              <i style={{ background: "#8494a5" }} />
              <span><b>—</b> 数据不足 <em>{activeSnapshot ? unknownCount : "—"}</em></span>
            </span>
          </div>
        </>
      )}
      <small className="observing-map-control-note">{isSitesWorkspace ? "点击参考 B1–B4 档位可组合筛选；地图点颜色表示目录参考等级，不代表当前 SQM/栅格实测。点击地点后可在详情中读取可用的真实暗夜数值。" : "参考 B 档位只筛点位目录；评分档位由当前时次天气计算。灰色点为当前时次数据不足，不代表低分。"}</small>
    </section>
  );
}
