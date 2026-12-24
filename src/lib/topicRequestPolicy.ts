import type { CloudSeaSnapshot } from "./cloudsea";

const limitLabels = new Map([
  ["local-budget", "本地取数额度冷却中"], ["local-queue", "本地取数队列繁忙"],
  ["local-storage", "本地取数记录暂不可用"], ["local-refresh", "本地刷新冷却中"],
  ["upstream-429", "供应商冷却中"], ["provider-cooldown", "供应商冷却中"],
]);

export function weatherLimitLabel(headers: Headers): string | null {
  const source = headers.get("X-Weather-Limit-Source") ?? "";
  if (source.startsWith("local-") && limitLabels.has(source)) return limitLabels.get(source)!;
  if (headers.get("X-Weather-Limit") === "daily") return "供应商当日额度已用完";
  if (headers.get("X-Weather-Limit") === "temporary") return "供应商冷却中";
  if (["X-Cloudsea-Cache", "X-Fireglow-Cache"].some(key => headers.get(key) === "cache-only-miss")) {
    return "当前日期暂无缓存";
  }
  return limitLabels.get(source) ?? null;
}

type InputDiagnostics = Pick<CloudSeaSnapshot, "pressureGaps" | "inputFailures">;
const failureLabels = new Map([
  ["timeout", "取数超时"], ["unit", "单位不匹配"], ["identity", "站点不匹配"],
  ["time-axis", "时次不匹配"], ["field", "缺字段"], ["provider-limit", "供应商冷却中"],
]);

export function cloudFailureNotice(snapshot: InputDiagnostics & { coverageFallback?: InputDiagnostics }): string {
  const attempt = snapshot.coverageFallback ?? snapshot;
  const reasons = new Set<string>();
  for (const times of Object.values(attempt.pressureGaps ?? {})) {
    for (const gap of Object.values(times)) {
      if (gap.missingTime) reasons.add("压力层缺时次");
      if (gap.missing?.length) reasons.add("压力层缺字段");
      if (gap.invalid?.length) reasons.add("压力层数值越界");
    }
  }
  for (const kind of ["surface", "pressure"] as const) {
    const prefix = kind === "surface" ? "地面" : "压力层";
    for (const code of Object.values(attempt.inputFailures?.[kind] ?? {})) {
      reasons.add(limitLabels.get(code) ?? prefix + (failureLabels.get(code) ?? "取数失败，原因待核实"));
    }
  }
  return reasons.size ? (snapshot.coverageFallback ? "本次更新：" : "数据缺口：") + [...reasons].join("、") : "";
}

/** Client requests remain bounded; a provider cooldown stops the remaining dates. */
export class TopicCooldownError extends Error {
  constructor(message: string, readonly retryAfter: string | null) {
    super(message);
    this.name = "TopicCooldownError";
  }
}
export async function settleTopicDates<T>(dates: readonly string[], load: (date: string) => Promise<T>, stopAfter?: (value: T) => TopicCooldownError | null): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = [];
  let stop: unknown;
  for (const date of dates) {
    if (stop) { results.push({ status: "rejected", reason: stop }); continue; }
    try {
      const value = await load(date);
      stop = stopAfter?.(value);
      results.push({ status: "fulfilled", value });
    }
    catch (reason) {
      results.push({ status: "rejected", reason });
      if (reason instanceof TopicCooldownError || (reason instanceof Error && reason.name === "AbortError")) stop = reason;
    }
  }
  return results;
}
