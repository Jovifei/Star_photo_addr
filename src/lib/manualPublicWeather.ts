import { localDateKey } from "./nighttime";
import { useEffect, useState } from "react";
import { FIRE_GLOW_FRESH_MS, fireGlowSourceTimeAgeMs } from "./fireglowQuality";
import type { FireGlowSnapshot } from "./fireglow";

// readFireglowPair has already checked the batch header, dates and catalogue.
// Age alone may permit a separate comparison, never a fresh recommendation.
export function manualFireAge(pair: Record<string, FireGlowSnapshot | null>, now: number) {
  const days = Object.values(pair);
  if (days.length !== 2 || !now) return "unavailable";
  const times = new Set<string>();
  const runs = new Set<string>();
  for (const day of days) {
    if (!day || day.model !== "gfs" || day.refreshError || day.sourceQuality?.staleScope === "snapshot") return "unavailable";
    for (const id of Object.keys(day.sites)) {
      const sources = day.provenance?.sourcesBySite[id];
      const source = sources?.[0];
      if (sources?.length !== 1 || !source?.sourceFetchedAt || !source.providerRunAt ||
          source.provider !== "Open-Meteo" || source.model !== "gfs" || source.dataset !== "surface" ||
          day.sourceQuality?.bySite[id]?.status !== "available") return "unavailable";
      times.add(source.sourceFetchedAt);
      runs.add(source.providerRunAt);
    }
  }
  if (times.size !== 1 || runs.size !== 1) return "unavailable";
  const age = fireGlowSourceTimeAgeMs([...times][0], now);
  if (age > 6 * 3600_000) return "unavailable";
  return age > FIRE_GLOW_FRESH_MS ? "reference" : "fresh";
}

export function useManualOwner(enabled: boolean) {
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const check = async () => {
      try {
        const res = await fetch("/api/manual-public-weather/access", { cache: "no-store", signal: controller.signal });
        setOwner(res.ok && (await res.json()).owner === true);
      } catch { if (!controller.signal.aborted) setOwner(false); }
    };
    void check();
    window.addEventListener("focus", check);
    return () => { controller.abort(); window.removeEventListener("focus", check); };
  }, [enabled]);
  return enabled && owner;
}

export type ManualProgress = { doneHours: number; totalHours: number };

// Timers are throttled in background tabs. A restored page must also drop
// yesterday's pair before a date overlapping both forecasts can be reused.
export function watchManualDay(initial: string, onChange: (date: string) => void) {
  let day = initial;
  let timer: ReturnType<typeof setTimeout>;
  function check() {
    clearTimeout(timer);
    const now = new Date();
    const today = localDateKey(now, "Asia/Shanghai");
    if (today !== day) {
      day = today;
      onChange(day);
    }
    const next = Date.parse(today + "T00:00:00+08:00") + 86_400_000;
    timer = setTimeout(check, Math.min(60_000, next - now.getTime()));
  }
  check();
  document.addEventListener("visibilitychange", check);
  window.addEventListener("pageshow", check);
  window.addEventListener("focus", check);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("pageshow", check);
    window.removeEventListener("focus", check);
  };
}

export function requireManualDates(dates: unknown) {
  const today = localDateKey(new Date(), "Asia/Shanghai");
  const midnight = Date.parse(today + "T00:00:00Z");
  const expected = [1, 2].map(days => new Date(midnight + days * 86_400_000).toISOString().slice(0, 10));
  if (!Array.isArray(dates) || dates.length !== 2 || !expected.every((date, index) => dates[index] === date)) {
    throw new Error("新批次缺少明日或后日数据");
  }
  return expected;
}

// Both preview topics join one explicit acquisition. A GET must never start a job.
export async function requestManualWeather(signal: AbortSignal, onProgress: (progress: ManualProgress) => void) {
  const headers = { "X-Star-Weather-Mode": "manual-open-meteo-s3" };
  const path = "/api/manual-public-weather/refresh";
  const storage = typeof window === "undefined" ? null : window.sessionStorage;
  const existing = storage?.getItem(path);
  const started = existing
    ? await fetch(path + "?id=" + encodeURIComponent(existing), { headers, signal, cache: "no-store" })
    : await fetch(path, { method: "POST", headers, signal });
  const initial = await started.json();
  if (!started.ok || typeof initial.id !== "string" || !initial.id || (existing && initial.id !== existing)) {
    storage?.removeItem(path);
    throw new Error(initial.error ?? "无法开始手动更新");
  }
  const id: string = initial.id;
  storage?.setItem(path, id);
  let job = initial;
  const deadline = Date.now() + 15 * 60_000;
  while (job.state === "running") {
    if (Date.now() >= deadline) {
      storage?.removeItem(path);
      throw new Error("等待更新超时，请稍后重新查看");
    }
    if (Number.isFinite(job.doneHours) && Number.isFinite(job.totalHours)) {
      onProgress({ doneHours: job.doneHours, totalHours: job.totalHours });
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
    if (typeof document !== "undefined" && document.hidden) {
      signal.throwIfAborted();
      continue;
    }
    const response = await fetch("/api/manual-public-weather/refresh?id=" + encodeURIComponent(id), {
      headers, cache: "no-store", signal,
    });
    job = await response.json();
    if (!response.ok || job.id !== id) {
      storage?.removeItem(path);
      throw new Error(job.error ?? "无法读取更新进度");
    }
  }
  storage?.removeItem(path);
  if (job.state === "unchanged") throw new Error("已核对上游，预报文件未变化。保留原采集时间。");
  if (job.state !== "ready") throw new Error(job.error ?? "天气更新失败");
  return { id, requiredDates: requireManualDates(job.dates) };
}

export async function readFireglowPair(dates: string[], signal: AbortSignal, expectedBatch?: string) {
  const pair = await Promise.all(dates.map(async date => {
    const res = await fetch("/api/fireglow/snapshot?date=" + date + "&model=gfs&cache_only=1",
      { signal, cache: "no-store" });
    const data = await res.json();
    const batch = res.headers.get("X-Star-Weather-Batch");
    if (!res.ok) throw new Error(data?.error ?? "火烧云快照不可用");
    if (!batch || res.headers.get("X-Star-Fireglow-Scope") !== "catalogue" ||
        !data?.sites || data.date !== date || data.model !== "gfs") {
      throw new Error("火烧云全目录快照与请求不一致");
    }
    return { date, data, batch };
  }));
  const { OBSERVING_SITES } = await import("@/lib/observingSitePresentation");
  requireManualDates(dates);
  if (pair.some(entry => entry.batch !== (expectedBatch ?? pair[0].batch))) {
    throw new Error("两日批次不一致，请重试");
  }
  for (const { data } of pair) {
    if (expectedBatch && data.stale !== false) throw new Error("新批次已过期或时效不明，请重试");
    if (Object.keys(data.sites).length !== OBSERVING_SITES.length ||
        OBSERVING_SITES.some(({ id }) => !data.sites[id]?.morning || !data.sites[id]?.evening ||
          data.sourceQuality?.bySite?.[id]?.status !== "available")) {
      throw new Error("火烧云全目录地点或来源不完整，请重试");
    }
  }
  return Object.fromEntries(pair.map(({ date, data }) => [date, data]));
}
