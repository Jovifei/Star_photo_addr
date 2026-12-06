import { fireGlowSourceTimeAgeMs } from "./fireglowQuality";
import { snapshotSourceTime, type SnapshotProvenance } from "./snapshotProvenance";
import { isValidProviderValue } from "./providerWeatherIntegrity";
// Fire-glow (火烧云 / 朝晚霞) scoring for the curated site library.
//
// Model v3 uses actual solar direction and uninflated index ranges. Cloud-canvas
// weights (high×0.75 / mid×0.45 / low×0.10) and the
// phase-aware optimal moments (-6~-4° high-cloud eruption, -2~+2° mid-cloud,
// +2~+5° low cloud) are adopted from the open-source
// LibraHo/weather-sunset-predictor, which documents them against the
// sunsetbot.top tutorial. The legacy p20…p100 tier identifiers are retained
// for snapshot compatibility, but user-facing values are condition-index
// ranges (0–100), not calibrated event probabilities. CAMS aerosol depth is a
// planned refinement; visibility stands in as the haze proxy for now.

import * as Astronomy from "astronomy-engine";
import { OBSERVING_SITES } from "@/lib/observingSitePresentation";
import type { ForecastModel } from "@/lib/types";
import type { FinderWeatherRecord } from "@/lib/stargazingFinderTypes";
import type { FireGlowSourceQuality } from "@/lib/fireglowQuality";
import type { FireGlowWindowStatus } from "./fireglowWindowStatus";

export type FireGlowBand = "strong" | "medium" | "light" | "faint" | "none" | "unknown";
export const FIRE_GLOW_SCORE_VERSION = "fireglow-v3-solar-index";
export const FIRE_GLOW_INDEX_BANDS = [
  { minimum: 0, maximum: 20, level: "p20" },
  { minimum: 20, maximum: 40, level: "p40" },
  { minimum: 40, maximum: 60, level: "p60" },
  { minimum: 60, maximum: 80, level: "p80" },
  { minimum: 80, maximum: 88, level: "p88" },
  { minimum: 88, maximum: 95, level: "p95" },
  { minimum: 95, maximum: 100, level: "p100" },
] as const;

/**
 * 条件指数分级，供地图色阶与列表徽章共用。
 * `p20`…`p100` 是为兼容既有快照保留的内部等级名，不代表事件概率。
 */
export type FireGlowProbabilityLevel =
  | "p20"
  | "p40"
  | "p60"
  | "p80"
  | "p88"
  | "p95"
  | "p100";

export function isHighFireGlowLevel(
  level: FireGlowProbabilityLevel | null | undefined,
): boolean {
  return level === "p80" || level === "p88" || level === "p95" || level === "p100";
}

export interface FireGlowWindowScore {
  /** Optional for retained snapshots written before explicit outcome semantics. */
  status?: FireGlowWindowStatus;
  /** Weather evidence time, not a recommended/best photography time. */
  referenceTime?: string | null;
  precipitationMm?: number | null;
  score: number | null;
  /** Arithmetic mean of valid hourly conditions in the same window, when recorded. */
  meanScore?: number;
  band: FireGlowBand;
  bandLabel: string;
  /** 条件指数分段文案，如 “60–80”；字段名为兼容旧快照保留。 */
  probabilityLabel: string | null;
  probabilityLevel: FireGlowProbabilityLevel | null;
  /** 鲜艳度 0–1（sunsetbot 口径），如 0.42。 */
  vividness: number | null;
  /** 分相最佳时刻：高云爆发 / 中云爆发 / 低云时刻 / 过渡；无云可烧时诚实标注。 */
  momentLabel: string | null;
  peakTime: string | null;
  deckCloud: number | null;
  lowCloud: number | null;
  midCloud: number | null;
  highCloud: number | null;
  visibilityKm: number | null;
  sunAltitude: number | null;
  /** 金色时刻（太阳 -4°）/ 蓝色时刻（-6°）/ 天文晨昏（-18°），HH:mm。 */
  goldenTime: string | null;
  blueTime: string | null;
  astroTime: string | null;
  reason: string;
}

export interface FireGlowSiteScore {
  evening: FireGlowWindowScore;
  morning: FireGlowWindowScore;
}

export interface FireGlowSnapshot {
  scoreModelVersion?: string;
  providerValidationVersion?: string;
  date: string;
  model: ForecastModel;
  generatedAt: string;
  provenance?: SnapshotProvenance;
  /** The original weather-record status and the scope of the stale flag. */
  sourceQuality?: FireGlowSourceQuality;
  transport?: { servedAt: string };
  source: string;
  stale: boolean;
  /** Set when a forced refresh failed and an older snapshot was served. */
  refreshError?: string;
  sites: Record<string, FireGlowSiteScore>;
}

const EMPTY_WINDOW: FireGlowWindowScore = {
  status: "insufficient",
  referenceTime: null,
  precipitationMm: null,
  score: null,
  band: "unknown",
  bandLabel: "数据不足",
  probabilityLabel: null,
  probabilityLevel: null,
  vividness: null,
  momentLabel: null,
  peakTime: null,
  deckCloud: null,
  lowCloud: null,
  midCloud: null,
  highCloud: null,
  visibilityKm: null,
  sunAltitude: null,
  goldenTime: null,
  blueTime: null,
  astroTime: null,
  reason: "该日无可用预报数据。",
};

const NONE_WINDOW: FireGlowWindowScore = {
  status: "no-solar-window",
  referenceTime: null,
  precipitationMm: null,
  score: null,
  band: "none",
  bandLabel: "无晨昏窗口",
  probabilityLabel: null,
  probabilityLevel: null,
  vividness: null,
  momentLabel: null,
  peakTime: null,
  deckCloud: null,
  lowCloud: null,
  midCloud: null,
  highCloud: null,
  visibilityKm: null,
  sunAltitude: null,
  goldenTime: null,
  blueTime: null,
  astroTime: null,
  reason: "晨昏窗口内没有满足计算条件的时次。",
};

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function finiteNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function sunAltitudeDegrees(date: Date, latitude: number, longitude: number): number {
  const observer = new Astronomy.Observer(latitude, longitude, 0);
  const equator = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, true);
  return Astronomy.Horizon(date, observer, equator.ra, equator.dec, "normal").altitude;
}

interface SunAltitudePoint {
  time: string;
  hour: number;
  altitude: number;
  phase: "morning" | "evening" | null;
}

/** 全日太阳高度序列（北京时间小时），供晨昏穿越插值复用。 */
function daySunAltitudeSeries(
  times: string[],
  site: { latitude: number; longitude: number },
  dateKey: string,
): SunAltitudePoint[] {
  const observer = new Astronomy.Observer(site.latitude, site.longitude, 0);
  const series: SunAltitudePoint[] = [];
  for (const time of times) {
    if (!time || time.slice(0, 10) !== dateKey) continue;
    const hour = Number(time.slice(11, 13)) + Number(time.slice(14, 16)) / 60;
    if (!Number.isFinite(hour)) continue;
    const date = parseShanghaiTime(time);
    if (!date) continue;
    const equator = Astronomy.Equator(Astronomy.Body.Sun, date, observer, true, true);
    const altitude = Astronomy.Horizon(date, observer, equator.ra, equator.dec, "normal").altitude;
    const change = sunAltitudeDegrees(new Date(date.getTime() + 60_000), site.latitude, site.longitude) -
      sunAltitudeDegrees(new Date(date.getTime() - 60_000), site.latitude, site.longitude);
    series.push({ time, hour, altitude, phase: change > 0 ? "morning" : change < 0 ? "evening" : null });
  }
  return series.sort((left, right) => left.hour - right.hour);
}

function hourFloatToLabel(hourFloat: number): string {
  const minutes = Math.round(hourFloat * 60);
  const hh = String(Math.floor(minutes / 60)).padStart(2, "0");
  const mm = String(minutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * 金色/蓝色/天文晨昏时刻（太阳穿越 -4°/-6°/-18°，HH:mm）。
 * 从小时级高度序列线性插值——比逐次 SearchAltitude 快几个量级，
 * 精度约 ±5 分钟，作为展示型参考时刻足够。
 */
function twilightCrossing(
  series: SunAltitudePoint[],
  target: number,
  direction: "rising" | "setting",
): string | null {
  for (let index = 0; index < series.length - 1; index += 1) {
    const left = series[index];
    const right = series[index + 1];
    if (direction === "setting") {
      if (left.altitude >= target && right.altitude < target) {
        const fraction = (left.altitude - target) / Math.max(1e-6, left.altitude - right.altitude);
        return hourFloatToLabel(left.hour + fraction * (right.hour - left.hour));
      }
    } else if (left.altitude <= target && right.altitude > target) {
      const fraction = (target - left.altitude) / Math.max(1e-6, right.altitude - left.altitude);
      return hourFloatToLabel(left.hour + fraction * (right.hour - left.hour));
    }
  }
  return null;
}

/** Finder times are wall-clock Asia/Shanghai; anchor them explicitly. */
function parseShanghaiTime(time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(time)) return null;
  const wall = time.length === 16 ? `${time}:00` : time;
  const date = new Date(`${wall}+08:00`);
  return Number.isFinite(date.getTime()) &&
    new Date(date.getTime() + 8 * 3_600_000).toISOString().slice(0, 19) === wall ? date : null;
}

interface GlowHour {
  time: string;
  hour: number;
  cloudLow: number;
  cloudMid: number;
  cloudHigh: number;
  precip: number;
  gust: number | null;
  visibility: number | null;
  sunAltitude: number;
}

interface GlowHourCollection {
  hours: GlowHour[];
  incomplete: boolean;
}

function collectGlowHours(
  record: FinderWeatherRecord | undefined,
  phase: "evening" | "morning",
  dateKey: string,
  sunSeries: SunAltitudePoint[],
): GlowHourCollection {
  const hourly = record?.hourly;
  if (!hourly?.time?.length) return { hours: [], incomplete: false };
  const solarByTime = new Map(sunSeries.map((point) => [point.time, point]));
  const hours: GlowHour[] = [];
  let incomplete = false;
  for (let index = 0; index < hourly.time.length; index += 1) {
    const time = hourly.time[index];
    if (!time) continue;
    if (time.slice(0, 10) !== dateKey) continue;
    const localHour = Number(time.slice(11, 13));
    const solar = solarByTime.get(time);
    if (!solar || solar.phase !== phase) continue;
    const sunAltitude = solar.altitude;
    if (sunAltitude < -6 || sunAltitude > 4) continue;

    const cloudLow = hourly.cloud_cover_low?.[index];
    const cloudMid = hourly.cloud_cover_mid?.[index];
    const cloudHigh = hourly.cloud_cover_high?.[index];
    const precip = hourly.precipitation?.[index];
    if (
      !isValidProviderValue("cloud_cover_low", cloudLow) ||
      !isValidProviderValue("cloud_cover_mid", cloudMid) ||
      !isValidProviderValue("cloud_cover_high", cloudHigh) ||
      !isValidProviderValue("precipitation", precip)
    ) {
      incomplete = true;
      continue;
    }

    const gust = hourly.wind_gusts_10m?.[index];
    const visibility = hourly.visibility?.[index];
    if ((gust != null && !isValidProviderValue("wind_gusts_10m", gust)) ||
        (visibility != null && !isValidProviderValue("visibility", visibility))) {
      incomplete = true;
      continue;
    }
    hours.push({
      time,
      hour: localHour,
      cloudLow,
      cloudMid,
      cloudHigh,
      precip,
      gust: finiteNumber(gust) ? gust : null,
      visibility: finiteNumber(visibility) ? visibility : null,
      sunAltitude,
    });
  }
  return { hours, incomplete };
}

// 云种权重：高云（卷云/高积云）是火烧云最佳载体，低云主要遮挡光路。
// 口径来自 LibraHo/weather-sunset-predictor（对齐 sunsetbot.top 教程）。
const CLOUD_WEIGHTS = { high: 0.75, mid: 0.45, low: 0.1 };
const WEIGHT_SUM = CLOUD_WEIGHTS.high + CLOUD_WEIGHTS.mid + CLOUD_WEIGHTS.low;

/** 加权“画布”云量 0–100：高云主导比单纯中高云加和更贴近燃烧条件。 */
function weightedCanvas(hour: GlowHour): number {
  return clamp(
    (hour.cloudHigh * CLOUD_WEIGHTS.high + hour.cloudMid * CLOUD_WEIGHTS.mid + hour.cloudLow * CLOUD_WEIGHTS.low) /
      WEIGHT_SUM *
      1.3,
    0,
    100,
  );
}

/** 分相最佳时刻（开源口径）：-6~-4° 烧高云，-2~+2° 烧中云，+2~+5° 烧低云。 */
function momentLabelFor(hour: GlowHour): string {
  // 无画布可烧时不得声称任何云层“爆发”：加权画布低于 scoreHour 的无画布
  // 阈值（15）时，该时次只是太阳高度意义上的参考点（三层云量均为 0 时
  // 曾错误显示“中云爆发”）。分相命名的云层在该时次不存在时同理回退。
  if (weightedCanvas(hour) < 15) return "无云可烧";
  if (hour.sunAltitude >= -6 && hour.sunAltitude < -4) return hour.cloudHigh > 0 ? "高云爆发" : "过渡时段";
  if (hour.sunAltitude >= -2 && hour.sunAltitude <= 2) return hour.cloudMid > 0 ? "中云爆发" : "过渡时段";
  if (hour.sunAltitude > 2 && hour.sunAltitude <= 5) return hour.cloudLow > 0 ? "低云时刻" : "过渡时段";
  return "过渡时段";
}

function scoreHour(hour: GlowHour): number {
  const canvas = weightedCanvas(hour);
  // 画布峰值约 55%：太少无云可烧，太厚遮光。
  const canvasScore = clamp(100 - Math.abs(canvas - 55) * 1.3, 0, 100);
  // 厚低云层遮挡被照亮的云。
  const lowPenalty = clamp(1 - Math.max(0, hour.cloudLow - 35) / 55, 0.15, 1);
  // 最佳太阳区间 [-5, 0]，区间外按距离衰减。
  const distance = Math.max(0, hour.sunAltitude > 0 ? hour.sunAltitude : -5 - hour.sunAltitude);
  const sunScore = clamp(100 - distance * 14, 0, 100);
  const hazeFactor = hour.visibility == null
    ? 1
    : hour.visibility < 5000
      ? 0.75
      : hour.visibility <= 35000
        ? 1
        : 0.92;
  const gustPenalty = hour.gust != null && hour.gust > 13 ? 0.85 : 1;
  // 全晴无云可烧（借鉴 clear_but_no_cloud_canvas 扣分）。
  const noCanvasCap = canvas < 15 ? 0.55 : 1;
  return (canvasScore * 0.62 + sunScore * 0.38) * lowPenalty * hazeFactor * gustPenalty * noCanvasCap;
}

function bandFor(score: number): FireGlowBand {
  if (score >= 72) return "strong";
  if (score >= 52) return "medium";
  if (score >= 34) return "light";
  return "faint";
}

/** 条件指数分段；内部 level 名沿用旧 pXX 兼容既有快照。 */
export function probabilityRangeFor(score: number | null): { label: string; level: FireGlowProbabilityLevel } | null {
  if (score == null || !Number.isFinite(score) || score < 0 || score > 100) return null;
  const band = FIRE_GLOW_INDEX_BANDS.findLast(({ minimum }) => score >= minimum)!;
  return { label: `${band.minimum}–${band.maximum}`, level: band.level };
}

const BAND_LABELS: Record<FireGlowBand, string> = {
  strong: "大烧",
  medium: "中烧",
  light: "小烧",
  faint: "难烧",
  none: "窗口缺失",
  unknown: "数据不足",
};

export function fireGlowBandLabel(band: FireGlowBand): string {
  return BAND_LABELS[band];
}

function scoreWindow(
  collection: GlowHourCollection,
  sunSeries: SunAltitudePoint[],
  phase: "evening" | "morning",
): FireGlowWindowScore {
  const { hours, incomplete } = collection;
  if (!hours.length) {
    if (incomplete) {
      return {
        ...EMPTY_WINDOW,
        reason: "晨昏窗口关键云量或降水数据不完整，无法计算火烧云条件指数。",
      };
    }
    return { ...NONE_WINDOW, reason: "晨昏窗口内没有满足太阳高度筛选的可用时次。" };
  }
  const candidates = hours.filter((hour) => hour.precip <= 0.3);
  if (!candidates.length) {
    if (incomplete) return {
      ...EMPTY_WINDOW,
      reason: "晨昏窗口关键云量或降水数据不完整，无法计算火烧云条件指数。",
    };
    // Keep one real, same-hour weather sample nearest the horizon. This is
    // evidence only: never label it as peakTime or fabricate a zero score.
    const reference = hours.reduce((nearest, hour) =>
      Math.abs(hour.sunAltitude) < Math.abs(nearest.sunAltitude) ? hour : nearest,
    );
    const direction = phase === "evening" ? "setting" : "rising";
    return {
      ...NONE_WINDOW,
      status: "rain-excluded",
      bandLabel: "降水条件排除",
      referenceTime: reference.time,
      precipitationMm: reference.precip,
      deckCloud: Math.round(clamp(reference.cloudMid + reference.cloudHigh, 0, 100)),
      lowCloud: Math.round(reference.cloudLow),
      midCloud: Math.round(reference.cloudMid),
      highCloud: Math.round(reference.cloudHigh),
      visibilityKm: reference.visibility == null ? null : Math.round(reference.visibility / 100) / 10,
      sunAltitude: Math.round(reference.sunAltitude * 10) / 10,
      goldenTime: twilightCrossing(sunSeries, -4, direction),
      blueTime: twilightCrossing(sunSeries, -6, direction),
      astroTime: twilightCrossing(sunSeries, -18, direction),
      reason: "窗口内降水明显，符合太阳高度条件的有效时次降水均大于 0.3 mm，按现有规则不计算火烧云条件指数。",
    };
  }
  let best = candidates[0];
  let bestScore = -1;
  let scoreSum = 0;
  for (const hour of candidates) {
    const value = scoreHour(hour);
    scoreSum += clamp(value, 0, 100);
    if (value > bestScore) {
      bestScore = value;
      best = hour;
    }
  }
  const score = Math.round(clamp(bestScore, 0, 100));
  const deck = Math.round(clamp(best.cloudMid + best.cloudHigh, 0, 100));
  const low = Math.round(clamp(best.cloudLow, 0, 100));
  const band = bandFor(score);
  const indexBand = probabilityRangeFor(score);
  const canvas = weightedCanvas(best);
  const momentLabel = momentLabelFor(best);
  const direction = phase === "evening" ? "setting" : "rising";
  // A canvas below momentLabelFor's no-canvas threshold (15) has no peak
  // moment to advertise: peakTime feeds the UI's 最佳爆发 / 最佳时刻 labels,
  // and the reason must use the same gated value instead of naming a best
  // moment of its own, or the two contradict the 无云可烧 verdict.
  const peakTime = canvas < 15 ? null : best.time.slice(11, 16);
  return {
    status: "scored",
    referenceTime: best.time,
    precipitationMm: best.precip,
    score,
    meanScore: Math.round(scoreSum / candidates.length),
    band,
    bandLabel: BAND_LABELS[band],
    probabilityLabel: indexBand?.label ?? null,
    probabilityLevel: indexBand?.level ?? null,
    vividness: Math.min(0.99, Math.round((score / 100) * (canvas / 70) * 100) / 100),
    momentLabel,
    peakTime,
    deckCloud: deck,
    lowCloud: low,
    midCloud: Math.round(clamp(best.cloudMid, 0, 100)),
    highCloud: Math.round(clamp(best.cloudHigh, 0, 100)),
    visibilityKm: best.visibility == null ? null : Math.round(best.visibility / 100) / 10,
    sunAltitude: Math.round(best.sunAltitude * 10) / 10,
    goldenTime: twilightCrossing(sunSeries, -4, direction),
    blueTime: twilightCrossing(sunSeries, -6, direction),
    astroTime: twilightCrossing(sunSeries, -18, direction),
    reason: peakTime == null
      ? `${momentLabel}：高云 ${Math.round(best.cloudHigh)}%、中云 ${Math.round(best.cloudMid)}%、低云 ${low}%，无峰值时刻。`
      : `${momentLabel}：高云 ${Math.round(best.cloudHigh)}%、中云 ${Math.round(best.cloudMid)}%、低云 ${low}%，最佳时刻 ${peakTime}。`,
  };
}

export function scoreFireGlowSite(
  site: { id: string; latitude: number; longitude: number },
  record: FinderWeatherRecord | undefined,
  dateKey?: string,
): FireGlowSiteScore {
  if (!record?.hourly?.time?.length || !dateKey || !parseShanghaiTime(`${dateKey}T00:00`) ||
      !Number.isFinite(site.latitude) || Math.abs(site.latitude) > 90 ||
      !Number.isFinite(site.longitude) || Math.abs(site.longitude) > 180) {
    return { evening: { ...EMPTY_WINDOW }, morning: { ...EMPTY_WINDOW } };
  }
  const sunSeries = daySunAltitudeSeries(record.hourly.time, site, dateKey);
  if (!sunSeries.length) return { evening: { ...EMPTY_WINDOW }, morning: { ...EMPTY_WINDOW } };
  return {
    evening: scoreWindow(collectGlowHours(record, "evening", dateKey, sunSeries), sunSeries, "evening"),
    morning: scoreWindow(collectGlowHours(record, "morning", dateKey, sunSeries), sunSeries, "morning"),
  };
}

export function buildFireGlowSnapshot(
  date: string,
  model: ForecastModel,
  weatherByDate: Record<string, Record<string, FinderWeatherRecord>>,
): FireGlowSnapshot {
  const sites: Record<string, FireGlowSiteScore> = {};
  const dayRecords = weatherByDate[date] ?? {};
  for (const site of OBSERVING_SITES) {
    sites[site.id] = scoreFireGlowSite(site, dayRecords[site.id], date);
  }
  const records = Object.values(dayRecords);
  const stale = !records.length || records.some((record) => record.status === "stale" || record.status === "error" || !Number.isFinite(fireGlowSourceTimeAgeMs(record.provenance?.sourceFetchedAt ?? record.fetchedAt)));
  return {
    date,
    model,
    scoreModelVersion: FIRE_GLOW_SCORE_VERSION,
    generatedAt: new Date().toISOString(),
    provenance: { version: 1, sourcesBySite: Object.fromEntries(Object.entries(dayRecords).map(([id, record]) => [id, record.model ? [snapshotSourceTime("surface", record.model, record.provenance?.sourceFetchedAt ?? record.fetchedAt, record.provenance?.providerRunAt)] : []])) },
    sourceQuality: {
      version: 1,
      bySite: Object.fromEntries(Object.entries(dayRecords).map(([id, record]) => [id, { status: record.status, model: record.model ?? null }])),
      staleScope: stale ? (records.length ? "site" : "snapshot") : "none",
    },
    source: "Open-Meteo Forecast API（云层/降水/能见度）+ astronomy-engine 太阳高度角",
    stale,
    sites,
  };
}
