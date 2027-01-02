"use client";
import dynamic from "next/dynamic";
import { normalizeEpochHours, resolveWallHour } from "@/lib/absoluteForecastTime";

import { createContext, useContext, useCallback, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Pause, Play } from "lucide-react";
import { useStore } from "@/lib/store";
import { NIGHT_END, NIGHT_START } from "@/lib/constants";
import { buildNightTimes, forecastTimeWindow, formatHourWithDate, formatNightLabel, nightRangeKeys } from "@/lib/nighttime";
import { HOURS_PER_NIGHT } from "@/lib/nighttime";
import { isInNight } from "@/lib/nighttime";
import { aggregateForecastHour, getValuesAtTime } from "@/lib/cloudGrid";
import { forecastSourceFetchedAt, missingNightInputs, scoreCoreWeather } from "@/lib/forecastIntegrity";
import { presentHourlyDataValidity } from "@/lib/dataPresentation";
import type { CloudGridData, HourWeather, SatelliteFrame } from "@/lib/types";
import { useNightEvidence } from "@/hooks/useNightEvidence";

const TimelineExpansion = createContext(false);
function TimelineLoading() {
  const expanded = useContext(TimelineExpansion);
  const height = expanded ? "min(42dvh, 480px)" : 64;
  return <section className={`cloud-timeline ${expanded ? "is-expanded" : "is-collapsed"}`} aria-label="正在加载时间工作台" aria-busy="true" style={{ flex: `0 0 ${typeof height === "number" ? `${height}px` : height}`, height }} />;
}
const CloudTimelineSurface = dynamic(() => import("./CloudTimelineSurface"), {
  ssr: false,
  // Reserve the initial rail geometry without exposing buttons before they work.
  loading: TimelineLoading,
});
const HourlyForecastMatrix = dynamic(() => import("./HourlyForecastMatrix"), {
  loading: () => <div className="cloud-observation-note" role="status">正在加载小时预报…</div>,
});

const RANGE_OPTIONS: Array<{ value: 1 | 5 | 7; label: string }> = [
  { value: 1, label: "今晚" },
  { value: 5, label: "5 夜" },
  { value: 7, label: "7 夜" },
];
const PLAY_BASE_INTERVAL_MS = 1500;
const PLAY_SPEEDS = [0.5, 1, 2] as const;

function buildSchedule(nightKeys: string[]): Array<{ time: string; nightKey: string }> {
  return nightKeys.flatMap((nightKey) =>
    buildNightTimes(nightKey).map((time) => ({ time, nightKey })),
  );
}

/** Grid cells share instants, while labels belong to the point or catalog clock. */
function buildGridTimelineHours(grid: CloudGridData | null, timeZone?: string): HourWeather[] {
  const source = grid?.forecasts[0];
  if (!grid || !source || !timeZone) return [];
  if (source.metadata?.timeAxisVersion === "epoch-v1") {
    if (grid.forecasts.some(forecast => forecast.metadata?.timeAxisVersion !== "epoch-v1")) return [];
    try {
      // Cells usually share one absolute axis. Normalize that axis once per
      // derivation, while still validating every distinct (including bad) axis.
      const axes = new Map<string, HourWeather[]>();
      const clocks = grid.forecasts.map(forecast => {
        const epochs = forecast.hourly.map(hour => hour.epochSeconds!);
        if (epochs.some(epoch => typeof epoch !== "number")) throw new Error("无效绝对时间轴");
        const key = epochs.map(epoch => Object.is(epoch, -0) ? "-0" : String(epoch)).join(",");
        let hours = axes.get(key);
        if (!hours) {
          hours = normalizeEpochHours(epochs, timeZone);
          axes.set(key, hours);
        }
        return { timezone: forecast.timezone, hours };
      });
      const clock = clocks.find(item => item.timezone === timeZone) ??
        clocks.find(item => item.hours.length && item.hours.every(hour => hour.time.endsWith(":00")));
      const byEpoch = grid.forecasts.map(forecast => new Map(forecast.hourly.map(hour => [hour.epochSeconds, hour])));
      return (clock?.hours ?? []).map(clock => ({
        ...aggregateForecastHour(byEpoch.map(hours => hours.get(clock.epochSeconds)), clock.time),
        ...clock,
      }));
    } catch { return []; }
  }
  if (source.metadata?.timeAxisVersion !== undefined || source.timezone !== timeZone ||
    grid.forecasts.some(forecast => forecast.metadata?.timeAxisVersion !== undefined || forecast.timezone !== timeZone || forecast.utcOffsetSeconds !== source.utcOffsetSeconds)) return [];
  // Legacy repeated wall clocks deliberately select the first occurrence.
  const byWallTime = grid.forecasts.map(forecast => {
    const hours = new Map<string, HourWeather>();
    for (const hour of forecast.hourly) if (!hours.has(hour.time)) hours.set(hour.time, hour);
    return hours;
  });
  return source.hourly.map(hour => aggregateForecastHour(
    byWallTime.map(hours => hours.get(hour.time)), hour.time,
  ) ?? { time: hour.time });
}

function formatTimelineTime(time: string): string {
  if (!time) return "暂无";
  if (time.length === 10) return time;
  // Provider and GIBS timestamps are already wall-clock labels for their
  // respective time domain. Format the string directly instead of reparsing
  // it in the browser's timezone, which could shift an hour or differ on SSR.
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(time);
  if (!match) return time.slice(11, 16);
  const [, , month, day, hour, minute] = match;
  return `${Number(month)}/${Number(day)} ${hour}:${minute}`;
}

function activeForecastTimeLabel(time?: string): string {
  if (!time) return "暂无";
  return time.replace("T", " ");
}

function previousDateKey(date: string): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

/** Night bucket of an ISO hour: 20:00–05:00 rolls 00–05 into the prior date. */
function nightKeyOfTime(time: string): string {
  const hour = Number(time.slice(11, 13));
  const date = time.slice(0, 10);
  if (hour <= 5) return previousDateKey(date);
  return date;
}

interface TrackTick {
  time: string;
  epochSeconds?: number;
  offsetLabel?: string;
  label: string;
}

interface TrackSegment {
  key: string;
  kind: "night" | "day";
  label: string;
  ticks: TrackTick[];
}

/**
 * Group the flat hourly timeline into night rails with collapsed daytime
 * gaps, so 72 hours of forecast become "tonight / tomorrow / …" tracks with
 * directly clickable hour ticks instead of one opaque 73-step slider.
 */
function buildTrackSegments(
  items: Array<{ time: string; epochSeconds?: number; utcOffsetSeconds?: number }>,
  satellite: boolean,
): TrackSegment[] {
  if (!items.length) return [];
  if (satellite) {
    // Evenly spaced probes including both ends, capped at eight.
    const tickCount = Math.min(items.length, 8);
    const ticks = Array.from({ length: tickCount }, (_, position) => {
      const index = Math.round((position * (items.length - 1)) / Math.max(1, tickCount - 1));
      const item = items[index];
      return { time: item.time, label: formatTimelineTime(item.time).slice(6) };
    });
    return [{ key: "obs-24h", kind: "night", label: "过去 24 小时", ticks }];
  }
  const segments: TrackSegment[] = [];
  for (const [index, item] of items.entries()) {
    const hour = Number(item.time.slice(11, 13));
    const isDayHour = hour >= 6 && hour <= 19;
    if (isDayHour) {
      if (hour % 6 !== 0 && index !== 0 && index !== items.length - 1) continue;
      let day = segments[segments.length - 1];
      if (!day || day.kind !== "day") {
        day = { key: `day-${item.time.slice(0, 10)}`, kind: "day", label: "白天", ticks: [] };
        segments.push(day);
      }
      day.ticks.push({ time: item.time, epochSeconds: item.epochSeconds, label: String(hour) });
      continue;
    }
    const nightKey = nightKeyOfTime(item.time);
    let segment = segments.find((candidate) => candidate.kind === "night" && candidate.key === nightKey);
    if (!segment) {
      segment = { key: nightKey, kind: "night", label: formatNightLabel(nightKey, true), ticks: [] };
      segments.push(segment);
    }
    segment.ticks.push({ time: item.time, epochSeconds: item.epochSeconds, offsetLabel: item.epochSeconds != null ? " UTC" + ((item.utcOffsetSeconds ?? 0) >= 0 ? "+" : "") + (item.utcOffsetSeconds ?? 0) / 3600 : undefined, label: String(hour) });
  }
  return segments;
}

export default function CloudTimeline({ hidden = false, initiallySelected = false, initialWorkspace }: { hidden?: boolean; initiallySelected?: boolean; initialWorkspace?: "sites" | "tonight" }) {
  const { state, setCloud, selectNight } = useStore();
  const [workspaceRestored, setWorkspaceRestored] = useState(!initialWorkspace || state.mapWorkspace === initialWorkspace);
  if (!workspaceRestored && state.mapWorkspace === initialWorkspace) setWorkspaceRestored(true);
  // 选址工作区回答的是长期本底问题：天气时间轴整体让位。
  const isSitesWorkspace = (workspaceRestored ? state.mapWorkspace : initialWorkspace) === "sites";
  const { cloudState, selectedNight, cloudGrid, forecast, selectedLocation } = state;
  const [expansion, setExpansion] = useState({ locationId: selectedLocation?.id ?? null, expanded: initiallySelected });
  const expanded = expansion.expanded;
  const [playSpeed, setPlaySpeed] = useState<(typeof PLAY_SPEEDS)[number]>(1);
  const [auxiliary, setAuxiliary] = useState<{ key: string; aqi: number | null; kp: number | null } | null>(null);
  if ((hidden || !selectedLocation) && auxiliary) setAuxiliary(null);
  const nightKeys = useMemo(
    () => nightRangeKeys(selectedNight, cloudState.range),
    [selectedNight, cloudState.range],
  );
  const schedule = useMemo(() => buildSchedule(nightKeys), [nightKeys]);
  const isSatelliteMode = cloudState.overlayMode === "satellite-cloud";
  const isNightLightsMode = cloudState.overlayMode === "night-lights";
  const canExpandDetails = !isNightLightsMode;
  if (selectedLocation && canExpandDetails && expansion.locationId !== selectedLocation.id) {
    setExpansion({ locationId: selectedLocation.id, expanded: true });
  }
  const timelineExpanded = canExpandDetails && expanded;
  const pointForecast = forecast?.metadata?.model === cloudState.model ? forecast : null;
  const activeGrid = cloudGrid?.model === cloudState.model ? cloudGrid : null;
  const displayTimeZone = pointForecast?.timezone ?? (selectedLocation ? selectedLocation.timezone : "Asia/Shanghai");
  const gridHours = useMemo(
    () => pointForecast ? [] : buildGridTimelineHours(activeGrid, displayTimeZone),
    [activeGrid, displayTimeZone, pointForecast],
  );
  const forecastSource = pointForecast
    ? "取样点"
    : gridHours.length
      ? "地图采样网格平均"
      : "暂无有效预报";
  const forecastHours = useMemo(
    () => pointForecast?.hourly ?? gridHours,
    [gridHours, pointForecast],
  );
  const forwardTimes = useMemo(
    () => forecastTimeWindow(state.forecastWindowStart, 72),
    [state.forecastWindowStart],
  );
  const forecastTimeline = useMemo(
    () => {
      const window = new Set(forwardTimes);
      return forecastHours.filter(hour => window.has(hour.time)).map(hour => ({ time: hour.time, epochSeconds: hour.epochSeconds, utcOffsetSeconds: hour.utcOffsetSeconds, nightKey: nightKeyOfTime(hour.time) }));
    },
    [forecastHours, forwardTimes],
  );
  const observationTimeline = state.satelliteFrames;
  const timelineItems = useMemo(
    () => isNightLightsMode ? [] : isSatelliteMode ? observationTimeline : forecastTimeline,
    [forecastTimeline, isNightLightsMode, isSatelliteMode, observationTimeline],
  );
  const activeTimelineIndex = isSatelliteMode
    ? observationTimeline.findIndex((frame) => frame.time === cloudState.activeObservationTime)
    : forecastTimeline.findIndex((item) => item.time === cloudState.activeForecastTime && (cloudState.activeForecastEpoch == null || item.epochSeconds === cloudState.activeForecastEpoch));
  const safeTimelineIndex = timelineItems.length
    ? Math.min(Math.max(activeTimelineIndex >= 0 ? activeTimelineIndex : 0, 0), timelineItems.length - 1)
    : 0;
  const activeTimelineTime = isNightLightsMode ? null : isSatelliteMode
    ? (timelineItems[safeTimelineIndex] as SatelliteFrame | undefined)?.time ?? null
    : cloudState.activeForecastTime ?? timelineItems[safeTimelineIndex]?.time ?? null;
  const activeScheduleIndex = cloudState.activeForecastTime
    ? schedule.findIndex((item) => item.time === cloudState.activeForecastTime)
    : -1;
  const safeIndex = schedule.length
    ? Math.min(Math.max(activeScheduleIndex >= 0 ? activeScheduleIndex : 0, 0), schedule.length - 1)
    : 0;
  const current = isSatelliteMode
    ? { time: activeTimelineTime ?? "", nightKey: selectedNight }
    : activeScheduleIndex >= 0
    ? schedule[safeIndex]
    : cloudState.activeForecastTime
      ? { time: cloudState.activeForecastTime, nightKey: selectedNight }
      : schedule[safeIndex];
  const displayNight = current?.nightKey ?? selectedNight;
  const activeLabelNight = activeTimelineTime && !isInNight(activeTimelineTime, displayNight)
    ? nightKeyOfTime(activeTimelineTime)
    : displayNight;
  const matrixTimes = useMemo(() => hidden ? [] : buildNightTimes(displayNight), [displayNight, hidden]);
  const matrixHours = useMemo(() => {
    if (hidden) return [];
    if (forecastHours.some(hour => hour.epochSeconds != null)) return forecastHours.filter(hour => isInNight(hour.time, displayNight));
    return matrixTimes.map(time => resolveWallHour(forecastHours, time) ?? { time });
  }, [displayNight, forecastHours, hidden, matrixTimes]);
  const activeForecastHour = hidden ? null : resolveWallHour(forecastHours, cloudState.activeForecastTime ?? "", cloudState.activeForecastEpoch);
  const selectedMatrixTime = matrixTimes.includes(cloudState.activeForecastTime ?? "")
    ? cloudState.activeForecastTime
    : null;
  const auxiliaryKey = JSON.stringify([selectedLocation?.latitude, selectedLocation?.longitude, selectedMatrixTime ?? cloudState.activeForecastTime]);
  const aqiValue = auxiliary?.key === auxiliaryKey ? auxiliary.aqi : null;
  const kpValue = auxiliary?.key === auxiliaryKey ? auxiliary.kp : null;
  // The expanded matrix is intentionally one night, while the compact rail is
  // a 72-hour forecast. Keep the summary/card bound to the actual active hour
  // even when the selected hour is outside the currently expanded night.
  const selectedHour = activeForecastHour ?? matrixHours.find((hour) => hour.time === selectedMatrixTime && (cloudState.activeForecastEpoch == null || hour.epochSeconds === cloudState.activeForecastEpoch));
  const forecastStale = pointForecast
    ? Boolean(pointForecast.metadata?.stale)
    : Boolean(cloudGrid?.stale);
  const selectedWeatherScore = selectedHour && !forecastStale && (!selectedLocation || pointForecast) ? scoreCoreWeather(selectedHour)?.weatherScore ?? null : null;
  const hourlyDataState = presentHourlyDataValidity({
    hasSource: forecastSource !== "暂无有效预报",
    stale: forecastStale,
    hasHour: Boolean(activeForecastHour),
    missingFields: activeForecastHour ? missingNightInputs(activeForecastHour) : [],
  });
  const sourceFetchedAt = pointForecast
    ? forecastSourceFetchedAt(pointForecast)
    : cloudGrid?.sourceFetchedAt ?? null;
  const activeSatelliteFrame = isSatelliteMode
    ? (observationTimeline[safeTimelineIndex] as SatelliteFrame | undefined) ?? null
    : null;
  const { evaluation: nightSummary, astronomyFacts, loading: nightLoading, error: nightError } = useNightEvidence(
    hidden ? null : pointForecast, selectedLocation, cloudState.model, displayNight,
  );
  const nightPending = nightLoading ? "计算中" : nightError ? "暂不可用" : "—";

  const trackSegments = useMemo(
    () => hidden ? [] : buildTrackSegments(timelineItems, isSatelliteMode),
    [hidden, isSatelliteMode, timelineItems],
  );
  const isTimeActive = useCallback((time: string, epochSeconds?: number) =>
    time === (isSatelliteMode ? cloudState.activeObservationTime : cloudState.activeForecastTime) && (isSatelliteMode || cloudState.activeForecastEpoch == null || epochSeconds === cloudState.activeForecastEpoch),
    [cloudState.activeForecastEpoch, cloudState.activeForecastTime, cloudState.activeObservationTime, isSatelliteMode],
  );

  const toggleExpanded = useCallback(() => {
    setExpansion(value => ({ ...value, expanded: !value.expanded }));
  }, []);

  useEffect(() => {
    if (hidden || !selectedLocation) {
      return;
    }
    const controller = new AbortController();
    const params = `lat=${selectedLocation.latitude}&lng=${selectedLocation.longitude}`;
    Promise.all([
      fetch(`/api/air-quality?${params}&days=2`, { signal: controller.signal }).then((response) => response.ok ? response.json() : null),
      fetch(`/api/space-weather/kp`, { signal: controller.signal }).then((response) => response.ok ? response.json() : null),
    ]).then(([air, space]) => {
      if (controller.signal.aborted) return;
      const airHour = air?.hourly?.find((item: { time?: string }) => item.time === (selectedMatrixTime ?? cloudState.activeForecastTime));
      const kpFrames = (space?.frames ?? []).filter((item: { kp?: number }) => typeof item.kp === "number");
      const nearest = kpFrames.sort((a: { time: string }, b: { time: string }) => Math.abs(Date.parse(a.time) - Date.now()) - Math.abs(Date.parse(b.time) - Date.now()))[0];
      setAuxiliary({ key: auxiliaryKey, aqi: typeof airHour?.usAqi === "number" ? airHour.usAqi : null, kp: typeof nearest?.kp === "number" ? nearest.kp : null });
    }).catch(() => {
      if (!controller.signal.aborted) setAuxiliary(null);
    });
    return () => controller.abort();
  }, [hidden, auxiliaryKey, cloudState.activeForecastTime, selectedLocation, selectedMatrixTime]);

  useEffect(() => {
    if (isNightLightsMode) return;
    if (isSatelliteMode) {
      const frame = observationTimeline[safeTimelineIndex];
      if (frame && frame.time !== cloudState.activeObservationTime) {
        setCloud({ activeObservationTime: frame.time, playing: false });
      }
      return;
    }
    if (!forecastTimeline.length) return;
    // A missing source hour is still a valid slider selection and must remain
    // explicitly missing. The rail only offers available hours in this same
    // window; the selected observation-night matrix remains independently valid.
    const inForwardWindow = forwardTimes.includes(cloudState.activeForecastTime ?? "");
    const inSelectedNight = isInNight(cloudState.activeForecastTime ?? "", selectedNight);
    if (!inForwardWindow && !inSelectedNight) {
      setCloud({ activeForecastTime: forecastTimeline[0].time }, "auto");
    }
  }, [cloudState.activeForecastTime, cloudState.activeObservationTime, forecastTimeline, forwardTimes, isNightLightsMode, isSatelliteMode, observationTimeline, safeTimelineIndex, selectedNight, setCloud]);

  useEffect(() => {
    if (isSatelliteMode || isNightLightsMode || !schedule.length) return;
    const nextTime = schedule[safeIndex]?.time ?? schedule[0].time;
    const activeIsNightTime = schedule.some((item) => item.time === cloudState.activeForecastTime);
    if (!cloudState.activeForecastTime || (activeIsNightTime && cloudState.timeIndex !== safeIndex)) {
      setCloud({ activeForecastTime: nextTime, timeIndex: safeIndex }, "auto");
    }
  }, [cloudState.activeForecastTime, cloudState.timeIndex, isNightLightsMode, isSatelliteMode, safeIndex, schedule, setCloud]);

  useEffect(() => {
    if (!cloudState.playing || !timelineItems.length || isNightLightsMode) return;
    const interval = setInterval(() => {
      const nextIndex = (safeTimelineIndex + 1) % timelineItems.length;
      if (isSatelliteMode) {
        setCloud({ activeObservationTime: timelineItems[nextIndex].time });
      } else {
        const item = timelineItems[nextIndex];
        setCloud({ activeForecastTime: item.time, activeForecastEpoch: "epochSeconds" in item ? item.epochSeconds : null });
      }
    }, Math.round(PLAY_BASE_INTERVAL_MS / playSpeed));
    return () => clearInterval(interval);
  }, [cloudState.playing, isNightLightsMode, isSatelliteMode, playSpeed, safeTimelineIndex, setCloud, timelineItems]);

  const setActiveTime = useCallback((time: string, epochSeconds?: number) => {
    if (isSatelliteMode) {
      setCloud({ activeObservationTime: time, playing: false });
      return;
    }
    const index = schedule.findIndex((item) => item.time === time);
    setCloud({ activeForecastTime: time, activeForecastEpoch: resolveWallHour(forecastHours, time, epochSeconds)?.epochSeconds ?? null, timeIndex: index >= 0 ? index : cloudState.timeIndex, playing: false });
  }, [cloudState.timeIndex, forecastHours, isSatelliteMode, schedule, setCloud]);

  const selectMatrixTime = useCallback((time: string, epochSeconds?: number) => {
    // A rail selection can display a later night before it is the store's
    // selected night. An explicit matrix choice carries that visible night.
    selectNight(displayNight);
    setActiveTime(time, epochSeconds);
  }, [displayNight, selectNight, setActiveTime]);

  const setTimelineIndex = useCallback((value: number) => {
    const item = timelineItems[Math.min(Math.max(value, 0), Math.max(0, timelineItems.length - 1))];
    if (item) setActiveTime(item.time, "epochSeconds" in item ? item.epochSeconds : undefined);
  }, [setActiveTime, timelineItems]);

  /** Keyboard scrub: ±1 step, ±1 night (±6 obs frames), Home/End. */
  const onTrackKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const nightJump = isSatelliteMode ? 6 : HOURS_PER_NIGHT;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setTimelineIndex(safeTimelineIndex + (event.key === "ArrowRight" ? 1 : -1));
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      setTimelineIndex(safeTimelineIndex + (event.key === "PageDown" ? nightJump : -nightJump));
    } else if (event.key === "Home") {
      event.preventDefault();
      setTimelineIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setTimelineIndex(timelineItems.length - 1);
    }
  }, [isSatelliteMode, safeTimelineIndex, setTimelineIndex, timelineItems.length]);

  const changeRange = (range: 1 | 5 | 7) => {
    const nextNights = nightRangeKeys(selectedNight, range);
    const nextSchedule = buildSchedule(nextNights);
    setCloud({ overlayMode: "forecast-cloud", range, activeForecastTime: nextSchedule[0]?.time ?? null, timeIndex: 0, playing: false });
  };

  const changeNight = (nightKey: string) => {
    selectNight(nightKey);
    const index = schedule.findIndex((item) => item.nightKey === nightKey);
    const time = schedule[index]?.time ?? buildNightTimes(nightKey)[0];
    setCloud({ activeForecastTime: time, timeIndex: Math.max(0, index), playing: false });
  };

  if (!cloudState.enabled || isSitesWorkspace) return null;

  // Keep the controller effects above mounted: map time/playback must still
  // work while mobile presents its separate, initially collapsed data sheet.
  // The hidden marker retains the existing map :has() layout contract.
  if (hidden) return <div className="cloud-timeline" hidden style={{ display: "none" }} data-time-domain={isSatelliteMode ? "observation" : isNightLightsMode ? "reference" : "forecast"} data-active-time={activeTimelineTime ?? ""} />;

  return (
    <TimelineExpansion.Provider value={timelineExpanded}><CloudTimelineSurface className={`cloud-timeline${timelineExpanded ? " is-expanded" : " is-collapsed"}`} aria-label={isSatelliteMode ? "卫星云图时间工作台" : isNightLightsMode ? "光污染参考图层" : "逐小时预报时间工作台"} data-time-domain={isSatelliteMode ? "observation" : isNightLightsMode ? "reference" : "forecast"} data-active-time={activeTimelineTime ?? ""}>
      <div className="cloud-timeline-bar">
        <div className="cloud-timeline-title">
          <span className="section-kicker">{isSatelliteMode ? "卫星观测" : isNightLightsMode ? "光污染基准" : "逐小时预报"}</span>
          <strong>{isSatelliteMode ? "24 小时观测" : isNightLightsMode ? "VIIRS 2023 静态图层" : "当前至未来 72 小时"}</strong>
        </div>
        {!isNightLightsMode && <button type="button" className={`cloud-timeline-play${cloudState.playing ? " playing" : ""}`} onClick={() => setCloud({ playing: !cloudState.playing })} aria-label={cloudState.playing ? "暂停" : "播放"} disabled={!timelineItems.length}>
          {cloudState.playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        </button>}
        {!isNightLightsMode && <div className="cloud-timeline-speed" role="group" aria-label="播放速度">
          {PLAY_SPEEDS.map((speed) => (
            <button key={speed} type="button" aria-pressed={playSpeed === speed} className={playSpeed === speed ? "active" : ""} onClick={() => setPlaySpeed(speed)}>
              {speed === 0.5 ? "½×" : `${speed}×`}
            </button>
          ))}
        </div>}
        {!isNightLightsMode && (
          <div
            className="cloud-track"
            role="group"
            tabIndex={0}
            aria-label={isSatelliteMode ? "卫星观测时次轨道：点击刻度直达，方向键微调，PageUp/PageDown 跳 6 小时" : "按夜分组的预报轨道：点击刻度直达，方向键微调，PageUp/PageDown 跳一夜"}
            onKeyDown={onTrackKeyDown}
          >
            {trackSegments.map((segment) => (
              <div key={segment.key} className={`cloud-track-seg ${segment.kind}${!isSatelliteMode && current.nightKey === segment.key ? " active" : ""}`}>
                <button
                  type="button"
                  className="cloud-track-seg-label"
                  onClick={() => {
                    const first = segment.ticks[0];
                    if (first) setActiveTime(first.time, first.epochSeconds);
                  }}
                  disabled={!segment.ticks.length}
                  aria-label={`跳到${segment.label}第一个时次`}
                >
                  {segment.label}
                </button>
                <div className="cloud-track-ticks">
                  {segment.ticks.map((tick) => {
                    const active = isTimeActive(tick.time, tick.epochSeconds);
                    const showLabel = segment.kind === "day" || isSatelliteMode || Number(tick.label) % 2 === 0 || Number(tick.label) === 5;
                    return (
                      <button
                        key={tick.epochSeconds ?? tick.time}
                        type="button"
                        className={`cloud-tick${active ? " active" : ""}`}
                        aria-pressed={active}
                        aria-label={`${segment.label} ${tick.label} 时${tick.offsetLabel ?? ""}`}
                        title={formatTimelineTime(tick.time)}
                        onClick={() => setActiveTime(tick.time, tick.epochSeconds)}
                      >
                        <span className="cloud-tick-mark" aria-hidden="true" />
                        {showLabel && <span className="cloud-tick-label" aria-hidden="true">{tick.label}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {!trackSegments.length && <span className="cloud-track-empty">暂无时次</span>}
          </div>
        )}
          {!isSatelliteMode && !isNightLightsMode && <div className="cloud-timeline-range" role="group" aria-label="预报夜数">
           {RANGE_OPTIONS.map((option) => <button key={option.value} type="button" className={cloudState.range === option.value ? "active" : ""} aria-pressed={cloudState.range === option.value} onClick={() => changeRange(option.value)}>{option.label}</button>)}
          </div>}
          <span className="cloud-timeline-current" title={activeTimelineTime ?? undefined}>{isNightLightsMode ? "静态参考，无时间轴" : activeTimelineTime ? (isSatelliteMode ? formatTimelineTime(activeTimelineTime) : `${formatNightLabel(activeLabelNight, true)} ${formatHourWithDate(activeTimelineTime, activeLabelNight)}`) : "暂无时次"}</span>
        {canExpandDetails ? <button
          type="button"
          className="cloud-timeline-toggle"
          aria-expanded={timelineExpanded}
          aria-controls="hourly-forecast-panel"
          aria-label={timelineExpanded ? "收起逐小时预报" : "展开逐小时预报"}
          onClick={toggleExpanded}
        >
          {timelineExpanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
          <span>{timelineExpanded ? "收起逐小时预报" : "展开逐小时预报"}</span>
        </button> : null}
      </div>

      <div className="cloud-timeline-data-card" aria-live="polite">
        {isNightLightsMode ? <>
          <b>光污染基准</b><span>VIIRS 2023</span><span>静态参考图层</span><small>来源：darkmap.cn · 不代表实时光污染、Bortle 或 SQM 实测</small>
        </> : activeSatelliteFrame ? <>
          <b>卫星观测</b><span>{activeSatelliteFrame.satellite}</span><span>{activeSatelliteFrame.label}</span><span>{formatTimelineTime(activeSatelliteFrame.time)}</span><small>来源：{activeSatelliteFrame.source} · {activeSatelliteFrame.coverage}</small>
        </> : <>
          <b>数值预报 · {cloudState.model.toUpperCase()}</b>
          <span>云量 {activeForecastHour?.cloudCover == null ? "—" : `${Math.round(activeForecastHour.cloudCover)}%`}</span>
          <span>降水 {activeForecastHour?.precipitation == null ? "—" : `${activeForecastHour.precipitation.toFixed(1)} mm`}</span>
          <span>风 {activeForecastHour?.windSpeed == null ? "—" : `${activeForecastHour.windSpeed.toFixed(1)} m/s`} {activeForecastHour?.windDirection == null ? "" : `${Math.round(activeForecastHour.windDirection)}°`}</span>
          <small>来源：{forecastSource} · Open-Meteo · {cloudState.model.toUpperCase()} · 时间：{activeForecastTimeLabel(activeForecastHour?.time)} · 原始抓取：{sourceFetchedAt ?? "未提供"} · <span data-testid="hourly-data-validity" data-state={hourlyDataState.code}>数据质量：{hourlyDataState.label} · {hourlyDataState.detail}</span></small>
        </>}
      </div>

      {timelineExpanded && (
        <div className="cloud-timeline-body" id="hourly-forecast-panel">
          {!isSatelliteMode && !isNightLightsMode && <div className="cloud-night-tabs" role="tablist" aria-label="观测夜选择">
            {nightKeys.map((nightKey) => <button key={nightKey} type="button" role="tab" aria-selected={displayNight === nightKey} className={displayNight === nightKey ? "active" : ""} onClick={() => changeNight(nightKey)}>{formatNightLabel(nightKey, true)}</button>)}
          </div>}

          {!isSatelliteMode && !isNightLightsMode && <div className="cloud-summary-card" aria-label="当前小时摘要">
            <span><b>时次天气分</b>{selectedWeatherScore == null || forecastStale ? "—" : `${selectedWeatherScore}`}</span>
            <span><b>整晚窗口分</b>{nightSummary?.score == null ? nightPending : `${nightSummary.score}`}</span>
            <span><b>总云量</b>{selectedHour?.cloudCover == null ? "—" : `${Math.round(selectedHour.cloudCover)}%`}</span>
            <span><b>能见度</b>{selectedHour?.visibility == null ? "—" : `${(selectedHour.visibility / 1000).toFixed(1)} km`}</span>
            <span><b>风</b>{selectedHour?.windSpeed == null ? "—" : `${selectedHour.windSpeed.toFixed(1)} m/s`}</span>
            <span><b>AQI</b>{!selectedLocation || aqiValue == null ? "—" : aqiValue}</span>
            <span><b>Kp</b>{!selectedLocation || kpValue == null ? "—" : kpValue.toFixed(1)}</span>
            <span><b>月相</b>{astronomyFacts?.moonPhase ?? nightPending}</span>
            <span><b>暗夜窗口</b>{nightSummary?.windowLabel ?? nightPending}</span>
          </div>}

           {isSatelliteMode ? <div className="cloud-observation-note">当前为卫星观测时间轴。<a href={state.selectedLocation?.id?.startsWith("finder-") ? "/satellite?site=" + encodeURIComponent(state.selectedLocation.id) : "/satellite"} style={{ color: "inherit", textDecoration: "underline" }}>查看未来 3 小时云层趋势</a></div> : isNightLightsMode ? <div className="cloud-observation-note">当前为 VIIRS 2023 光污染静态参考图层；它没有逐小时时间域，不参与天气评分。</div> : <HourlyForecastMatrix nightKey={displayNight} hours={matrixHours} selectedTime={selectedMatrixTime} selectedEpoch={cloudState.activeForecastEpoch} onSelectTime={selectMatrixTime} loading={state.cloudGridLoading} />}
          {state.cloudGridLoading && <div className="cloud-timeline-loading" role="status">正在采样云图数据…</div>}
        </div>
      )}
    </CloudTimelineSurface></TimelineExpansion.Provider>
  );
}

export { buildSchedule, buildGridTimelineHours, buildTrackSegments, nightKeyOfTime, HOURS_PER_NIGHT, NIGHT_START, NIGHT_END, isInNight, getValuesAtTime };
