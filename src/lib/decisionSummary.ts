import { statusMeta } from "@/lib/nightStatus";
import type { Location, NightEvaluation } from "@/lib/types";
import { formatSourceUpdateTime } from "@/lib/sourceTime";

export type DecisionSummaryKind = "empty" | "unknown" | "ready";

export interface DecisionSummaryModel {
  kind: DecisionSummaryKind;
  locationName: string | null;
  gradeLabel: string;
  gradeTone: "good" | "warn" | "bad" | "muted";
  windowLabel: string;
  riskTitle: string;
  riskText: string;
  updatedLabel: string;
}

export function buildDecisionSummary(input: {
  location: Location | null;
  evaluation: NightEvaluation | null;
  loading: boolean;
  updatedAt: string | null;
  unavailableReason?: string | null;
  hasWeatherFacts?: boolean;
  restoringLocationName?: string | null;
}): DecisionSummaryModel {
  const updatedLabel = formatUpdatedLabel(input.updatedAt);

  if (!input.location) {
    if (input.restoringLocationName) {
      return {
        kind: "unknown", locationName: input.restoringLocationName,
        gradeLabel: "数据待载", gradeTone: "muted", windowLabel: "—",
        riskTitle: "评分未知", riskText: "正在恢复所选地点与天气数据，暂不发布推荐。", updatedLabel,
      };
    }
    return {
      kind: "empty",
      locationName: null,
      gradeLabel: "未选地点",
      gradeTone: "muted",
      windowLabel: "—",
      riskTitle: "选点引导",
      riskText: "点击地图任意位置，或搜索城市，开始读取暗夜与天气。未选地点时不产生今晚结论。",
      updatedLabel,
    };
  }

  if (input.loading || !input.evaluation) {
    return {
      kind: "unknown",
      locationName: input.location.name,
      gradeLabel: !input.loading && input.hasWeatherFacts ? "评分暂缓" : "数据不足",
      gradeTone: "muted",
      windowLabel: "—",
      riskTitle: "评分未知",
      riskText: input.loading
        ? "正在同步该地点的逐小时气象预报，数据加载完成后将自动计算评分；若上游限流将自动回退最近快照。"
        : input.unavailableReason ?? "当前观测夜的评分数据不足，暂不发布推荐。",
      updatedLabel,
    };
  }

  const meta = statusMeta(input.evaluation.status);
  const blockers = input.evaluation.blockers.filter(Boolean);
  const hasBlockers = blockers.length > 0;

  return {
    kind: "ready",
    locationName: input.location.name,
    gradeLabel: meta.label,
    gradeTone: meta.tone as DecisionSummaryModel["gradeTone"],
    windowLabel: input.evaluation.windowLabel || "暂无连续窗口",
    riskTitle: hasBlockers ? "主要风险" : "未见已接入门禁",
    riskText: hasBlockers
      ? blockers.join("、")
      : "未出现已接入的降水、低能见度或大阵风门禁。雷暴以当地预警为准，此处不作现场结论。",
    updatedLabel,
  };
}

function formatUpdatedLabel(iso: string | null): string {
  return formatSourceUpdateTime(iso) ?? "尚未更新";
}
