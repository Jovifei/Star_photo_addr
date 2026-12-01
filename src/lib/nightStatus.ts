import type { NightStatus } from "./types";

export function statusMeta(status: NightStatus) {
  return ({ go: { label: "推荐", tone: "good" }, watch: { label: "候选", tone: "warn" }, no: { label: "不建议", tone: "bad" }, trend: { label: "趋势", tone: "muted" } }[status] ?? { label: "无数据", tone: "muted" });
}
