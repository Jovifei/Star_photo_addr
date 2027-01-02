"use client";
import dynamic from "next/dynamic";
import BasemapPreview from "@/components/BasemapPreview";
import { settleTopicDates, TopicCooldownError, weatherLimitLabel } from "@/lib/topicRequestPolicy";
import { manualFireAge, requestManualWeather, readFireglowPair, useManualOwner, watchManualDay, type ManualProgress } from "@/lib/manualPublicWeather";
import { DEFAULT_FORECAST_MODEL } from "@/lib/forecastPolicy";
import { useTopicContext, usePublishTopicContext } from "@/hooks/useTopicContext";
import SnapshotSourceDisclosure from "@/components/SnapshotSourceDisclosure";
import type { ReactNode } from "react";
import MobileDataSheet from "@/components/MobileDataSheet";
import TopicMapSearch from "@/components/TopicMapSearch";
import { useMobilePanelViewport } from "@/hooks/useMobilePanelViewport";
import { nearbyDirectorySites, type Coordinate } from "@/lib/nearbyDirectorySites";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sunrise, Sunset, Flame, RefreshCw } from "lucide-react";
import { createMapViewFocus } from "@/lib/mapViewFocus";
import ProductHeader from "@/components/ProductHeader";
import NavTabs from "@/components/NavTabs";
import { GalleryButton } from "@/components/ForecastGallery";
import type { ObservingSite } from "@/lib/types";
import type { FireGlowProbabilityLevel, FireGlowSnapshot, FireGlowWindowScore } from "@/lib/fireglow";
import { FIRE_GLOW_FRESH_MS, FIRE_GLOW_RENEW_MS, fireGlowSourceAgeMs, fireGlowBatchDegraded, fireGlowSiteQuality, fireGlowSourceTimeAgeMs } from "@/lib/fireglowQuality";
import { countFireGlowDataSites, fireGlowWindowLabel, fireGlowWindowStatus, hasFireGlowWindowData } from "@/lib/fireglowWindowStatus";
import { markerLevelFor } from "@/lib/markerStatus";
import { filterByScoreThreshold } from "@/lib/scoreThreshold";
import { formatCalendarDate, formatCompactCalendarDate } from "@/lib/nighttime";
import ScoreThresholdControl from "@/components/ScoreThresholdControl";
import { useComparisonCandidateIds } from "@/hooks/useComparisonCandidateIds";
import ResponsiveTopicDetail from "@/components/ResponsiveTopicDetail";

const FireglowSiteDetail = dynamic(() => import("./FireglowSiteDetail"), {
  loading: () => <p role="status">正在加载点位详情…</p>,
});

const FireglowMap = dynamic(() => import("./FireglowMap"), { ssr: false });

type Phase = "evening" | "morning";
/** today-0 / +1 / +2 / 三日总览 */
type RangeMode = 0 | 1 | 2 | 3;
const OUTLOOK_DAYS = [{ offset: 1, label: "明日" }, { offset: 2, label: "后日" }] as const;
const OUTLOOK_SOURCE_TIME = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

type OutlookScore = {
  id: string;
  name: string;
  score: number;
  meanScore: number | null;
  peakTime: string | null;
  sourceTime: string;
};

function earliestSource(points: OutlookScore[]) {
  const times = points.map(point => Date.parse(point.sourceTime));
  return times.length && times.every(Number.isFinite)
    ? OUTLOOK_SOURCE_TIME.format(Math.min(...times)) : null;
}

function OutlookMetrics({ point }: { point: OutlookScore }) {
  return <span className="fireglow-outlook-metrics">
    <span>窗口均分 {point.meanScore === null ? "—" : point.meanScore + " 分"}</span>
    <span>峰值分 {point.score} 分</span>
    <span>最佳时刻 {point.peakTime ?? "—"}</span>
  </span>;
}

function outlookScores(
  sites: ObservingSite[],
  snapshot: FireGlowSnapshot | null | undefined,
  phase: Phase,
  date: string,
  model: FireGlowSnapshot["model"],
  error: string | undefined,
  now: number,
  reference: boolean,
) {
  const scores: OutlookScore[] = [];
  let hasOlderData = false;
  let oldestRetained: string | undefined;
  for (const site of sites) {
    const window = snapshot?.sites[site.id]?.[phase];
    if (window?.score == null || fireGlowWindowStatus(window) !== "scored") continue;
    const quality = fireGlowSiteQuality(snapshot, date, site.id, phase, model, error, now);
    const source = snapshot?.provenance?.sourcesBySite[site.id]?.[0];
    const sourceTime = source?.sourceFetchedAt;
    if (quality.state !== "fresh") {
      const older = ["expired", "stale", "refresh-failed"].includes(quality.state);
      hasOlderData ||= older;
      if (older && sourceTime && source.provider === "Open-Meteo" && source.model === model &&
        source.dataset === "surface" && Number.isFinite(fireGlowSourceTimeAgeMs(sourceTime, now)) &&
        (!oldestRetained || Date.parse(sourceTime) < Date.parse(oldestRetained))) oldestRetained = sourceTime;
      if (!reference || quality.state !== "expired") continue;
    }
    if (!sourceTime) continue;
    const mean = "meanScore" in window ? window.meanScore : null;
    const meanScore = typeof mean === "number" && Number.isFinite(mean) && mean >= 0 && mean <= 100 ? mean : null;
    scores.push({ id: site.id, name: site.name, score: window.score, meanScore, peakTime: window.peakTime, sourceTime });
  }
  return { scores, hasOlderData, oldestRetained };
}

function highestOutlookScore(scores: OutlookScore[]) {
  return scores.reduce<OutlookScore | null>((best, score) => !best || score.score > best.score ? score : best, null);
}

const LEVEL_COLORS: Record<FireGlowProbabilityLevel, string> = {
  p20: "#5f7078",
  p40: "#5da46b",
  p60: "#d4b273",
  p80: "#e08a3f",
  p88: "#e07a2f",
  p95: "#c45c1e",
  p100: "#a84814",
};
const UNKNOWN_MARKER_COLOR = "#6f7880";
function todayKey(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dateLabel(date: string): string {
  return formatCalendarDate(date);
}

function rangeOptionLabel(option: (typeof RANGE_OPTIONS)[number], baseDate: string): ReactNode {
  const selectedDate = shiftDate(baseDate, option.value === 3 ? 0 : option.value);
  const compactDate = (date: string) => date.slice(5).split("-").map(Number).join(".");
  const dateText = option.value === 3
    ? `${compactDate(baseDate)}–${compactDate(shiftDate(baseDate, 2))}`
    : compactDate(selectedDate);
  return <><span>{option.label}</span><small title={formatCompactCalendarDate(selectedDate)}>{dateText}</small></>;
}

function hasUsableFireGlowData(snapshot: FireGlowSnapshot): boolean {
  return countFireGlowDataSites(snapshot) > 0;
}

const RANGE_OPTIONS: Array<{ value: RangeMode; label: string; hint: string }> = [
  { value: 0, label: "今日", hint: "今晚 / 今晨窗口" },
  { value: 1, label: "明日", hint: "明天窗口" },
  { value: 2, label: "后日", hint: "后天窗口" },
  { value: 3, label: "三日总览", hint: "今日 + 明日 + 后日 的逐日对比，排名取三日最佳" },
];

export interface RankedSite {
  id: string;
  name: string;
  province: string;
  latitude: number;
  longitude: number;
  altitude: number | null;
  window: FireGlowWindowScore;
  days?: Array<{
    date: string;
    score: number | null;
    level: FireGlowProbabilityLevel | "unknown" | null;
  }>;
}

export default function FireglowApp({ initialSearch, initialDate, initialDirectory, levelLabels, unknownBandLabel }: {
  initialSearch: string;
  initialDate: string;
  initialDirectory: ObservingSite[];
  levelLabels: Array<{ level: FireGlowProbabilityLevel; range: string }>;
  unknownBandLabel: string;
}) {
  const [directory, setDirectory] = useState<ObservingSite[] | null>(null);
  const [directoryError, setDirectoryError] = useState(false);
  const [directoryAttempt, setDirectoryAttempt] = useState(0);
  const catalogue = directory ?? initialDirectory;
  const unknownWindow = useMemo<FireGlowWindowScore>(() => ({
    score: null, band: "unknown", bandLabel: unknownBandLabel, probabilityLabel: null,
    probabilityLevel: null, vividness: null, momentLabel: null, peakTime: null,
    deckCloud: null, lowCloud: null, midCloud: null, highCloud: null, visibilityKm: null,
    sunAltitude: null, goldenTime: null, blueTime: null, astroTime: null, reason: "暂无数据",
  }), [unknownBandLabel]);
  const [basemapReady, setBasemapReady] = useState(false);
  const [baseDate, setBaseDate] = useState(initialDate);
  const topicContext = useTopicContext(catalogue, "observing", baseDate, initialSearch);
  const fullPreview = process.env.NEXT_PUBLIC_STARPHOTO_MANUAL_PUBLIC_WEATHER === "1" &&
    process.env.NEXT_PUBLIC_STARPHOTO_FULL_FIREGLOW === "1";
  const model = topicContext.incoming.model ?? (fullPreview ? "gfs" : DEFAULT_FORECAST_MODEL);
  const manual = fullPreview && model === "gfs";
  const canCollect = useManualOwner(manual);
  const [progress, setProgress] = useState<ManualProgress | null>(null);
  const [manualNotice, setManualNotice] = useState("");
  const manualRef = useRef<AbortController | null>(null);
  useEffect(() => () => manualRef.current?.abort(), []);
  const [rangeMode, setRangeMode] = useState<RangeMode>(
    manual && !topicContext.incoming.night && !topicContext.incoming.forecastTime ? 1 : topicContext.initialRange,
  );
  const [phase, setPhase] = useState<Phase>(topicContext.incoming.phase ?? "evening");
  const [rawSnapshots, setSnapshots] = useState<Record<string, FireGlowSnapshot | null>>({});
  const [cachedOutlook, setCachedOutlook] = useState<Record<string, FireGlowSnapshot | null>>({});
  const [dateErrors, setDateErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [requestKey, setRequestKey] = useState("");
  const [initialMapView] = useState(() => {
    const point = topicContext.transfer?.site ?? topicContext.incoming.identity;
    return point ? { latitude: point.latitude, longitude: point.longitude, zoom: 8 }
      : { latitude: 35.5, longitude: 104.5, zoom: 4 };
  });
  const [mapFocus] = useState(createMapViewFocus);
  const [selectedId, setSelectedId] = useState<string | null>(topicContext.transfer?.site?.id ?? null);
  const [pickedPoint, setPickedPoint] = useState<Coordinate | null>(topicContext.incoming.identity && !topicContext.transfer?.site ? { latitude: topicContext.incoming.identity.latitude, longitude: topicContext.incoming.identity.longitude } : null);
  const mobile = useMobilePanelViewport();
  const [scoreThreshold, setScoreThreshold] = useState(0);
  const [comparisonSelection, setComparisonSelection] = useState<[string, string]>(["", ""]);
  const preferredIds = useComparisonCandidateIds();
  const [qualityNow, setQualityNow] = useState<number | null>(null);
  const manualAge = manual ? manualFireAge(rawSnapshots, qualityNow ?? 0) : "fresh";
  const reference = manualAge === "reference";
  const snapshots = useMemo<Record<string, FireGlowSnapshot | null>>(
    () => manualAge === "unavailable" ? {} : rawSnapshots, [manualAge, rawSnapshots]);
  const loadTokenRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void import("@/lib/observingSitePresentation").then(({ OBSERVING_SITES }) => {
      if (active) { setDirectory(OBSERVING_SITES); setDirectoryError(false); }
    }).catch(() => { if (active) setDirectoryError(true); });
    return () => { active = false; };
  }, [directoryAttempt]);

  useEffect(() => {
    if (manual) return watchManualDay(baseDate, date => {
      controllerRef.current?.abort();
      setSnapshots({});
      setDateErrors({});
      setManualNotice("");
      setBaseDate(date);
    });
    const updateDate = () => setBaseDate(todayKey());
    updateDate();
    const timer = window.setInterval(updateDate, 60_000);
    return () => window.clearInterval(timer);
  }, [baseDate, manual]);
  const activeDates = useMemo(
    () => (rangeMode === 3 ? [0, 1, 2].map((offset) => shiftDate(baseDate, offset)) : [shiftDate(baseDate, rangeMode)]),
    [baseDate, rangeMode],
  );

  const outlookDates = useMemo(() => OUTLOOK_DAYS.map((day) => shiftDate(baseDate, day.offset)), [baseDate]);

  const refreshPublic = async () => {
    if (!canCollect) {
      setManualNotice("本机备源 · 只读预览，采集新预报请使用电脑授权页。");
      load(activeDates);
      return;
    }
    if (manualRef.current) return;
    const controller = new AbortController();
    manualRef.current = controller;
    setManualNotice("");
    setProgress({ doneHours: 0, totalHours: 0 });
    try {
      const { id, requiredDates } = await requestManualWeather(controller.signal, setProgress);
      const pair = await readFireglowPair(requiredDates, controller.signal, id);
      if (controller.signal.aborted) return;
      controllerRef.current?.abort();
      setSnapshots(pair);
      setDateErrors({});
      setStatus("ready");
      setError("");
      setManualNotice("天气数据已更新");
    } catch (reason) {
      if (!controller.signal.aborted) setManualNotice(reason instanceof Error && !(reason instanceof TypeError)
        ? reason.message : "天气更新失败，已保留现有批次");
    } finally {
      manualRef.current = null;
      if (!controller.signal.aborted) setProgress(null);
    }
  };

  const renewAfter = useRef(0);
  const load = useCallback(
    (dates: string[], { force = false, renewFor }: { force?: boolean; renewFor?: string } = {}) => {
      const token = loadTokenRef.current + 1;
      loadTokenRef.current = token;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      queueMicrotask(() => {
        if (controller.signal.aborted || loadTokenRef.current !== token) return;
        setRequestKey(renewFor ?? dates.join("|"));
        if (!renewFor) setStatus("loading");
        setError("");
        if (!renewFor) setDateErrors((current) => {
          const next = { ...current };
          dates.forEach((date) => delete next[date]);
          return next;
        });
        if (manual) {
          void readFireglowPair(outlookDates, controller.signal).then(pair => {
            if (controller.signal.aborted) return;
            setSnapshots(pair);
            setDateErrors({});
            setStatus("ready");
          }).catch(reason => {
            if (controller.signal.aborted) return;
            const message = reason instanceof Error ? reason.message : "火烧云快照不可用";
            setSnapshots({});
            setDateErrors(Object.fromEntries(outlookDates.map(date => [date, message])));
            setError(message);
            setStatus("error");
          });
          return;
        }
        settleTopicDates(dates, (date) =>
            fetch(
              `/api/fireglow/snapshot?date=${date}&model=${model}${force ? "&refresh=1" : ""}`,
              { signal: controller.signal, cache: "no-store" },
            ).then(async (response) => {
              const payload = await response.json().catch(() => null);
              const retryAfter = response.headers.get("Retry-After");
              const label = weatherLimitLabel(response.headers);
              if (retryAfter && !controller.signal.aborted) {
                const deadline = Number.isFinite(Number(retryAfter))
                  ? Date.now() + Number(retryAfter) * 1000 : Date.parse(retryAfter);
                if (Number.isFinite(deadline)) renewAfter.current = Math.max(renewAfter.current, deadline);
              }
              const cooldown = response.status === 429 || retryAfter !== null || response.headers.has("X-Weather-Limit")
                ? new TopicCooldownError(label ?? payload?.error ?? "天气供应商冷却中，请稍后重试", retryAfter) : null;
              try {
                if (!response.ok || !payload?.sites) throw new Error(label ?? payload?.error ?? "火烧云快照不可用");
                if (!hasUsableFireGlowData(payload)) throw new Error("上游未返回有效火烧云评分，请点击刷新重试");
                if (payload.date !== date || payload.model !== model) throw new Error("快照日期或模型与请求不一致，请重试");
                // Retain the current valid payload and its original source/stale
                // facts. The transport cooldown only stops subsequent dates.
                return { snapshot: payload as FireGlowSnapshot, cooldown };
              } catch (error) {
                if (cooldown) throw new TopicCooldownError(error instanceof Error ? error.message : cooldown.message, retryAfter);
                throw error;
              }
            }),
          (result) => result.cooldown,
        )
          .then(results => results.map(result => result.status === "fulfilled"
            ? { status: "fulfilled" as const, value: result.value.snapshot, limit: result.value.cooldown?.message } : result))
          .then((results) => {
            if (controller.signal.aborted || loadTokenRef.current !== token) return;
            setDateErrors((current) => {
              const next = { ...current };
              results.forEach((result, index) => {
                const date = dates[index];
                if (!date) return;
                if (renewFor && (result.status === "rejected" || result.value.stale)) {
                  // Display the transport error separately; source expiry still withdraws old scores.
                  return;
                }
                if (result.status === "fulfilled") {
                  delete next[date];
                } else {
                  next[date] = result.reason instanceof Error
                    ? result.reason.message
                    : "快照请求失败";
                }
              });
              return next;
            });
            setSnapshots((current) => {
              const next = { ...current };
              results.forEach((result, index) => {
                const date = dates[index];
                if (renewFor && next[date] && (result.status === "rejected" || result.value.stale) &&
                    fireGlowSourceAgeMs(next[date]?.provenance) < FIRE_GLOW_FRESH_MS) return;
                if (result.status === "fulfilled") next[date] = result.value;
                else if (next[date]) next[date] = {
                  ...next[date]!, stale: true,
                  refreshError: result.reason instanceof Error ? result.reason.message : "刷新失败",
                };
              });
              return next;
            });
            setStatus(results.some((result) => result.status === "rejected") ? "error" : "ready");
            setError(results.flatMap((result, index) => {
              const message = result.status === "rejected"
                ? (result.reason instanceof Error ? result.reason.message : "快照请求失败")
                : [...new Set([result.limit, result.value.refreshError].filter(Boolean))].join("，") ||
                  (result.value.stale ? "部分来源或快照状态已降级" : "");
              return message ? [`${dateLabel(dates[index])}：${message}`] : [];
            }).join(" "));
          })
          .catch((requestError) => {
            if (requestError?.name === "AbortError" || loadTokenRef.current !== token) return;
            setStatus("error");
            setError(requestError instanceof Error ? requestError.message : "火烧云快照不可用");
          });
      });
      return () => controller.abort();
    },
    [manual, model, outlookDates],
  );

  useEffect(() => {
    const cleanup = load(activeDates);
    return cleanup;
  }, [activeDates, load]);

  useEffect(() => {
    if (manual) return;
    const controller = new AbortController();
    // Initial background summaries must not start another forecast batch.
    void Promise.all(outlookDates.map(async (date) => {
      let snapshot: FireGlowSnapshot | null = null;
      try {
        const response = await fetch(
          `/api/fireglow/snapshot?date=${date}&model=${model}&cache_only=1`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (response.ok) {
          const value = await response.json() as FireGlowSnapshot;
          if (value?.date === date && value.model === model && value.sites && hasUsableFireGlowData(value)) snapshot = value;
        }
      } catch {
        // A cache miss or transport error cannot stand in for a forecast.
      }
      return [`${model}|${date}`, snapshot] as const;
    })).then((entries) => {
      if (!controller.signal.aborted) setCachedOutlook(Object.fromEntries(entries));
    });
    return () => controller.abort();
  }, [manual, model, outlookDates]);

  // Re-evaluate at the first source expiry, including while a tab stays open.
  // Periodic and visibility checks also handle browser suspension/clock changes.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const now = Date.now();
      setQualityNow(now);
      const expiries = [...Object.values(rawSnapshots), ...Object.values(cachedOutlook)].flatMap((snapshot) =>
        Object.values(snapshot?.provenance?.sourcesBySite ?? {}).flatMap((group) => Array.isArray(group) ? group : [])
          .flatMap((source) => [FIRE_GLOW_FRESH_MS, 6 * 3600_000].map(ms => Date.parse(source?.sourceFetchedAt ?? "") + ms + 1))
          .filter((expiry) => Number.isFinite(expiry) && expiry > now),
      );
      timer = setTimeout(tick, Math.min(60_000, ...(expiries.map((expiry) => expiry - now))));
    };
    timer = setTimeout(tick, 0);
    document.addEventListener("visibilitychange", tick);
    return () => { clearTimeout(timer); document.removeEventListener("visibilitychange", tick); };
  }, [cachedOutlook, rawSnapshots]);

  // A visible hosted page renews the shared four-day input before expiry.
  // Never turn an idle tab, empty cache or manual GFS session into a polling job.
  useEffect(() => {
    if (manual || !qualityNow || document.hidden || status === "loading" ||
        qualityNow < renewAfter.current || requestKey !== activeDates.join("|")) return;
    const dates = [...new Set([...activeDates, ...outlookDates])];
    const due = dates.some(date => {
      const current = rawSnapshots[date]?.model === model ? rawSnapshots[date] : cachedOutlook[model + "|" + date];
      const age = fireGlowSourceAgeMs(current?.provenance, qualityNow);
      return Number.isFinite(age) && age >= FIRE_GLOW_RENEW_MS;
    });
    if (!due) return;
    renewAfter.current = qualityNow + 3 * 60_000;
    load(dates, { renewFor: requestKey });
  }, [activeDates, cachedOutlook, load, manual, model, outlookDates, qualityNow, rawSnapshots, requestKey, status]);

  const ranked = useMemo<RankedSite[]>(() => {
    if (!directory || !activeDates.some((date) => snapshots[date])) return [];
    return directory.map((site) => {
      const windows = activeDates.map(
        (date) => snapshots[date]?.sites[site.id]?.[phase] ?? unknownWindow,
      );
      const scored = windows.filter((window) => fireGlowWindowStatus(window) === "scored");
      const best = scored.length
        ? scored.reduce((top, window) => ((window.score ?? 0) > (top.score ?? 0) ? window : top))
        : windows.find(hasFireGlowWindowData) ?? windows[0] ?? unknownWindow;
      return {
        id: site.id,
        name: site.name,
        province: site.province,
        latitude: site.latitude,
        longitude: site.longitude,
        altitude: site.altitude,
        window: best,
        days: rangeMode === 3
          ? activeDates.map((date, index) => ({
              date,
              score: windows[index].score,
              level: markerLevelFor(
                windows[index].score,
                windows[index].probabilityLevel,
              ),
            }))
          : undefined,
      };
    }).sort((left, right) => (right.window.score ?? -1) - (left.window.score ?? -1));
  }, [activeDates, directory, phase, rangeMode, snapshots, unknownWindow]);

  const filteredRanked = useMemo(
    () => filterByScoreThreshold(ranked, scoreThreshold, (site) => site.window.score),
    [ranked, scoreThreshold],
  );
  const selectedSite = ranked.find((site) => site.id === selectedId) ?? null;
  const nearby = useMemo(
    () => pickedPoint ? nearbyDirectorySites(pickedPoint, directory ?? []) : [],
    [directory, pickedPoint],
  );
  const selectedDateKey = useMemo(() => {
    if (!selectedSite) return activeDates[0] ?? baseDate;
    return activeDates.find(
      (date) => snapshots[date]?.sites[selectedSite.id]?.[phase] === selectedSite.window,
    ) ?? activeDates[0] ?? baseDate;
  }, [activeDates, baseDate, phase, selectedSite, snapshots]);
  const visibleStatus = !directory && !directoryError ? "loading" : requestKey === activeDates.join("|") ? status : "loading";
  const visibleError = requestKey === activeDates.join("|") ? error : "";
  const now = qualityNow ?? 0;
  const outlook = useMemo(() => {
    const days = OUTLOOK_DAYS.map((day, index) => {
      const date = outlookDates[index];
      const retained = cachedOutlook[`${model}|${date}`];
      const loaded = snapshots[date]?.model === model ? snapshots[date] : undefined;
      const snapshot = loaded ?? retained;
      const { scores, hasOlderData, oldestRetained } = outlookScores(directory ?? [], snapshot, phase, date, model, dateErrors[date], now, reference);
      const eligible = filterByScoreThreshold(scores, scoreThreshold).sort((a, b) => b.score - a.score);
      return {
        ...day, date, snapshot, eligible, validCount: snapshot ? scores.length : null,
        surfaceCount: snapshot ? Object.values(snapshot.sites).filter((site) => hasFireGlowWindowData(site?.[phase])).length : null,
        pending: (!directory && !directoryError) || (visibleStatus === "loading" && activeDates.includes(date))
          || (!manual && !snapshot && retained === undefined && !dateErrors[date]),
        hasOlderData, oldestRetained,
      };
    });
    const nextDayIds = new Set(days[1].eligible.map((entry) => entry.id));
    const common = days.some((day) => day.pending) ? [] : days[0].eligible.filter((entry) => nextDayIds.has(entry.id));
    const commonIds = new Set(common.map(({ id }) => id));
    const commonAfter = highestOutlookScore(days[1].eligible.filter((entry) => commonIds.has(entry.id)));
    const delta = common[0] && commonAfter ? commonAfter.score - common[0].score : null;
    return { days, common, delta };
  }, [activeDates, cachedOutlook, dateErrors, directory, directoryError, manual, model, now, outlookDates, phase, reference, scoreThreshold, snapshots, visibleStatus]);
  const activeSnapshotsHaveUsableData = activeDates.some((date) => {
    const snapshot = snapshots[date];
    return snapshot ? hasUsableFireGlowData(snapshot) : false;
  });
  const activeDataDegraded = activeSnapshotsHaveUsableData && (
    activeDates.some(
      (date) => snapshots[date] ? fireGlowBatchDegraded(snapshots[date]!, now) : false,
    ) || activeDates.some((date) => Boolean(dateErrors[date]))
  );
  const dataQualityNotice = activeDataDegraded
    ? "数据已降级：部分地点或日期的来源或快照状态异常；地图与排行仅供参考，禁止作为新鲜推荐"
    : "";
  const selectedQuality = selectedSite
    ? fireGlowSiteQuality(snapshots[selectedDateKey], selectedDateKey, selectedSite.id, phase, model, dateErrors[selectedDateKey], now)
    : null;
  const comparisonNotice = rangeMode === 3 && selectedSite && visibleStatus !== "loading" && activeDates.some((date) =>
    date !== selectedDateKey && !["fresh", "excluded", "no-window"].includes(fireGlowSiteQuality(snapshots[date], date, selectedSite.id, phase, model, dateErrors[date], now).state),
  ) ? "三日比较不完整：该地点部分日期的数据不可用或已降级。" : "";
  const selectedNotice = [selectedQuality?.notice, comparisonNotice].filter(Boolean).join(" ");

  const focusSite = useCallback((site: Pick<RankedSite, "id" | "latitude" | "longitude">) => {
    setPickedPoint(null);
    setSelectedId(site.id);
    mapFocus.flyTo([site.latitude, site.longitude], zoom => Math.max(6, zoom), { duration: 0.6 });
  }, [mapFocus]);

  const hasUsableData = ranked.some((site) => hasFireGlowWindowData(site.window));
  const hasUsablePhaseData = activeDates.some((date) =>
    Object.values(snapshots[date]?.sites ?? {}).some(
      (site) => hasFireGlowWindowData(site[phase]),
    ),
  );
  const hasActiveSnapshot = activeDates.some((date) => Boolean(snapshots[date]));
  const phaseUnavailableNotice =
    !directoryError && visibleStatus !== "loading" && hasActiveSnapshot && !hasUsablePhaseData
      ? `当前${phase === "evening" ? "晚霞" : "朝霞"}时段暂无有效评分；请切换晨昏时段或刷新数据。`
      : "";
  const mobileConclusion =
    directoryError
      ? "点位目录加载失败"
      : visibleStatus === "loading"
      ? "正在读取所选日期的火烧云数据…"
      : visibleStatus === "error" && !hasUsableData
        ? "数据不可用 · 请刷新重试"
        : phaseUnavailableNotice
            ? `当前${phase === "evening" ? "晚霞" : "朝霞"}数据不足`
            : selectedSite
              ? selectedQuality?.state === "expired" ? "旧数据 · 不作推荐"
                : selectedQuality?.state === "stale" ? "来源已降级 · 不作推荐"
                : selectedQuality?.state === "refresh-failed" ? "刷新失败 · 不作推荐"
                  : selectedQuality?.state === "unknown" ? "来源待核验 · 不作推荐"
                    : selectedQuality?.state === "excluded" ? "降水条件排除"
                      : selectedQuality?.state === "no-window" ? "无晨昏窗口"
                        : selectedQuality?.state === "insufficient" ? "条件数据不足"
                          : selectedSite.window.probabilityLabel ? `条件指数 ${selectedSite.window.probabilityLabel}` : fireGlowWindowLabel(selectedSite.window)
              : pickedPoint
                ? "查看附近目录点位"
                : dataQualityNotice ? "部分数据已降级" : "点地图查看点位";
  const mobileRankingEmptyMessage =
    directoryError
      ? "点位目录加载失败，请重试加载目录"
      : visibleStatus === "loading"
      ? "正在读取所选日期的数据…"
      : visibleStatus === "error" && !hasUsableData
        ? "暂无有效火烧云数据，请刷新重试"
        : phaseUnavailableNotice
          ? phaseUnavailableNotice
          : hasUsablePhaseData
            ? `暂无达到 ≥${scoreThreshold} 分的地点；未评分原因可在地图点位中查看`
            : visibleError || "当前无可显示的点位评分";

  usePublishTopicContext("/fireglow", catalogue, "observing", selectedId, pickedPoint, selectedDateKey, phase, topicContext.incoming, topicContext.preservedDate, model);

  const changeRange = (range: RangeMode) => {
    topicContext.acceptDate();
    setRangeMode(range);
  };


  const available = outlook.common.filter(({ id }) => !comparisonSelection.includes(id));
  const automatic = [...available.filter(({ id }) => preferredIds.has(id)), ...available.filter(({ id }) => !preferredIds.has(id))];
  const comparisonSites = comparisonSelection.map((id, index) => {
    const resolvedId = id || automatic[index === 1 && !comparisonSelection[0] ? 1 : 0]?.id;
    return catalogue.find((site) => site.id === resolvedId);
  });

  function comparisonReason(day: (typeof outlook.days)[number], id: string) {
    if (day.pending) return "读取中";
    if (!day.snapshot) return "快照暂缺";
    const quality = fireGlowSiteQuality(day.snapshot, day.date, id, phase, model, dateErrors[day.date], now);
    switch (quality.state) {
      case "fresh": return "低于 " + scoreThreshold + " 分门槛";
      case "expired": return "原始来源已过期";
      case "stale": return "旧数据，仅供参考";
      case "refresh-failed": return "该日刷新失败";
      case "excluded": return "降水条件排除";
      case "no-window": return "无晨昏窗口";
      case "unknown": return "来源或模型待核";
      case "insufficient": return "当前时段无有效评分";
    }
  }

  const outlookPanel = (
    <section className="fireglow-outlook" aria-label="火烧云明后日比较">
      <div className="fireglow-outlook-head">
        <strong>{phase === "evening" ? "晚霞" : "朝霞"} · 明后日</strong>
        <span>
          {reference ? "历史评分 · 仅供参考" : outlook.delta === null
            ? "共同点位最高分差 —"
            : "共同 " + outlook.common.length + " 点 · 最高分后日较明日 " + (outlook.delta > 0 ? "+" : "") + outlook.delta + " 分"}
        </span>
      </div>
      <div className="fireglow-outlook-days">
        {outlook.days.map((day) => {
          const top = day.pending || reference ? [] : day.eligible.slice(0, 2);
          const best = top[0];
          const tied = best ? day.eligible.filter((entry) => entry.score === best.score).length : 0;
          const firstSource = earliestSource(top);
          const state = directoryError ? "点位目录不可用" : day.pending ? "读取中" : day.hasOlderData ? "存在旧数据"
            : day.validCount === null ? "快照暂缺"
            : !day.validCount ? "当前时段无有效评分"
            : !best ? "无达门槛点位" : "";
          return (
            <button key={day.date} type="button" className="fireglow-outlook-day" aria-pressed={rangeMode === day.offset}
              onClick={() => changeRange(day.offset)}>
              <span className="fireglow-outlook-date"><strong>{day.label}</strong> {formatCompactCalendarDate(day.date)}</span>
              {top.map((entry) => <span key={entry.id} className="fireglow-outlook-copy">
                <strong>{entry.name}</strong>
                <OutlookMetrics point={entry} />
              </span>)}
              {tied > 1 ? <small>{tied} 点并列首位</small> : null}
              <small>
                {model.toUpperCase()} · {reference ? "历史评分" : "有效"} {day.pending ? "—" : day.validCount ?? "—"}
                {" · 地面时段资料 "}{day.pending ? "—" : day.surfaceCount ?? "—"}/{directory?.length ?? "—"}
                {firstSource ? " · " + firstSource + " 采集" : ""}
                {state ? " · " + state : ""}
                {day.oldestRetained ? " · 旧数据采集 " + OUTLOOK_SOURCE_TIME.format(new Date(day.oldestRetained)) : ""}
              </small>
            </button>
          );
        })}
      </div>
      <div className="fireglow-outlook-comparison">
        <div className="fireglow-outlook-head">
          <strong>同一地点两日对比</strong>
          <span aria-live="polite">{!directory || outlook.days.some((day) => day.pending || !day.snapshot)
            ? "有效共同地点待核" : (reference ? "历史可比地点 " : "有效共同地点 ") + outlook.common.length + " 个"}</span>
        </div>
        {comparisonSites.some(Boolean) ? <>
          <div className="fireglow-outlook-selectors">
            {comparisonSelection.map((id, index) => {
              const selected = comparisonSites[index];
              const options = outlook.common.filter((site) => site.id !== comparisonSites[1 - index]?.id);
              return <label key={index}>
                第 {index + 1} 个对照地点
                <select value={id} onChange={(event) => {
                  const next = event.currentTarget.value;
                  setComparisonSelection((current) => index === 0 ? [next, current[1]] : [current[0], next]);
                }}>
                  <option value="">{!id && selected ? "自动 · " + selected.name : "自动选取"}</option>
                  {id && selected && !options.some((site) => site.id === id) ? <option value={id}>{selected.name}</option> : null}
                  {options.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
                </select>
              </label>;
            })}
          </div>
          <table className="fireglow-outlook-table" aria-label="同一地点两日对比">
            <thead><tr><th scope="col">地点</th>
              {outlook.days.map((day) => <th key={day.date} scope="col">{day.label} {formatCompactCalendarDate(day.date)}</th>)}
            </tr></thead>
            <tbody>{comparisonSites.map((site) => site ? (
              <tr key={site.id}><th scope="row">{site.name}</th>
                {outlook.days.map((day) => {
                  const point = !day.pending && day.eligible.find((entry) => entry.id === site.id);
                  return <td key={day.date}>{point ? (
                    <button type="button" aria-label={"查看 " + site.name + " " + day.date + " 详情"}
                      onClick={() => { changeRange(day.offset); focusSite(site); }}>
                      <OutlookMetrics point={point} />
                    </button>
                  ) : <span>— {comparisonReason(day, site.id)}</span>}</td>;
                })}
              </tr>
            ) : null)}</tbody>
          </table>
        </> : <p className="fireglow-outlook-empty">
          {outlook.days.some((day) => day.pending) ? "等待两日预报" : "两日暂无同时满足来源与门槛的地点"}
        </p>}
      </div>
    </section>
  );


  return (
    <div className="fireglow-root app-shell">
      <TopicMapSearch sites={directory ?? initialDirectory} directoryLoading={!directory && !directoryError}
        onSite={(site) => {
          const forecast = ranked.find((entry) => entry.id === site.id);
          if (forecast) focusSite(forecast);
          else { setSelectedId(site.id); setPickedPoint(null); mapFocus.flyTo([site.latitude, site.longitude], 8); }
        }}
        onCoordinate={(point) => { setSelectedId(null); setPickedPoint(point); mapFocus.flyTo([point.latitude, point.longitude], 8); }} />
      <ProductHeader
        mark={<Flame size={18} aria-hidden="true" />}
        markClassName="fireglow-mark"
        eyebrow="逐霞"
        title="火烧云条件地图"
      >
        <div className="fireglow-controls">
          <div className="segmented" role="group" aria-label="晨昏窗口" data-mode="phase">
            <button type="button" aria-pressed={phase === "morning"} className={phase === "morning" ? "active" : ""} onClick={() => setPhase("morning")}>
              <Sunrise size={14} aria-hidden="true" /> 朝霞
            </button>
            <button type="button" aria-pressed={phase === "evening"} className={phase === "evening" ? "active" : ""} onClick={() => setPhase("evening")}>
              <Sunset size={14} aria-hidden="true" /> 晚霞
            </button>
          </div>
          <div className="segmented" role="group" aria-label="预测日期" data-mode="range">
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={rangeMode === option.value}
                className={rangeMode === option.value ? "active" : ""}
                title={option.hint}
                onClick={() => changeRange(option.value)}
              >
                {rangeOptionLabel(option, baseDate)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="fireglow-refresh"
            onClick={() => manual ? void refreshPublic() : load(activeDates, { force: true })}
            disabled={visibleStatus === "loading" || progress !== null}
            aria-label={manual ? canCollect ? "手动采集" : "重新读取" : "强制刷新火烧云快照"}
          >
            <RefreshCw size={14} className={status === "loading" || progress ? "is-spinning" : ""} aria-hidden="true" />
            {progress ? "更新中" : visibleStatus === "loading" ? "读取中" : manual ? canCollect ? "手动采集" : "重新读取" : "刷新"}
          </button>
          <GalleryButton render={() => ({
            topic: "fireglow", sites: catalogue, phase, onPhase: setPhase,
            initialId: selectedId, initialDay: rangeMode === 2 ? 1 : 0,
            source: model.toUpperCase(), navigation: <NavTabs />, historical: reference,
            days: outlook.days.map(day => ({
              date: day.date, reason: id => comparisonReason(day, id),
              collectedAt: day.pending || reference ? null : earliestSource(day.eligible),
              retainedAt: !day.pending && day.oldestRetained ? OUTLOOK_SOURCE_TIME.format(new Date(day.oldestRetained)) : null,
              status: day.pending ? "读取中" : !day.snapshot ? "暂无该日快照"
                : reference ? "历史评分，仅供参考"
                : day.eligible.length ? "仅展示来源有效且达到 " + scoreThreshold + " 分的点位"
                : day.hasOlderData ? "旧数据不参与对比" : "没有达到门槛的有效评分",
              values: new Map((day.pending ? [] : day.eligible).map(point => {
                const window = day.snapshot?.sites[point.id]?.[phase];
                return [point.id, { score: point.score, time: point.peakTime, facts: window?.reason,
                  clouds: [window?.highCloud, window?.midCloud, window?.lowCloud] }];
              })),
            })),
            onMap: (id, offset) => {
              const site = catalogue.find(site => site.id === id);
              if (site) { changeRange(offset); focusSite(site); }
            },
          })} />
        </div>
      </ProductHeader>
      {manual && (progress || manualNotice) && (
        <p className="location-transfer-notice" role="status">
          {progress ? (progress.totalHours ? "更新中 " + progress.doneHours + "/" + progress.totalHours : "正在准备更新…") : manualNotice}
        </p>
      )}
      {directoryError ? (
        <div className="fireglow-model-note" role="status">
          目录加载失败，暂无法搜索全部点位。
          <button type="button" onClick={() => { setDirectoryError(false); setDirectoryAttempt((attempt) => attempt + 1); }}>
            重试加载目录
          </button>
        </div>
      ) : null}
      {topicContext.transfer?.status === "conflict" && !selectedId && pickedPoint?.latitude === topicContext.incoming.identity?.latitude && pickedPoint?.longitude === topicContext.incoming.identity?.longitude ? <p role="status" className="location-transfer-notice" data-testid="location-transfer-conflict">所选地点与本入口目录坐标冲突（相距约 {topicContext.transfer.distanceKm?.toFixed(1) ?? "未知"} km），保留原坐标，未自动合并或套用目录评分。</p> : null}
      {topicContext.dateNotice ? <p role="status" className="location-transfer-notice">{topicContext.dateNotice}</p> : null}


      <details className="fireglow-model-note forecast-method-note">
        <summary>{model.toUpperCase()} 模型 · 预报条件指数 · 非实测概率</summary>
        <p>
        条件指数由云层结构、能见度与太阳高度启发式映射，尚未完成长期实拍事件概率校准；地图色面为点位条件指数的 IDW 插值，不是卫星或雷达像素场。
        </p>
      </details>

      <div className="topic-short-workspace">
        <div className="fireglow-outlook-strip">{outlookPanel}</div>

        <main
          className="fireglow-workspace"
          data-inspector-open={selectedSite ? "true" : "false"}
        >
          <div className="fireglow-map" aria-label="火烧云条件指数地图">
            <FireglowMap
              initialView={initialMapView}
              ranked={ranked}
              selectedId={selectedId}
              pickedPoint={pickedPoint}
              onMapReady={mapFocus.setMap}
              onBasemapReady={() => setBasemapReady(true)}
              levelColors={LEVEL_COLORS}
              unknownMarkerColor={UNKNOWN_MARKER_COLOR}
              onSelect={(id) => { setPickedPoint(null); setSelectedId(id); }}
              onPick={(point) => { setSelectedId(null); setPickedPoint(point); }}
            />
            <BasemapPreview {...initialMapView} ready={basemapReady} />
            {dataQualityNotice ? (
              <div className="fireglow-map-status" role="status">
                {dataQualityNotice}
              </div>
            ) : null}
          </div>


          <aside className="fireglow-panel" aria-label="火烧云条件指数排行">
            <div className="fireglow-panel-head">
              <strong>{phase === "evening" ? "晚霞条件排行" : "朝霞条件排行"}{rangeMode === 3 ? " · 三日最佳" : ` · ${dateLabel(activeDates[0])}`}</strong>
              <span>{directoryError ? "点位目录不可用" : dataQualityNotice || (phaseUnavailableNotice ? "数据不足" : visibleStatus === "error" && !hasUsableData ? "数据不可用" : visibleStatus === "loading" ? "正在更新" : `符合 ≥${scoreThreshold}分 ${filteredRanked.length} 个点位`)}</span>
            </div>
            <ScoreThresholdControl
              value={scoreThreshold}
              count={filteredRanked.length}
              label={phase === "evening" ? "晚霞参考门槛" : "朝霞参考门槛"}
              testId="fireglow-score-threshold"
              onChange={setScoreThreshold}
            />
            {visibleError && <p className="fireglow-error" role="status">{visibleError}</p>}
            {phaseUnavailableNotice && <p className="fireglow-error fireglow-phase-unavailable" role="status">{phaseUnavailableNotice}</p>}
            <ol className="fireglow-list">
              {directoryError ? (
                <li className="fireglow-empty fireglow-empty--error">点位目录加载失败，请重试加载目录</li>
              ) : visibleStatus === "error" && !hasUsableData ? (
                <li className="fireglow-empty fireglow-empty--error">暂无有效火烧云数据，请刷新重试</li>
              ) : phaseUnavailableNotice ? (
                <li className="fireglow-empty fireglow-empty--error">{phaseUnavailableNotice}</li>
              ) : filteredRanked.length ? filteredRanked.map((site, index) => (
                <li key={site.id}>
                  <button
                    type="button"
                    className={selectedId === site.id ? "active" : ""}
                    onClick={() => focusSite(site)}
                  >
                    <span className="fireglow-rank">{index + 1}</span>
                    <span className="fireglow-site-copy">
                      <strong>{site.name}</strong>
                      <small>
                        {site.province}
                        {site.window.peakTime ? ` · 最佳 ${site.window.peakTime}` : ""}
                        {site.window.momentLabel ? ` · ${site.window.momentLabel}` : ""}
                      </small>
                      <em>
                        {site.window.vividness != null ? `鲜艳度 ${site.window.vividness.toFixed(2)}` : "鲜艳度 —"}
                        {site.window.goldenTime ? ` · 金色 ${site.window.goldenTime}` : ""}
                        {site.window.blueTime ? ` · 蓝色 ${site.window.blueTime}` : ""}
                      </em>
                      {site.days && (
                        <span className="fireglow-day-chips" aria-label="三日条件指数">
                          {site.days.map((day) => (
                            <i key={day.date} data-level={day.level ?? "none"}>
                              {formatCalendarDate(day.date)} {day.score ?? "—"}
                            </i>
                          ))}
                        </span>
                      )}
                    </span>
                    <span
                      className="fireglow-score"
                      data-level={markerLevelFor(
                        site.window.score,
                        site.window.probabilityLevel,
                      )}
                    >
                      <b>{site.window.probabilityLabel ?? "—"}</b>
                      <small>{fireGlowWindowLabel(site.window)}</small>
                    </span>
                  </button>
                </li>
              )) : (
                <li className="fireglow-empty">{visibleStatus === "loading" ? "正在读取所选日期的数据…" : `暂无达到 ≥${scoreThreshold} 分的地点；未评分原因可在地图点位中查看`}</li>
              )}
            </ol>
            <details className="fireglow-reference-details" data-testid="fireglow-reference-details">
              <summary>指数口径与色阶</summary>
              <div className="fireglow-legend" aria-label="火烧云条件指数等级色阶">
                <span>火烧云条件指数</span>
                {levelLabels.map((entry) => (
                  <span key={entry.level}>
                    <i style={{ background: LEVEL_COLORS[entry.level] }} />
                    {entry.range}
                  </span>
                ))}
                <span>
                  <i
                    className="fireglow-legend-unknown"
                    style={{ background: UNKNOWN_MARKER_COLOR }}
                  />
                  未评分：数据不足 / 降水排除 / 无晨昏窗口
                </span>
              </div>
              <p className="fireglow-footnote">
                条件指数 = 云种加权画布（高云×0.75 / 中云×0.45 / 低云×0.10，口径来自开源 weather-sunset-predictor）
                + 分相太阳高度（-6~+4°）+ 低云遮挡/能见度/阵风修正。气溶胶（CAMS AOD）为规划增强项；该指数不是实拍校准概率。
              </p>
            </details>
          </aside>

          <MobileDataSheet
            title={selectedSite?.name ?? (manual && selectedId ? catalogue.find(site => site.id === selectedId)?.name : null) ?? (pickedPoint ? `所点坐标 ${pickedPoint.latitude.toFixed(3)}, ${pickedPoint.longitude.toFixed(3)}` : "火烧云 · 选择点位")}
            conclusion={mobileConclusion}
            bestTime={selectedSite?.window.peakTime ? `最佳 ${selectedSite.window.peakTime} · ${dateLabel(selectedDateKey)}` : `${phase === "evening" ? "晚霞" : "朝霞"} · ${rangeMode === 3 ? "三日" : dateLabel(activeDates[0])}`}
            status={[selectedNotice, visibleError, dataQualityNotice, phaseUnavailableNotice, visibleStatus === "loading" ? "正在读取所选日期的火烧云数据…" : ""].filter(Boolean).join(" ")}
            selectionKey={selectedId ?? (pickedPoint ? `${pickedPoint.latitude.toFixed(4)},${pickedPoint.longitude.toFixed(4)}` : null)}
          >{(level) => <>
            {pickedPoint ? <section className="mobile-nearby-sites" aria-label="附近火烧云目录点位">
              <p>所点坐标只用于找附近地点；下列指数属于目录点位，不代表该坐标的预测。</p>
              {nearby.map(({ site, distanceKm }) => {
                const forecast = ranked.find((entry) => entry.id === site.id);
                return <button key={site.id} type="button" onClick={() => forecast ? focusSite(forecast) : mapFocus.flyTo([site.latitude, site.longitude], zoom => Math.max(6, zoom))}>
                  <strong>{site.name}</strong><span>距所点约 {distanceKm.toFixed(0)} km · {forecast?.window.probabilityLabel ?? fireGlowWindowLabel(forecast?.window)}</span>
                </button>;
              })}
            </section> : null}
            {selectedSite ? <div className="mobile-key-metrics">
              <span>条件指数 <strong>{selectedSite.window.score ?? "—"}</strong></span>
              <span>最佳时刻 <strong>{selectedSite.window.peakTime ?? "—"}</strong></span>
              <span>低云遮挡 <strong>{selectedSite.window.lowCloud != null ? `${selectedSite.window.lowCloud}%` : "—"}</strong></span>
              <span>中高云 <strong>{selectedSite.window.midCloud != null && selectedSite.window.highCloud != null ? `${selectedSite.window.midCloud}% / ${selectedSite.window.highCloud}%` : "—"}</strong></span>
              {fireGlowWindowStatus(selectedSite.window) === "rain-excluded" ? <>
                <span>参考降水 <strong>{selectedSite.window.precipitationMm != null ? `${selectedSite.window.precipitationMm} mm` : "未保留"}</strong></span>
                <span>天气时次（非推荐） <strong>{selectedSite.window.referenceTime?.slice(11, 16) ?? "未保留"}</strong></span>
              </> : null}
            </div> : null}
            {level === "full" && selectedSite ? <FireglowSiteDetail site={selectedSite} phase={phase} dateKey={selectedDateKey} dataQualityNotice={selectedNotice} onClose={() => setSelectedId(null)} /> : null}
            {level === "full" ? <details className="mobile-sheet-explainer">
              <summary>数据口径与地图色阶</summary>
              <p>条件指数由云层结构、能见度与太阳高度启发式映射；地图色面为目录点位指数的 IDW 插值，不是卫星或雷达像素，也不是实拍校准概率。</p>
              <p>{levelLabels.map((entry) => entry.range).join(" · ")} · 未评分：数据不足 / 降水排除 / 无晨昏窗口</p>
            </details> : null}
            {!pickedPoint ? <div className="mobile-sheet-ranking" aria-label="火烧云点位排行">
              <h3>{phase === "evening" ? "晚霞" : "朝霞"}点位 · {rangeMode === 3 ? `三日最佳 ${dateLabel(activeDates[0])}—${dateLabel(activeDates[2])}` : dateLabel(activeDates[0])}</h3>
              <ScoreThresholdControl value={scoreThreshold} count={filteredRanked.length}
                label={phase === "evening" ? "晚霞参考门槛" : "朝霞参考门槛"}
                testId="fireglow-score-threshold" onChange={setScoreThreshold} />
              {(level === "full" ? filteredRanked : filteredRanked.slice(0, 5)).map((site) => <button key={site.id} type="button" onClick={() => focusSite(site)}>
                <span>{site.name}</span><strong>{rangeMode === 3 ? `${dateLabel(activeDates.find((date) => snapshots[date]?.sites[site.id]?.[phase] === site.window) ?? activeDates[0])} · ` : ""}{site.window.probabilityLabel ?? fireGlowWindowLabel(site.window)}</strong>
              </button>)}
              {!filteredRanked.length ? <p>{mobileRankingEmptyMessage}</p> : null}
            </div> : null}
          </>}</MobileDataSheet>

          {selectedSite && !mobile ? (
            <ResponsiveTopicDetail
              label={`${selectedSite.name}火烧云摄影详情`}
              className="fireglow-detail-layer"
              onClose={() => setSelectedId(null)}
            >
              <FireglowSiteDetail
                site={selectedSite}
                phase={phase}
                dateKey={selectedDateKey}
                dataQualityNotice={selectedNotice}
                onClose={() => setSelectedId(null)}
              />
            </ResponsiveTopicDetail>
          ) : null}
        </main>
      </div>
      <SnapshotSourceDisclosure snapshot={snapshots[selectedDateKey]} siteId={selectedId} />
    </div>
  );
}
