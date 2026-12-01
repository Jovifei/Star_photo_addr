import { FINDER_LOCATIONS } from "@/data/observingSites/catalog";
import type { FinderLocation } from "@/lib/stargazingFinderTypes";
import type { ObservationSnapshot, ObservingSite, RecommendationBand, RecommendationScore } from "@/lib/types";
import { observationSnapshotIssue, withholdRecommendation } from "./forecastIntegrity";

export const OBSERVING_SITE_COUNT = FINDER_LOCATIONS.length;
export const DEFAULT_RECOMMENDATION_THRESHOLD = 70;
export { MAX_SHORTLIST_SIZE } from "./constants";

/** Catalog Bortle remains reference metadata for filtering/colour, never a live score input. */
export function finderLocationToObservingSite(location: FinderLocation): ObservingSite {
  return { id: location.id, name: location.name, province: location.province, area: location.area,
    latitude: location.latitude, longitude: location.longitude, altitude: location.elevation,
    bortle: location.bortle, description: location.reason };
}
export const OBSERVING_SITES: ObservingSite[] = FINDER_LOCATIONS.map(finderLocationToObservingSite);
export function observingSiteToLocation(site: ObservingSite) {
  return { id: site.id, name: site.name, latitude: site.latitude, longitude: site.longitude,
    elevation: site.altitude, source: "参考点位" as const, bortle: site.bortle,
    province: site.province, area: site.area, description: site.description };
}
export function snapshotScoreAtTime(snapshot: ObservationSnapshot | null | undefined, id: string): RecommendationScore | null {
  if (!snapshot) return null;
  const result = snapshot.focusTime ? snapshot.focusScores?.[id] ?? null : snapshot.sites?.[id]?.[0] ?? null;
  const issue = observationSnapshotIssue(snapshot);
  return result && issue ? withholdRecommendation(result, issue) : result;
}
export function recommendationLabel(band: RecommendationBand): string {
  return { priority: "优先", recommended: "推荐", watch: "观望", "not-recommended": "不推荐", unknown: "数据不足" }[band];
}
export function recommendationColor(band: RecommendationBand): string {
  return { priority: "#63e6e2", recommended: "#76d69b", watch: "#e8bb72", "not-recommended": "#e97979", unknown: "#526778" }[band];
}
