"use client";
import dynamic from "next/dynamic";
import { cloudFailureNotice, weatherLimitLabel } from "@/lib/topicRequestPolicy";
import { cloudSeaSchedule, waitCloudSeaDay } from "@/lib/cloudSeaSchedule";
import BasemapPreview from "@/components/BasemapPreview";
import { useTopicContext, usePublishTopicContext } from "@/hooks/useTopicContext";
import SnapshotSourceDisclosure from "@/components/SnapshotSourceDisclosure";
import type { ReactNode } from "react";
import MobileDataSheet from "@/components/MobileDataSheet";
import TopicMapSearch from "@/components/TopicMapSearch";
import { useMobilePanelViewport } from "@/hooks/useMobilePanelViewport";
import { useDataExpiry } from "@/hooks/useDataExpiry";
import { nearbyDirectorySites, type Coordinate } from "@/lib/nearbyDirectorySites";
import { CLOUD_SEA_SNAPSHOT_FRESH_MS, CLOUD_SEA_SNAPSHOT_RETENTION_MS, snapshotSourceAgeMs, singleBatchDates } from "@/lib/snapshotProvenance";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Sunrise,
  Sunset,
  Mountain as Mountains,
  RefreshCw,
} from "lucide-react";
import { createMapViewFocus } from "@/lib/mapViewFocus";
import ProductHeader from "@/components/ProductHeader";
import NavTabs from "@/components/NavTabs";
import { GalleryButton } from "@/components/ForecastGallery";
import { CLOUD_SEA_SITES, type CloudSeaSite } from "@/lib/cloudseaSites";
import {
  CLOUD_SEA_EMPTY_WINDOW,
  hasCompleteCloudSeaCoverage,
  hasValidCloudSeaCoverageCounts,
  positionBadgeTone,
  qualifyCloudSeaSnapshot,
  withholdExpiredCloudSeaScores,
  type CloudSeaConditionLevel,
  type CloudSeaSnapshot,
  type CloudSeaWindowScore,
} from "@/lib/cloudsea";
import { markerLevelFor } from "@/lib/markerStatus";
import { filterByScoreThreshold } from "@/lib/scoreThreshold";
import ScoreThresholdControl from "@/components/ScoreThresholdControl";
import { requestManualWeather, requireManualDates, useManualOwner, watchManualDay } from "@/lib/manualPublicWeather";
import { formatCompactCalendarDate, localDateKey } from "@/lib/nighttime";
import ResponsiveTopicDetail from "@/components/ResponsiveTopicDetail";
import CloudSeaWindowEvidence from "./CloudSeaWindowEvidence";
import { selectCloudSeaWindow } from "@/lib/cloudseaWindowSelection";
import CloudSeaOutlook, { CLOUD_SEA_OUTLOOK_DAYS, cloudGalleryDay, describeCloudSeaCoverageFallback, isManualCloudHistory, type OutlookOffset } from "./CloudSeaOutlook";
import "./cloudsea.css";

const CloudSeaSiteDetail = dynamic(() => import("./CloudSeaSiteDetail"), {
  loading: () => <p role="status">正在加载点位详情…</p>,
});

const CloudSeaMap = dynamic(() => import("./CloudSeaMap"), { ssr: false });

type Phase = "morning" | "evening";
type RangeMode = 0 | 1 | 2 | 3;

const LEVEL_COLORS: Record<CloudSeaConditionLevel, string> = {
  p20: "#5f7078",
  p40: "#48b5b5",
  p60: "#3498db",
  p80: "#1f78d1",
  p90: "#1956b3",
  p100: "#4b2ca5",
};
// 分值是正文级文字，不能直接复用地图填色（深蓝/深紫在暗底上不足 AA）。
// 同色相提亮，保证 18px 分值在面板底色上 ≥ 4.5:1；地图点位仍用 LEVEL_COLORS。
const LEVEL_TEXT_COLORS: Record<CloudSeaConditionLevel, string> = {
  p20: "#9db0ba",
  p40: "#63d6d6",
  p60: "#6cbcf4",
  p80: "#8fb6ff",
  p90: "#b4c4ff",
  p100: "#d3b8ff",
};
const UNKNOWN_MARKER_COLOR = "#6f7880";

const LEVEL_LABELS: Array<{ level: CloudSeaConditionLevel; range: string }> = [
  { level: "p20", range: "0–20" },
  { level: "p40", range: "20–40" },
  { level: "p60", range: "40–60" },
  { level: "p80", range: "60–80" },
  { level: "p90", range: "80–90" },
  { level: "p100", range: "90–100" },
];

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dateLabel(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  const weekday = ["日", "一", "二", "三", "四", "五", "六"][
    new Date(`${date}T12:00:00Z`).getUTCDay()
  ];
  return `${month}月${day}日 周${weekday}`;
}

function compactDate(date: string): string {
  return date.slice(5).split("-").map(Number).join(".");
}

// The date chips say 今日/明日/后日; the ranking title spells the same relative
// day out so the two never read as different dates.
function relativeRangeLabel(range: RangeMode, primaryDate: string, activeDates: string[]): string {
  if (range === 3) {
    return `三日最优 ${compactDate(primaryDate)}–${compactDate(activeDates[activeDates.length - 1] ?? primaryDate)}`;
  }
  return `${["今日", "明日", "后日"][range]} · ${dateLabel(primaryDate)}`;
}

function rangeOptionLabel(option: (typeof RANGE_OPTIONS)[number], baseDate: string): ReactNode {
  const selectedDate = shiftDate(baseDate, option.value === 3 ? 0 : option.value);
  const dateText = option.value === 3
    ? `${compactDate(baseDate)}–${compactDate(shiftDate(baseDate, 2))}`
    : compactDate(selectedDate);
  return <><span>{option.label}</span><small title={formatCompactCalendarDate(selectedDate)}>{dateText}</small></>;
}

// Every snapshot response is bounded so a stalled upstream or proxy can never
// leave the ranking skeleton spinning forever.
const SNAPSHOT_REQUEST_TIMEOUT_MS = 20_000;
const SNAPSHOT_SLOW_NOTICE_MS = 8_000;

const RANGE_OPTIONS: Array<{ value: RangeMode; label: string; hint: string }> = [
  { value: 0, label: "今日", hint: "今晨 / 今晚云海" },
  { value: 1, label: "明日", hint: "明天云海窗口" },
  { value: 2, label: "后日", hint: "后天云海窗口" },
  {
    value: 3,
    label: "三日总览",
    hint: "今日 + 明日 + 后日 的对比，取三日最佳",
  },
];

export interface RankedSite {
  site: CloudSeaSite;
  window: CloudSeaWindowScore;
  dateKey: string;
}

interface SnapshotLoadResult {
  date: string;
  snapshot: CloudSeaSnapshot | null;
  error?: string;
  batch?: string | null;
}

function snapshotIsOld(snapshot: CloudSeaSnapshot) {
  return snapshot.stale || snapshotSourceAgeMs(snapshot.provenance) > CLOUD_SEA_SNAPSHOT_FRESH_MS;
}

async function requestOutlookDate(date: string, model: CloudSeaSnapshot["model"], cacheOnly: boolean, signal: AbortSignal) {
  const suffix = cacheOnly ? "cache_only=1&allow_partial=1" : "refresh=0";
  // Background day reads share the same bound as the primary read: a stalled
  // request must settle as "no data", never leave the outlook on 读取中.
  const controller = new AbortController();
  const forwardAbort = () => controller.abort();
  signal.addEventListener("abort", forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), SNAPSHOT_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch("/api/cloudsea/snapshot?date=" + date + "&model=" + model + "&" + suffix, {
      cache: "no-store",
      signal: controller.signal,
    });
    const data = response.ok ? await response.json() as CloudSeaSnapshot : null;
    const snapshot = data?.sites && data.date === date && data.model === model ? qualifyCloudSeaSnapshot(data) : null;
    return { response, snapshot };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", forwardAbort);
  }
}

// Older snapshots embed coverage totals in refreshError. Replace only those
// generated phrases with the validated counts, preserving other diagnostics.
const embeddedCoverage = /^(?:本次)?(?:地面天气(?:仅)? \d+\/\d+ 地点窗口完整|压力层(?:仅)? \d+\/\d+ 地点(?:可用|完整(?:，收到 \d+ 个，其中 \d+ 个为部分覆盖)?))(，正在使用较早的成功快照)?$/u;

function coverageNotices(snapshot: CloudSeaSnapshot): string[] {
  const expected = CLOUD_SEA_SITES.length;
  const { surface, pressure } = snapshot;
  const notices: string[] = [];
  if (!hasCompleteCloudSeaCoverage(surface, expected)) {
    notices.push(surface && hasValidCloudSeaCoverageCounts(surface, expected)
      ? `地面天气 ${surface.availableSites}/${surface.totalSites} 地点窗口完整`
      : "地面天气覆盖摘要不完整，暂无法核实");
  }
  if (!hasCompleteCloudSeaCoverage(pressure, expected)) {
    if (pressure && hasValidCloudSeaCoverageCounts(pressure, expected)) {
      const counts = [`压力层 ${pressure.availableSites}/${pressure.totalSites} 地点完整`];
      if (pressure.receiptCountsVerified === true && pressure.receivedSites != null && pressure.partialSites != null) {
        counts.push(`部分覆盖 ${pressure.partialSites} 地点`, `${pressure.totalSites - pressure.receivedSites} 地点缺有效来源`);
      } else {
        counts.push("部分覆盖和缺失地点数未核实");
      }
      notices.push(counts.join("，"));
    } else {
      notices.push("压力层覆盖摘要不完整，暂无法核实");
    }
    notices.push("缺失地点不推断云层层位");
  }
  return notices;
}

// Upstream/API diagnostics are not user language. Translate the known raw
// tokens at the display boundary; unknown messages stay untouched so genuine
// diagnostics are never silently rewritten.
const SNAPSHOT_ERROR_LABELS: Record<string, string> = {
  "cache-only-miss": "所选日期暂无已发布数据，可能尚未更新或已过期",
  "surface provider unavailable": "地面天气来源暂不可用",
};

function displaySnapshotError(message: string): string {
  return SNAPSHOT_ERROR_LABELS[message.trim()] ?? message;
}

export default function CloudSeaApp({ initialSearch, initialDate }: { initialSearch: string; initialDate: string }) {
  const [basemapReady, setBasemapReady] = useState(false);
  const [baseDate, setBaseDate] = useState(initialDate);
  const topicContext = useTopicContext(CLOUD_SEA_SITES, "cloudsea", baseDate, initialSearch);
  const model = topicContext.incoming.model ?? "gfs";
  const nativePressureModel = model === "gfs" || model === "icon";
  const [phase, setPhase] = useState<Phase>(topicContext.incoming.phase ?? "morning");
  const [range, setRange] = useState<RangeMode>(
    process.env.NEXT_PUBLIC_STARPHOTO_MANUAL_PUBLIC_WEATHER === "1" &&
      process.env.NEXT_PUBLIC_STARPHOTO_FULL_FIREGLOW === "1" && model === "gfs" &&
      !topicContext.incoming.night && !topicContext.incoming.forecastTime ? 1 : topicContext.initialRange,
  );
  const [rawSnapshots, setSnapshots] = useState<Record<string, CloudSeaSnapshot>>(
    {},
  );
  const [outlookSettled, setOutlookSettled] = useState<Record<string, boolean>>({});
  const [outlookRevision, setOutlookRevision] = useState(0);
  const [primarySettled, setPrimarySettled] = useState("");
  const [outlookIntent, setOutlookIntent] = useState(0);
  const [retryAt, setRetryAt] = useState(0);
  const [cooldownNotice, setCooldownNotice] = useState<string | null>(null);
  const cooling = Boolean(cooldownNotice);
  const retryAtRef = useRef(0);
  const cooldownLabel = useRef("供应商冷却中");
  const latestSnapshots = useRef(rawSnapshots);
  const snapshotBatchRef = useRef<string | null>(null);
  const outlookCacheReads = useRef(new Map<string, Promise<CloudSeaSnapshot | null>>());
  const attemptedOutlook = useRef(new Set<string>());
  const pendingOutlookRetry = useRef(new Set<string>());
  const retriedOutlookCooldown = useRef(new Set<string>());
  useEffect(() => { latestSnapshots.current = rawSnapshots; }, [rawSnapshots]);

  const recordCooldown = useCallback((response: Response) => {
    const value = response.headers.get("Retry-After");
    if (response.headers.get("X-Cloudsea-Cache") === "cache-only-miss") return false;
    if (response.status !== 429 && value === null) return false;
    if (response.ok && response.headers.get("X-Cloudsea-Cache") === "degraded-reuse" &&
      !response.headers.has("X-Weather-Limit")) return false;
    const now = Date.now();
    const seconds = value !== null && /^\d+$/.test(value) ? Number(value) * 1_000 : NaN;
    const duration = Number.isFinite(seconds) ? seconds : Date.parse(value ?? "") - now;
    const deadline = now + (Number.isFinite(duration) ? Math.max(1_000, duration) : 60_000);
    if (deadline > retryAtRef.current) {
      retryAtRef.current = deadline;
      cooldownLabel.current = weatherLimitLabel(response.headers) ?? "供应商冷却中";
      if (response.headers.get("X-Weather-Limit-Source") === "local-budget") {
        const next = new Date(deadline).toLocaleString("zh-CN", {
          timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
        });
        cooldownLabel.current = "整日额度不足，预计 " + next + "（北京时间）可重试";
      }
      setRetryAt(deadline);
      setCooldownNotice(cooldownLabel.current);
    }
    return true;
  }, []);

  const sourceDeadlines = useMemo(() => Object.values(rawSnapshots).flatMap((snapshot) =>
    Object.values(snapshot.provenance?.sourcesBySite ?? {}).flatMap((sources) => sources.flatMap((source) => {
      const timestamp = source.sourceFetchedAt;
      if (typeof timestamp !== "string" || !/(Z|[+-]\d{2}:\d{2})$/i.test(timestamp)) return [];
      const instant = Date.parse(timestamp);
      return Number.isFinite(instant)
        ? [instant + CLOUD_SEA_SNAPSHOT_FRESH_MS + 1, instant + CLOUD_SEA_SNAPSHOT_RETENTION_MS + 1]
        : [];
    })),
  ), [rawSnapshots]);
  const expiryRevision = useDataExpiry(sourceDeadlines);
  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setTimeout(() => {
      for (const key of pendingOutlookRetry.current) attemptedOutlook.current.delete(key);
      pendingOutlookRetry.current.clear();
      setCooldownNotice(null);
    }, Math.max(0, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [retryAt]);
  const snapshots = useMemo(() => {
    void expiryRevision;
    return Object.fromEntries(Object.entries(rawSnapshots)
      .filter(([date, snapshot]) => snapshot.date === date && snapshot.model === model)
      .map(([date, snapshot]) => [date, withholdExpiredCloudSeaScores({
        ...snapshot,
        stale: snapshotIsOld(snapshot),
      }, { maxAgeMs: CLOUD_SEA_SNAPSHOT_RETENTION_MS })]));
  }, [rawSnapshots, expiryRevision, model]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadProgress, setLoadProgress] = useState<{ done: number; total: number } | null>(null);
  const [slowLoading, setSlowLoading] = useState(false);
  const [manualProgress, setManualProgress] = useState<{ doneHours: number; totalHours: number } | null>(null);
  const [manualNotice, setManualNotice] = useState("");
  const [dataNotice, setDataNotice] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(topicContext.transfer?.site?.id ?? null);
  const selectedSite = CLOUD_SEA_SITES.find((site) => site.id === selectedSiteId) ?? null;
  const [pickedPoint, setPickedPoint] = useState<Coordinate | null>(topicContext.incoming.identity && !topicContext.transfer?.site ? { latitude: topicContext.incoming.identity.latitude, longitude: topicContext.incoming.identity.longitude } : null);
  const mobile = useMobilePanelViewport();
  const [scoreThreshold, setScoreThreshold] = useState(0);
  const [initialMapView] = useState(() => {
    const point = topicContext.transfer?.site ?? topicContext.incoming.identity;
    return point ? { latitude: point.latitude, longitude: point.longitude, zoom: 8 }
      : { latitude: 32, longitude: 108, zoom: 5 };
  });
  const [mapFocus] = useState(createMapViewFocus);
  const snapshotRequestIdRef = useRef(0);
  const snapshotControllerRef = useRef<AbortController | null>(null);
  const snapshotEpoch = useRef(0);
  const manualControllerRef = useRef<AbortController | null>(null);
  const currentModel = useRef(model);
  const manualPublicWeather = process.env.NEXT_PUBLIC_STARPHOTO_MANUAL_PUBLIC_WEATHER === "1" && model === "gfs";
  const canCollect = useManualOwner(manualPublicWeather);

  useEffect(() => { currentModel.current = model; }, [model]);
  useEffect(() => () => manualControllerRef.current?.abort(), []);
  useEffect(() => {
    if (!loading) return;
    const timer = window.setTimeout(() => setSlowLoading(true), SNAPSHOT_SLOW_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    if (manualPublicWeather) return watchManualDay(baseDate, date => {
      // Invalidate cache reads, not the in-flight refresh. It must report
      // its own result, including the server's midnight rejection.
      snapshotEpoch.current += 1;
      snapshotRequestIdRef.current += 1;
      snapshotControllerRef.current?.abort();
      snapshotBatchRef.current = null;
      latestSnapshots.current = {};
      attemptedOutlook.current.clear();
      setSnapshots({});
      setOutlookSettled({});
      setManualNotice("");
      setDataNotice("");
      setBaseDate(date);
    });
    const updateDate = () => setBaseDate(localDateKey(new Date(), "Asia/Shanghai"));
    updateDate();
    const timer = window.setInterval(updateDate, 60_000);
    return () => window.clearInterval(timer);
  }, [baseDate, manualPublicWeather]);
  const activeDates = useMemo<string[]>(() => {
    if (range === 3) {
      return [baseDate, shiftDate(baseDate, 1), shiftDate(baseDate, 2)];
    }
    return [shiftDate(baseDate, range)];
  }, [baseDate, range]);

  const primaryDate = activeDates[0];
  const primaryKey = model + "|" + activeDates.join("|");
  const currentPrimaryKey = useRef(primaryKey);
  useEffect(() => { currentPrimaryKey.current = primaryKey; }, [primaryKey]);
  const outlookDates = useMemo(() => CLOUD_SEA_OUTLOOK_DAYS.map((day) => shiftDate(baseDate, day.offset)), [baseDate]);

  const fetchSnapshots = useCallback(
    async (forceRefresh = false) => {
      const epoch = snapshotEpoch.current;
      const requestId = snapshotRequestIdRef.current + 1;
      snapshotRequestIdRef.current = requestId;
      snapshotControllerRef.current?.abort();
      if (retryAtRef.current > Date.now()) {
        snapshotControllerRef.current = null;
        setRefreshing(false);
        setLoading(false);
        setLoadProgress(null);
        setDataNotice(cooldownLabel.current + "，保留现有结果。");
        setPrimarySettled(primaryKey);
        return;
      }
      const controller = new AbortController();
      snapshotControllerRef.current = controller;
      setPrimarySettled("");
      setRefreshing(forceRefresh);
      setDataNotice("");
      setLoadFailed(false);
      setLoading(true);
      setSlowLoading(false);
      setLoadProgress({ done: 0, total: activeDates.length });
      try {
        const results: SnapshotLoadResult[] = [];
        const stagger = forceRefresh && activeDates.length > 1 && !manualPublicWeather;
        let deadlines: number[] = [];
        if (stagger) {
          const schedule = await fetch(`/api/cloudsea/snapshot?model=${model}&budget_days=${activeDates.length}`,
            { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]) });
          const plan = await schedule.json();
          if (controller.signal.aborted) return;
          deadlines = cloudSeaSchedule(plan.delays, activeDates.length);
          const duration = plan.delays?.[activeDates.length - 1];
          if (!schedule.ok || !Number.isFinite(duration) || duration > 180_000 || plan.delays[0] > 0) {
            setDataNotice(Number.isFinite(duration)
              ? "多日额度不足，预计最快 " + Math.ceil(duration / 60_000) + " 分钟后可完成。已保留现有结果。"
              : "暂时无法确认多日额度，已保留现有结果。");
            return;
          }
          setDataNotice("按日分批更新，预计至少 " + Math.ceil(duration / 60_000) + " 分钟。");
        }
        let providerCooldown = false;
        // Do not fan out all three dates at once: each date already fans out
        // surface plus pressure batches, and the provider may throttle the
        // last date even though today/tomorrow succeeded.
        for (const date of activeDates) {
          if (stagger) await waitCloudSeaDay(deadlines, results.length, baseDate, controller.signal);
          if (controller.signal.aborted) return;
          let lastError: string | undefined = "云海快照不可用";
          let snapshot: CloudSeaSnapshot | null = null;
          let lastBatch: string | null = null;
          for (let attempt = 0; attempt < 2; attempt += 1) {
            if (controller.signal.aborted) return;
            // Bound every attempt: a stalled provider, preview proxy or LAN
            // connection must end in an explicit error, never a stuck skeleton.
            const attemptController = new AbortController();
            let timedOut = false;
            const forwardAbort = () => attemptController.abort();
            controller.signal.addEventListener("abort", forwardAbort, { once: true });
            const timeoutTimer = window.setTimeout(() => {
              timedOut = true;
              attemptController.abort();
            }, SNAPSHOT_REQUEST_TIMEOUT_MS);
            try {
              const url = `/api/cloudsea/snapshot?date=${date}&model=${model}&refresh=${forceRefresh ? "1" : "0"}` +
                (stagger ? "&batch_day=" + baseDate : "");
              const response = await fetch(url, {
                cache: "no-store",
                signal: attemptController.signal,
              });
              providerCooldown = recordCooldown(response);
              const responseBatch = response.ok ? response.headers.get("X-Star-Weather-Batch") : null;
              lastBatch = responseBatch;
              const payload = (await response.json().catch(() => null)) as
                | (CloudSeaSnapshot & { error?: string })
                | null;
              if (response.ok && payload?.sites) {
                if (payload.date !== date || payload.model !== model) {
                  throw new Error("云海快照日期或模型与请求不一致");
                }
                snapshot = qualifyCloudSeaSnapshot(payload);
                lastError = undefined;
                if (snapshot.coverageFallback) break;
                const pressureComplete = hasCompleteCloudSeaCoverage(
                  snapshot.pressure,
                  CLOUD_SEA_SITES.length,
                );
                const surfaceComplete = hasCompleteCloudSeaCoverage(
                  snapshot.surface,
                  CLOUD_SEA_SITES.length,
                );
                if (pressureComplete && surfaceComplete) break;
                const pressure = snapshot.pressure;
                const receivedPartialPressure = !snapshot.stale && surfaceComplete &&
                  hasValidCloudSeaCoverageCounts(pressure, CLOUD_SEA_SITES.length) &&
                  pressure?.receivedSites === CLOUD_SEA_SITES.length &&
                  pressure.availableSites > 0 &&
                  pressure.availableSites < pressure.totalSites;
                // Avoid an immediate full-batch retry when every pressure site responded.
                if (receivedPartialPressure) break;
              } else {
                lastError =
                  payload?.error ??
                  `云海快照请求失败（HTTP ${response.status}）`;
              }
            } catch (error) {
              if (controller.signal.aborted) return;
              lastError = timedOut
                ? `读取超时（超过 ${Math.round(SNAPSHOT_REQUEST_TIMEOUT_MS / 1_000)} 秒），请检查网络后重试`
                : error instanceof Error ? error.message : "云海快照请求失败";
            } finally {
              window.clearTimeout(timeoutTimer);
              controller.signal.removeEventListener("abort", forwardAbort);
            }
            if (providerCooldown || timedOut || stagger) break;
            if (attempt === 0) {
              await new Promise((resolve) => setTimeout(resolve, 600));
            }
          }
          if (controller.signal.aborted || snapshotEpoch.current !== epoch || snapshotRequestIdRef.current !== requestId) return;
          results.push({ date, snapshot, error: lastError, batch: lastBatch });
          if (stagger && (!snapshot || providerCooldown || snapshot.refreshError || snapshot.stale ||
              snapshot.coverageFallback || baseDate !== localDateKey(new Date(), "Asia/Shanghai"))) {
            setDataNotice("多日更新未完成，保留现有结果。" + (providerCooldown ? cooldownLabel.current : lastError ?? ""));
            return;
          }
          setLoadProgress({ done: results.length, total: activeDates.length });
          if (providerCooldown) {
            for (const pendingDate of activeDates.slice(results.length)) results.push({ date: pendingDate, snapshot: null, error: cooldownLabel.current + "，稍后读取后续日期", batch: null });
            break;
          }
        }

        // A manual public-weather preview tags every snapshot with its batch.
        // Never merge two publication batches into one page: an old tab that
        // was mid-refresh when a new batch activated keeps a single batch.
        const selection = singleBatchDates(results.map(({ date, batch }) => ({ date, batch: batch ?? null })));
        const rejectedDates = new Set(selection.rejectedDates);
        if (rejectedDates.size) {
          for (const result of results) {
            if (!rejectedDates.has(result.date) || !result.snapshot) continue;
            result.snapshot = null;
            result.error = "批次切换中，本日期未纳入当前批次，请重试";
          }
        }
        if (snapshotEpoch.current !== epoch || controller.signal.aborted || snapshotRequestIdRef.current !== requestId) return;
        const batchSwitched = Boolean(selection.batch && snapshotBatchRef.current && selection.batch !== snapshotBatchRef.current);
        if (selection.batch) snapshotBatchRef.current = selection.batch;
        const mixedBatchNotice = batchSwitched ? [`已切换到新批 ${selection.batch}，旧批次数据已移除`] : [];

        const validEntries = results.filter(
          (
            result,
          ): result is SnapshotLoadResult & { snapshot: CloudSeaSnapshot } =>
            result.snapshot !== null,
        );
        const valid = Object.fromEntries(
          validEntries.map(({ date, snapshot }) => [date, snapshot]),
        ) as Record<string, CloudSeaSnapshot>;
        setSnapshots((previous) => snapshotEpoch.current === epoch
          ? { ...(batchSwitched ? {} : previous), ...valid }
          : previous);

        const notices: string[] = [...mixedBatchNotice];
        for (const result of results) {
          if (!result.snapshot) {
            notices.push(
              `${dateLabel(result.date)}：${displaySnapshotError(result.error ?? "真实气象数据不可用")}`,
            );
            continue;
          }
          const { snapshot, error } = result;
          const diagnostics = [error, snapshot.refreshError, cloudFailureNotice(snapshot)]
            .flatMap(message => message?.split("；") ?? [])
            .map(message => displaySnapshotError(message.trim()))
            .flatMap(message => {
              const coverage = embeddedCoverage.exec(message);
              if (coverage?.[1]) return ["本次请求覆盖不完整，正在使用较早的成功快照"];
              return message && !coverage ? [message] : [];
            });
          if (snapshot.stale && diagnostics.length === 0) diagnostics.push("正在使用较早的成功快照");
          if (error) diagnostics.push("已保留部分真实数据");
          const dateNotices = new Set([...coverageNotices(snapshot), ...diagnostics]);
          if (dateNotices.size) notices.push(`${dateLabel(result.date)}：${[...dateNotices].join("；")}`);
        }
        setLoadFailed(results.some((result) => !result.snapshot && Boolean(result.error)));
        setDataNotice(notices.join("\n"));
      } catch (error) {
        if (
          controller.signal.aborted ||
          snapshotRequestIdRef.current !== requestId
        ) {
          return;
        }
        const message =
          error instanceof Error ? error.message : "云海快照不可用";
        setLoadFailed(true);
        setDataNotice(displaySnapshotError(message));
        console.error("Failed to load cloudsea snapshot", error);
      } finally {
        if (
          snapshotControllerRef.current === controller &&
          snapshotRequestIdRef.current === requestId
        ) {
          snapshotControllerRef.current = null;
          setLoading(false);
          setRefreshing(false);
          setLoadProgress(null);
          setPrimarySettled(primaryKey);
        }
      }
    },
    [activeDates, baseDate, manualPublicWeather, model, primaryKey, recordCooldown],
  );

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void fetchSnapshots();
    });
    return () => {
      cancelled = true;
      snapshotRequestIdRef.current += 1;
      snapshotControllerRef.current?.abort();
      snapshotControllerRef.current = null;
    };
  }, [fetchSnapshots]);

  useEffect(() => {
    const controller = new AbortController();
    const epoch = snapshotEpoch.current;
    const reads = new Map<string, Promise<CloudSeaSnapshot | null>>();
    outlookCacheReads.current = reads;
    for (const date of outlookDates) {
      const key = model + "|" + date;
      const current = latestSnapshots.current[date];
      if (current?.date === date && current.model === model && !snapshotIsOld(current)) {
        reads.set(key, Promise.resolve(current));
        continue;
      }
      const pending = Promise.resolve().then(async () => {
        if (controller.signal.aborted) return null;
        const result = await requestOutlookDate(date, model, true, controller.signal).catch(() => null);
        if (controller.signal.aborted || snapshotEpoch.current !== epoch || !result?.snapshot) return null;
        const snapshot = result.snapshot;
        const batch = result.response.headers.get("X-Star-Weather-Batch");
        if (batch && snapshotBatchRef.current && batch !== snapshotBatchRef.current) return null;
        if (batch && !snapshotBatchRef.current) snapshotBatchRef.current = batch;
        setSnapshots((previous) => {
          if (snapshotEpoch.current !== epoch) return previous;
          const current = previous[date];
          if (current?.date === date && current.model === model &&
            (!snapshotIsOld(current) || snapshotIsOld(snapshot))) return previous;
          return { ...previous, [date]: snapshot };
        });
        return snapshot;
      });
      reads.set(key, pending);
    }
    return () => controller.abort();
  }, [model, outlookDates, outlookRevision]);

  useEffect(() => {
    if (primarySettled !== primaryKey || loading || refreshing) return;
    const controller = new AbortController();
    const epoch = snapshotEpoch.current;
    const readOutlook = async () => {
      for (const date of outlookDates) {
        if (controller.signal.aborted) return;
        const key = model + "|" + date;
        const snapshot = latestSnapshots.current[date];
        if (snapshot?.date === date && snapshot.model === model && !snapshotIsOld(snapshot)) continue;
        const cached = await outlookCacheReads.current.get(key);
        if (controller.signal.aborted) return;
        if (cached && !snapshotIsOld(cached)) continue;
        // Cache reads only inspect local data. Ordinary reads wait for the selected date
        // and count as attempted even if a later selection cancels the pending response.
        if (nativePressureModel && !activeDates.includes(date) &&
          !attemptedOutlook.current.has(key) && retryAtRef.current <= Date.now()) {
          attemptedOutlook.current.add(key);
          const result = await requestOutlookDate(date, model, false, controller.signal).catch(() => null);
          if (controller.signal.aborted || snapshotEpoch.current !== epoch) return;
          const resultBatch = result?.response.headers.get("X-Star-Weather-Batch") ?? null;
          const batchConflict = Boolean(resultBatch && snapshotBatchRef.current && resultBatch !== snapshotBatchRef.current);
          if (result?.snapshot && !batchConflict) {
            if (resultBatch && !snapshotBatchRef.current) snapshotBatchRef.current = resultBatch;
            const accepted = result.snapshot;
            setSnapshots((previous) => snapshotEpoch.current === epoch ? { ...previous, [date]: accepted } : previous);
          }
          if (result) {
            const limited = recordCooldown(result.response);
            if (limited && (!result.snapshot || snapshotIsOld(result.snapshot)) &&
              !retriedOutlookCooldown.current.has(key)) {
              pendingOutlookRetry.current.add(key);
              retriedOutlookCooldown.current.add(key);
            } else if (!limited && result.snapshot && !snapshotIsOld(result.snapshot)) {
              retriedOutlookCooldown.current.delete(key);
            }
          }
        }
        setOutlookSettled((previous) => previous[key] ? previous : { ...previous, [key]: true });
      }
    };
    void readOutlook();
    return () => controller.abort();
  }, [activeDates, cooling, loading, model, nativePressureModel, outlookDates, outlookRevision, primaryKey, primarySettled, recordCooldown, refreshing]);

  const rankedSites = useMemo<RankedSite[]>(() => {
    const hasData = activeDates.some((date) => Boolean(snapshots[date]));
    if (!hasData) return [];

    const list: RankedSite[] = [];
    for (const site of CLOUD_SEA_SITES) {
      const best = selectCloudSeaWindow(activeDates.flatMap(dateKey => {
        const window = snapshots[dateKey]?.sites?.[site.id]?.[phase];
        return window ? [{ window, dateKey }] : [];
      }));
      list.push({ site, window: best?.window ?? CLOUD_SEA_EMPTY_WINDOW, dateKey: best?.dateKey ?? primaryDate });
    }

    list.sort(
      (left, right) =>
        (right.window.score ?? -1) - (left.window.score ?? -1),
    );
    return list;
  }, [activeDates, snapshots, phase, primaryDate]);


  const filteredRankedSites = useMemo(
    () => filterByScoreThreshold(rankedSites, scoreThreshold, (ranked) => ranked.window.score),
    [rankedSites, scoreThreshold],
  );

  const selectedRanked = useMemo(() => {
    if (!selectedSiteId) return null;
    return (
      rankedSites.find((ranked) => ranked.site.id === selectedSiteId) ?? null
    );
  }, [rankedSites, selectedSiteId]);
  const hasActiveSnapshot = activeDates.some((date) => Boolean(snapshots[date]));
  const hasPublishedScore = rankedSites.some(({ window: windowScore }) => windowScore.score != null);
  const selectedContext = useMemo(() => {
    if (!selectedSiteId) return null;
    const winningDate = selectedRanked?.dateKey;
    const datesBySelection = winningDate
      ? [winningDate, ...activeDates.filter((date) => date !== winningDate)]
      : activeDates;
    const rawEntry = datesBySelection
      .map((dateKey) => ({
        dateKey,
        snapshot: snapshots[dateKey],
        window: snapshots[dateKey]?.sites?.[selectedSiteId]?.[phase],
      }))
      .find((entry): entry is { dateKey: string; snapshot: CloudSeaSnapshot; window: CloudSeaWindowScore } => Boolean(entry.window && entry.snapshot));
    if (rawEntry) return rawEntry;
    if (selectedRanked) {
      return {
        dateKey: selectedRanked.dateKey,
        snapshot: snapshots[selectedRanked.dateKey],
        window: selectedRanked.window,
      };
    }
    return null;
  }, [activeDates, phase, selectedRanked, selectedSiteId, snapshots]);
  const selectedWindow = selectedContext?.window ?? null;
  const selectedSnapshot = selectedContext?.snapshot;
  const selectedWindowHasSurfaceEvidence = Boolean(
    selectedWindow && (
      selectedWindow.lowCloud != null ||
      selectedWindow.midCloud != null ||
      selectedWindow.highCloud != null ||
      selectedWindow.humidity != null ||
      selectedWindow.windSpeed != null
    ),
  );
  // Fresh but partial evidence is not old. refreshError also describes
  // incomplete coverage while stale=false; keep that reason in dataNotice.
  const snapshotStale = activeDates.some((date) => Boolean(snapshots[date]?.stale));
  const selectedSnapshotStale = Boolean(selectedSnapshot?.stale);
  const mainConclusionStale = selectedContext ? selectedSnapshotStale : snapshotStale;
  const mainSourceUnknown = (selectedContext ? [selectedSnapshot] : activeDates.map((date) => snapshots[date]))
    .some((snapshot) => snapshot && !Number.isFinite(snapshotSourceAgeMs(snapshot.provenance)));
  const sourceNotices = activeDates.flatMap((date) => {
    const snapshot = snapshots[date];
    if (!snapshot) return [];
    const fallbackNotice = describeCloudSeaCoverageFallback(snapshot);
    if (fallbackNotice) return [dateLabel(date) + "：旧数据 · 仅供参考。 " + fallbackNotice];
    const age = snapshotSourceAgeMs(snapshot.provenance);
    if (!Number.isFinite(age)) return [`${dateLabel(date)}：天气来源时间待核，仅供参考`];
    return age > CLOUD_SEA_SNAPSHOT_FRESH_MS
      ? [`${dateLabel(date)}：天气来源已过期，旧数据仅供参考`]
      : [];
  });
  const visibleDataNotice = [dataNotice, ...sourceNotices].filter(Boolean).join("；");
  const previewStatus = !hasActiveSnapshot
    ? loading
      ? "正在读取数据 · 展开查看"
      : manualPublicWeather
        ? "数据待更新 · 展开查看"
        : "数据读取异常 · 展开查看"
    : loadFailed
      ? "数据刷新失败 · 展开查看"
    : mainSourceUnknown
      ? "展开查看待核来源时间"
      : mainConclusionStale
        ? "展开查看旧数据来源"
        : snapshotStale
          ? "其他日期含旧数据 · 展开查看"
          : activeDates.some((date) => snapshots[date] && coverageNotices(snapshots[date]).length)
            ? "数据覆盖不完整 · 展开查看"
            : "数据状态有提示 · 展开查看";
  const mobileConclusion =
    loading && !hasActiveSnapshot
      ? "正在读取云海条件数据…"
      : !hasActiveSnapshot
        ? "数据不可用 · 请重试"
        : mainSourceUnknown
          ? "来源时间待核 · 仅供参考"
        : mainConclusionStale
          ? "旧数据 · 仅供参考"
          : selectedWindow?.score != null
            ? `条件指数 ${selectedWindow.conditionLabel ?? `${selectedWindow.score}/100`} · 窗口平均`
            : selectedWindow?.cloudPosition === "unknown" && (
              selectedWindowHasSurfaceEvidence || selectedWindow.pressureStatus !== "available"
            )
              ? "垂直证据不足"
              : selectedWindow?.coverage && selectedWindow.coverage.expectedHours > 0 &&
                selectedWindow.coverage.scoreableHours * 2 <= selectedWindow.coverage.expectedHours
                ? "窗口覆盖不足"
              : hasPublishedScore && !filteredRankedSites.length
                ? `暂无达到 ≥${scoreThreshold} 分的山峰`
                : !hasPublishedScore
                  ? "当前时段暂无可发布的云海条件指数"
                  : pickedPoint
                    ? "查看附近目录山峰"
                    : "点地图查看山峰";
  const mobileRankingEmptyMessage =
    loading && !hasActiveSnapshot
      ? "正在读取所选日期的数据…"
      : !hasActiveSnapshot
        ? "数据不可用 · 请重试"
        : !hasPublishedScore
          ? "当前时段暂无可发布的云海条件指数"
          : `暂无达到 ≥${scoreThreshold} 分的山峰`;
  const nearby = useMemo(
    () => pickedPoint ? nearbyDirectorySites(pickedPoint, CLOUD_SEA_SITES) : [],
    [pickedPoint],
  );

  const handleSelectSite = (siteId: string) => {
    setPickedPoint(null);
    setSelectedSiteId(siteId);
    const target = CLOUD_SEA_SITES.find((site) => site.id === siteId);
    if (target) {
      mapFocus.flyTo([target.latitude, target.longitude], 8, {
        duration: 1.2,
      });
    }
  };

  usePublishTopicContext("/cloudsea", CLOUD_SEA_SITES, "cloudsea", selectedSiteId, pickedPoint, selectedContext?.dateKey ?? primaryDate, phase, topicContext.incoming, topicContext.preservedDate, model);

  const changeRange = (next: RangeMode) => {
    topicContext.acceptDate();
    setRange(next);
  };
  const refreshPublicWeather = async () => {
    if (!canCollect) {
      setManualNotice("正在重新读取电脑上的合格批次。采集新预报请使用本机授权页。");
      setOutlookRevision(value => value + 1);
      await fetchSnapshots(false);
      setManualNotice("本机备源 · 只读预览，采集新预报请使用电脑授权页。");
      return;
    }
    if (manualControllerRef.current) return;
    const controller = new AbortController();
    manualControllerRef.current = controller;
    setManualNotice("");
    setManualProgress({ doneHours: 0, totalHours: 0 });
    try {
      const { id, requiredDates } = await requestManualWeather(controller.signal, setManualProgress);
      const results = await Promise.all(requiredDates.map(async (date) => {
        const result = await requestOutlookDate(date, "gfs", true, controller.signal);
        if (!result.snapshot || snapshotIsOld(result.snapshot) || result.response.headers.get("X-Star-Weather-Batch") !== id) {
          throw new Error("更新后的日期数据尚未一致，请重试");
        }
        return [date, result.snapshot] as const;
      }));
      requireManualDates(requiredDates);
      if (currentModel.current === "gfs") {
        snapshotEpoch.current += 1;
        snapshotRequestIdRef.current += 1;
        snapshotControllerRef.current?.abort();
        snapshotControllerRef.current = null;
        snapshotBatchRef.current = id;
        setSnapshots({ ...Object.fromEntries(results) });
        setLoading(false);
        setRefreshing(false);
        setPrimarySettled(currentPrimaryKey.current);
        setLoadFailed(false);
        setDataNotice("");
        setOutlookRevision((value) => value + 1);
        setManualNotice("天气数据已更新");
      } else {
        setManualNotice("天气数据已更新，切换至 GFS 查看");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setManualNotice(error instanceof Error && !(error instanceof TypeError)
          ? error.message : "天气更新失败，已保留现有批次");
      }
    } finally {
      manualControllerRef.current = null;
      if (!controller.signal.aborted) setManualProgress(null);
    }
  };
  const openOutlook = (offset: OutlookOffset, siteId?: string) => {
    changeRange(offset);
    if (siteId) {
      handleSelectSite(siteId);
    } else {
      if (range === offset && !loading && !snapshots[shiftDate(baseDate, offset)]) void fetchSnapshots();
    }
    setOutlookIntent((value) => value + 1);
    requestAnimationFrame(() => {
      const anchor = mobile ? ".cloudsea-root .mobile-data-sheet" : ".cloudsea-root .cloudsea-sidebar-header";
      document.querySelector(anchor)?.scrollIntoView({ block: "nearest" });
    });
  };
  const retryOutlook = () => {
    if (cooling) return;
    for (const date of outlookDates) {
      if (snapshots[date]) continue;
      const key = model + "|" + date;
      attemptedOutlook.current.delete(key);
    }
    setOutlookSettled({});
    setOutlookRevision((value) => value + 1);
    if (activeDates.length === 1 && outlookDates.includes(primaryDate) && !snapshots[primaryDate] && !loading) {
      void fetchSnapshots();
    }
  };
  const comparisonDays = CLOUD_SEA_OUTLOOK_DAYS.map((day, index) => {
    const date = outlookDates[index];
    return { ...day, date, snapshot: snapshots[date] ?? (outlookSettled[model + "|" + date] ? null : undefined) };
  });
  const outlook = (
    <CloudSeaOutlook
      days={comparisonDays}
      phase={phase}
      model={model}
      range={range}
      threshold={scoreThreshold}
      cooling={cooldownNotice}
      onDate={openOutlook}
      onSite={openOutlook}
      onRetry={nativePressureModel ? retryOutlook : undefined}
    />
  );

  return (
    <div className="cloudsea-root app-shell">
      <TopicMapSearch sites={CLOUD_SEA_SITES}
        onSite={(site) => handleSelectSite(site.id)}
        onCoordinate={(point) => { setSelectedSiteId(null); setPickedPoint(point); mapFocus.flyTo([point.latitude, point.longitude], 8); }} />
      <ProductHeader
        mark={<Mountains size={18} aria-hidden="true" />}
        markClassName="cloudsea-mark"
        eyebrow="云顶"
        title="云海条件地图"
      >
        <div className="cloudsea-controls">
          <div className="segmented" role="group" aria-label="云海时段选择" data-mode="phase">
            <button
              type="button"
              aria-pressed={phase === "morning"}
              className={phase === "morning" ? "active" : ""}
              onClick={() => setPhase("morning")}
              title="日出与清晨时段（05:00-08:00）"
            >
              <Sunrise size={15} />
              <span>晨间云海</span>
            </button>
            <button
              type="button"
              aria-pressed={phase === "evening"}
              className={phase === "evening" ? "active" : ""}
              onClick={() => setPhase("evening")}
              title="日落与黄昏时段（17:00-19:00）"
            >
              <Sunset size={15} />
              <span>傍晚云海</span>
            </button>
          </div>

          <div className="segmented" role="group" aria-label="预报日期选择" data-mode="range">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={range === option.value}
                className={range === option.value ? "active" : ""}
                onClick={() => changeRange(option.value)}
                title={option.hint}
              >
                {rangeOptionLabel(option, baseDate)}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="cloudsea-refresh"
            onClick={() => void (manualPublicWeather ? refreshPublicWeather() : fetchSnapshots(true))}
            disabled={manualPublicWeather ? manualProgress !== null : refreshing || cooling}
            title={manualPublicWeather && !canCollect ? "重新读取电脑发布的批次" : "强制更新最新云海条件数据"}
          >
            <RefreshCw
              size={14}
              className={refreshing || (manualPublicWeather && manualProgress) ? "is-spinning" : ""}
            />
            <span>{manualPublicWeather && manualProgress
              ? manualProgress.totalHours > 0 ? `更新中 ${manualProgress.doneHours}/${manualProgress.totalHours}` : "正在准备更新..."
              : refreshing ? "正在计算..." : cooling && !manualPublicWeather ? "冷却中"
              : manualPublicWeather ? canCollect ? "手动采集" : "重新读取" : "更新数据"}</span>
          </button>
          {nativePressureModel && <GalleryButton render={() => {
            const historical = manualPublicWeather && isManualCloudHistory(comparisonDays);
            return {
              topic: "cloudsea", sites: CLOUD_SEA_SITES, phase, onPhase: setPhase,
              initialId: selectedSiteId, initialDay: range === 2 ? 1 : 0,
              source: model.toUpperCase(), navigation: <NavTabs />, historical,
              days: comparisonDays.map(day => cloudGalleryDay(day, phase, model, scoreThreshold, historical)),
              onMap: (id, offset) => openOutlook(offset, id),
            };
          }} />}
        </div>
      </ProductHeader>
      {manualNotice && <p role="status" className="location-transfer-notice">{manualNotice}</p>}
      {topicContext.transfer?.status === "conflict" && !selectedSiteId && pickedPoint?.latitude === topicContext.incoming.identity?.latitude && pickedPoint?.longitude === topicContext.incoming.identity?.longitude ? <p role="status" className="location-transfer-notice" data-testid="location-transfer-conflict">所选地点与本入口目录坐标冲突（相距约 {topicContext.transfer.distanceKm?.toFixed(1) ?? "未知"} km），保留原坐标，未自动合并或套用目录评分。</p> : null}
      {topicContext.dateNotice ? <p role="status" className="location-transfer-notice">{topicContext.dateNotice}</p> : null}


      {!nativePressureModel ? <div className="cloudsea-model-compatibility">
        <p>当前 {model.toUpperCase()} 模型不提供评分所需的单一原生格压力层证据。</p>
        <button type="button" onClick={() => {
          const target = new URL(window.location.href);
          target.searchParams.set("model", "gfs");
          window.location.assign(target.href);
        }}>用 GFS 比较山峰</button>
      </div> : null}
      <div className="topic-short-workspace">
        <div className="cloudsea-outlook-strip">{outlook}</div>
        <details className="cloudsea-beta-banner forecast-method-note">
          <summary>模型推算 · 条件指数，非实测概率</summary>
          <p>
          Beta · 条件指数综合 Open-Meteo {model.toUpperCase()} 地面天气与压力层数值模式剖面；云底/云顶、山顶相对层位和逆温均为模式推导，不是探空或现场仪器实测，也不是实拍样本校准的事件概率。
          </p>
        </details>
        <main
          className="cloudsea-body"
          data-inspector-open={selectedSite ? "true" : "false"}
        >
          <div className="cloudsea-map-pane">
            <CloudSeaMap
              initialView={initialMapView}
              rankedSites={rankedSites}
              selectedSiteId={selectedSiteId}
              pickedPoint={pickedPoint}
              onBasemapReady={() => setBasemapReady(true)}
              onMapReady={mapFocus.setMap}
              levelColors={LEVEL_COLORS}
              unknownMarkerColor={UNKNOWN_MARKER_COLOR}
              onSelect={(id) => { setPickedPoint(null); setSelectedSiteId(id); }}
              onPick={(point) => { setSelectedSiteId(null); setPickedPoint(point); }}
            />
            <BasemapPreview {...initialMapView} ready={basemapReady} />
            {!hasActiveSnapshot && !loading ? (
              <div className="cloudsea-map-empty" role="status">
                <strong>所选日期暂无云海评分</strong>
                <span>
                  {manualPublicWeather
                    ? "数据可能尚未更新或已过期；请切换到「明日」或点「更新数据」获取最新批次。"
                    : "请重试，或稍后再查看。"}
                </span>
              </div>
            ) : null}

          </div>

          <aside className="cloudsea-sidebar">
            <div className="cloudsea-sidebar-header">
              <h2>
                {phase === "morning"
                  ? "晨间云海推荐榜"
                  : "傍晚云海推荐榜"}
              </h2>
              <span>
                {relativeRangeLabel(range, primaryDate, activeDates)} ·{" "}
                {!hasActiveSnapshot
                  ? loading ? "正在读取…" : manualPublicWeather ? "数据待更新" : "数据不可用"
                  : !hasPublishedScore
                    ? mainConclusionStale ? "数据已过期 · 待刷新" : "当前时段无可用评分"
                    : `≥${scoreThreshold}分 ${filteredRankedSites.length} 座名山`}
              </span>
            </div>
            {hasActiveSnapshot ? (
              <ScoreThresholdControl
                value={scoreThreshold}
                count={filteredRankedSites.length}
                label="云海推荐门槛"
                testId="cloudsea-score-threshold"
                onChange={setScoreThreshold}
              />
            ) : null}
            {visibleDataNotice ? (
              <div
                className="cloudsea-beta-banner cloudsea-evidence-status"
                data-testid="cloudsea-evidence-status"
                role="status"
                title={visibleDataNotice}
              >
                <span className="cloudsea-evidence-status-text">数据状态 · {visibleDataNotice}</span>
              </div>
            ) : null}

            <div className="cloudsea-site-list">
              {loading && rankedSites.length === 0 ? (
                <div
                  role="status"
                  aria-live="polite"
                  style={{
                    padding: "48px 16px",
                    textAlign: "center",
                    color: "var(--cs-muted)",
                  }}
                >
                  <RefreshCw
                    size={24}
                    className="is-spinning"
                    style={{ margin: "0 auto 12px", display: "block" }}
                  />
                  <p
                    style={{
                      margin: "0 0 6px",
                      fontSize: "14px",
                      color: "var(--cs-text)",
                      fontWeight: 600,
                    }}
                  >
                    正在读取云海条件…
                  </p>
                  <span style={{ fontSize: "12px", opacity: 0.8 }}>
                    基于真实地面天气与 pressure-level 模式数据计算
                  </span>
                  {loadProgress && loadProgress.total > 1 ? (
                    <span className="cloudsea-load-progress">
                      正在读取第 {Math.min(loadProgress.done + 1, loadProgress.total)}/{loadProgress.total} 个日期…
                    </span>
                  ) : null}
                  {slowLoading && loading ? (
                    <span className="cloudsea-slow-load" role="status">
                      <span>
                        读取时间较长，请检查网络；也可以先重试，不会丢失已读取的日期。
                      </span>
                      <button
                        type="button"
                        className="cloudsea-refresh"
                        onClick={() => void (manualPublicWeather ? refreshPublicWeather() : fetchSnapshots(true))}
                        disabled={manualPublicWeather ? manualProgress !== null : cooling}
                      >
                        <RefreshCw size={14} /> 重试读取
                      </button>
                    </span>
                  ) : null}
                </div>
              ) : !loading && rankedSites.length === 0 ? (
                <>
                  <div
                    style={{
                      padding: "32px 16px",
                      textAlign: "center",
                      color: "var(--cs-muted)",
                    }}
                  >
                    <p style={{ margin: "0 0 12px", fontSize: "13px" }}>
                      真实云海气象数据暂不可用，请点击重试
                    </p>
                    <button
                      type="button"
                      className="cloudsea-refresh"
                      onClick={() => void (manualPublicWeather ? refreshPublicWeather() : fetchSnapshots(true))}
                      disabled={manualPublicWeather ? manualProgress !== null : cooling}
                      style={{ margin: "0 auto" }}
                    >
                      <RefreshCw size={14} /> 重新获取数据
                    </button>
                    {manualPublicWeather ? (
                      <p className="cloudsea-empty-refresh-hint">
                        {range === 0
                          ? "本地预览的手动更新只发布明日与后日批次；请切换到「明日」查看，或点「更新数据」拉取最新批次。"
                          : "所选日期暂无可用批次数据，可能尚未更新或已过期。点「更新数据」拉取最新批次，通常需要几分钟。"}
                      </p>
                    ) : null}
                  </div>
                  {/* Without a qualified batch the catalogue places and their
                      detail entry remain reachable; only the score is missing. */}
                  {CLOUD_SEA_SITES.map((site) => (
                    <button
                      type="button"
                      key={site.id}
                      className="cloudsea-card"
                      onClick={() => handleSelectSite(site.id)}
                    >
                      <span className="cloudsea-card-header">
                        <span className="cloudsea-card-title">
                          <span className="cloudsea-card-name">{site.name}</span>
                          <span className="cloudsea-card-sub">
                            {site.province} · 海拔 {site.altitude}m · {site.viewpoint}
                          </span>
                        </span>
                        <span className="cloudsea-card-score">
                          <span className="cloudsea-score-badge" data-level="unknown">—</span>
                          <small className="cloudsea-score-state">数据缺失</small>
                        </span>
                      </span>
                    </button>
                  ))}
                </>
              ) : !hasPublishedScore ? (
                <div className="cloudsea-empty-no-score">
                  当前时段暂无可发布的云海条件指数
                </div>
              ) : filteredRankedSites.length === 0 ? (
                <div className="cloudsea-empty-threshold">
                  暂无达到 ≥{scoreThreshold} 分的山峰
                </div>
              ) : (
                filteredRankedSites.map(({ site, window: windowScore }) => {
                  const isSelected = site.id === selectedSiteId;
                  const level = markerLevelFor(
                    windowScore.score,
                    windowScore.conditionLevel,
                  );
                  const isUnknown = level === "unknown";
                  const scoreColor = isUnknown
                    ? UNKNOWN_MARKER_COLOR
                    : LEVEL_TEXT_COLORS[level];
                  const badgeTone = positionBadgeTone(
                    windowScore.cloudPosition,
                  );

                  return (
                    <button
                      type="button"
                      key={site.id}
                      className={`cloudsea-card${isSelected ? " selected" : ""}`}
                      onClick={() => handleSelectSite(site.id)}
                    >
                      <span className="cloudsea-card-header">
                        <span className="cloudsea-card-title">
                          <span className="cloudsea-card-name">{site.name}</span>
                          <span className="cloudsea-card-sub">
                            {site.province} · 海拔 {site.altitude}m ·{" "}
                            {site.viewpoint}
                          </span>
                        </span>
                        <span className="cloudsea-card-score">
                          <span
                            className="cloudsea-score-badge"
                            data-level={level}
                            style={{ color: scoreColor }}
                            title={isUnknown ? "窗口数据不足" : "窗口平均条件指数，不是发生概率"}
                          >
                            {windowScore.conditionLabel ?? "—"}
                          </span>
                          {isUnknown ? (
                            <small className="cloudsea-score-state">数据不足</small>
                          ) : <small className="cloudsea-score-state">窗口平均</small>}
                          <span
                            className={`cloudsea-pos-badge ${badgeTone}`}
                          >
                            {windowScore.positionLabel}
                          </span>
                        </span>
                      </span>

                      <CloudSeaWindowEvidence window={windowScore} />

                      {windowScore.pressureStatus === "partial" ? (
                        <span className="cloudsea-card-evidence">
                          压力时次部分可用
                        </span>
                      ) : windowScore.pressureStatus === "unavailable" && windowScore.cloudPosition === "unknown" ? (
                        <span className="cloudsea-card-evidence">
                          垂直证据不足
                        </span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
            <details className="cloudsea-reference-details" data-testid="cloudsea-reference-details">
              <summary>指数口径与色阶</summary>
              <div className="cloudsea-legend">
                <span className="cloudsea-legend-title">
                  云海条件指数色阶 · 点位插值
                </span>
                <div className="cloudsea-legend-bar">
                  {LEVEL_LABELS.map((item) => (
                    <span
                      key={item.level}
                      className="cloudsea-legend-chip"
                    >
                      <span
                        className="cloudsea-legend-dot"
                        style={{ backgroundColor: LEVEL_COLORS[item.level] }}
                        aria-hidden="true"
                      />
                      {item.range}
                    </span>
                  ))}
                  <span className="cloudsea-legend-chip cloudsea-legend-unknown">
                    <span
                      className="cloudsea-legend-dot"
                      style={{ backgroundColor: UNKNOWN_MARKER_COLOR }}
                      aria-hidden="true"
                    />
                    数据不足
                  </span>
                </div>
                <p className="cloudsea-reference-note">
                  条件指数综合真实地面天气与 pressure-level 模式证据；云底、云顶和山顶关系不是探空或现场仪器实测，也不是实拍概率。缺失气压层数据时不推断垂直层位。
                </p>
              </div>
            </details>
          </aside>

          <MobileDataSheet
            title={selectedRanked?.site.name ?? (manualPublicWeather ? selectedSite?.name : null) ?? (pickedPoint ? `所点坐标 ${pickedPoint.latitude.toFixed(3)}, ${pickedPoint.longitude.toFixed(3)}` : "云海 · 选择山峰")}
            conclusion={mobileConclusion}
            bestTime={selectedWindow?.peakTime ? `最佳 ${selectedWindow.peakTime}${selectedWindow.peakScore != null ? ` · ${selectedWindow.peakScore}/100` : ""} · ${dateLabel(selectedContext?.dateKey ?? primaryDate)}` : `${phase === "morning" ? "晨间" : "傍晚"} · ${range === 3 ? "三日" : relativeRangeLabel(range, primaryDate, activeDates)}`}
            status={visibleDataNotice || (slowLoading && loading ? "读取时间较长 · 可重试" : "")}
            previewStatus={previewStatus}
            selectionKey={outlookIntent ? "outlook-" + outlookIntent : null}
            collapseToPeek
          >{(level) => <>
            {pickedPoint ? <section className="mobile-nearby-sites" aria-label="附近云海目录山峰">
              <p>所点坐标只用于找附近山峰；下列指数属于目录点位，不代表该坐标的预测。</p>
              {nearby.map(({ site, distanceKm }) => {
                const forecast = rankedSites.find((entry) => entry.site.id === site.id);
                return <button key={site.id} type="button" onClick={() => forecast ? handleSelectSite(site.id) : mapFocus.flyTo([site.latitude, site.longitude], 8)}>
                  <strong>{site.name}</strong><span>距所点约 {distanceKm.toFixed(0)} km · {forecast?.window.conditionLabel ?? "数据不足"}</span>
                </button>;
              })}
            </section> : null}
            {selectedWindow ? <CloudSeaWindowEvidence window={selectedWindow} /> : null}
            {selectedRanked && selectedWindow ? <div className="mobile-key-metrics">
              <span>最佳层位 <strong>{selectedWindow.positionLabel}</strong></span>
              <span>最佳时刻 <strong>{selectedWindow.peakTime ?? "—"}</strong></span>
              <span>湿度均值 <strong>{selectedWindow.humidity != null ? `${selectedWindow.humidity}%` : "—"}</strong></span>
              <span>风速均值 <strong>{selectedWindow.windSpeed != null ? `${selectedWindow.windSpeed}m/s` : "—"}</strong></span>
            </div> : null}
            {level === "full" && selectedRanked && selectedWindow ? <CloudSeaSiteDetail site={selectedRanked.site} window={selectedWindow} phase={phase} dateKey={selectedContext?.dateKey ?? selectedRanked.dateKey} onClose={() => setSelectedSiteId(null)} /> : null}
            {level === "full" ? <details className="mobile-sheet-explainer">
              <summary>数据口径与地图色阶</summary>
              <p>条件指数为窗口平均，不是发生概率；最佳时次分单列。云底、云顶和逆温由 {model.toUpperCase()} 压力层模式推导，不是现场实测。地图色面是目录点位指数插值，缺失数据不推断分数。</p>
              <p>{LEVEL_LABELS.map((entry) => entry.range).join(" · ")} · 数据不足</p>
            </details> : null}
            {!pickedPoint ? <div className="mobile-sheet-ranking" role="region" aria-label="云海山峰排行">
              <h3>{phase === "morning" ? "晨间" : "傍晚"}云海 · {range === 3 ? `三日最优 ${dateLabel(primaryDate)}—${dateLabel(activeDates[2])}` : relativeRangeLabel(range, primaryDate, activeDates)}</h3>
              {hasActiveSnapshot ? (
                <ScoreThresholdControl value={scoreThreshold} count={filteredRankedSites.length}
                  label="云海推荐门槛" testId="cloudsea-score-threshold" onChange={setScoreThreshold} />
              ) : null}
              {(level === "full" ? filteredRankedSites : filteredRankedSites.slice(0, 5)).map(({ site, window, dateKey }) => <button key={site.id} type="button" onClick={() => handleSelectSite(site.id)}>
                <span>{site.name}</span><strong>{range === 3 ? `${dateLabel(dateKey)} · ` : ""}{window.conditionLabel ?? "数据不足"}</strong>
              </button>)}
              {!filteredRankedSites.length ? (
                <div className="mobile-sheet-empty">
                  <p>{mobileRankingEmptyMessage}</p>
                  {(!loading && (!hasActiveSnapshot || !hasPublishedScore)) || (slowLoading && loading) ? (
                    <button
                      type="button"
                      className="cloudsea-refresh"
                      onClick={() => void (manualPublicWeather ? refreshPublicWeather() : fetchSnapshots(true))}
                      disabled={manualPublicWeather ? manualProgress !== null : cooling}
                    >
                      <RefreshCw size={14} /> {slowLoading && loading ? "重试读取" : "重新获取数据"}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div> : null}
          </>}</MobileDataSheet>

          {selectedRanked && !mobile ? (
            <ResponsiveTopicDetail
              label={`${selectedRanked.site.name}云海摄影详情`}
              className="cloudsea-detail-layer"
              onClose={() => setSelectedSiteId(null)}
            >
              <CloudSeaSiteDetail
                site={selectedRanked.site}
                window={selectedWindow ?? selectedRanked.window}
                phase={phase}
                dateKey={selectedContext?.dateKey ?? selectedRanked.dateKey}
                onClose={() => setSelectedSiteId(null)}
              />
            </ResponsiveTopicDetail>
          ) : selectedSite && !mobile ? <aside className="cloudsea-site-detail cloudsea-detail-pending" aria-label={`${selectedSite.name}云海摄影详情`}>
            <button type="button" data-detail-close onClick={() => setSelectedSiteId(null)}>关闭详情</button>
            <h2>{selectedSite.name}</h2>
            <p role="status">{loading ? "正在读取该点位云海快照，条件指数尚未确认。" : "该点位暂无可用云海快照，条件指数未知。"}</p>
          </aside> : null}
        </main>
      </div>
      <SnapshotSourceDisclosure snapshot={selectedContext?.snapshot ?? snapshots[primaryDate]} siteId={selectedSiteId} />
    </div>
  );
}
