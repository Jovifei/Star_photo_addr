import { localDateKey } from "./nighttime";

export type ManualProgress = { doneHours: number; totalHours: number };

// Both preview topics join one explicit acquisition. A GET must never start a job.
export async function requestManualWeather(signal: AbortSignal, onProgress: (progress: ManualProgress) => void) {
  const headers = { "X-Star-Weather-Mode": "manual-open-meteo-s3" };
  const started = await fetch("/api/manual-public-weather/refresh", {
    method: "POST", headers, signal,
  });
  const initial = await started.json();
  if (!started.ok || typeof initial.id !== "string" || !initial.id) {
    throw new Error(initial.error ?? "无法开始手动更新");
  }
  const id: string = initial.id;
  let job = initial;
  const deadline = Date.now() + 30 * 60_000;
  while (job.state === "running") {
    if (Date.now() >= deadline) throw new Error("等待更新超时，请稍后重新查看");
    if (Number.isFinite(job.doneHours) && Number.isFinite(job.totalHours)) {
      onProgress({ doneHours: job.doneHours, totalHours: job.totalHours });
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const response = await fetch("/api/manual-public-weather/refresh?id=" + encodeURIComponent(id), {
      headers, cache: "no-store", signal,
    });
    job = await response.json();
    if (!response.ok || job.id !== id) throw new Error(job.error ?? "无法读取更新进度");
  }
  if (job.state !== "ready") throw new Error(job.error ?? "天气更新失败");
  const today = localDateKey(new Date(), "Asia/Shanghai");
  const midnight = Date.parse(today + "T00:00:00Z");
  const requiredDates = [1, 2].map(days => new Date(midnight + days * 86_400_000).toISOString().slice(0, 10));
  if (!Array.isArray(job.dates) || job.dates.length !== 2 ||
      !requiredDates.every((date, index) => job.dates[index] === date)) {
    throw new Error("新批次缺少明日或后日数据");
  }
  return { id, requiredDates };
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
  if (pair.length !== 2 || pair[0].date === pair[1].date ||
      pair.some(entry => entry.batch !== (expectedBatch ?? pair[0].batch))) {
    throw new Error("两日批次不一致，请重试");
  }
  return Object.fromEntries(pair.map(({ date, data }) => [date, data]));
}
