import { dataAgeMs } from "./forecastIntegrity";
import type { ForecastModel } from "./types";
export const CLOUD_SEA_SNAPSHOT_FRESH_MS = 30 * 60_000;
/** The longest an original acquisition may be shown, even as reference data. */
export const CLOUD_SEA_SNAPSHOT_RETENTION_MS = 6 * 60 * 60_000;
export interface SnapshotSourceTime {
  provider: "Open-Meteo";
  dataset: "surface" | "pressure";
  model: ForecastModel;
  sourceFetchedAt: string | null;
  providerRunAt: string | null;
  observedAt: string | null;
  transport?: string;
  nativeGrid?: {
    providerModel: string | null;
    latitude: number | null;
    longitude: number | null;
    elevationM: number | null;
  };
  timeZone?: string;
  effectiveTimes?: string[];
}
export interface SnapshotProvenance {
  version: 1;
  sourcesBySite: Record<string, SnapshotSourceTime[]>;
}
export function snapshotSourceTime(dataset: SnapshotSourceTime["dataset"], model: ForecastModel, fetchedAt?: string | null, runAt?: string | null): SnapshotSourceTime {
  return { provider: "Open-Meteo", dataset, model,
    sourceFetchedAt: fetchedAt && Number.isFinite(dataAgeMs(fetchedAt)) ? fetchedAt : null,
    providerRunAt: runAt && Number.isFinite(dataAgeMs(runAt)) ? runAt : null,
    observedAt: null };
}
/** Unknown acquisition time can never become fresh through snapshot regeneration. */
export function snapshotSourceAgeMs(provenance?: SnapshotProvenance, now = Date.now()): number {
  const sources = Object.values(provenance?.sourcesBySite ?? {}).flat();
  return sources.length ? Math.max(...sources.map(source => dataAgeMs(source.sourceFetchedAt, now))) : Infinity;
}
export function snapshotTransport<T extends { generatedAt?: string }>(snapshot: T, servedAt = new Date().toISOString()) {
  return { ...snapshot, transport: { servedAt } };
}

export interface DatedSnapshotBatch {
  date: string;
  batch: string | null;
}

/**
 * Keep every date on one publication batch. A batch id is only present on the
 * manual public-weather preview; ordinary API responses have no batch and are
 * left untouched. When the first non-null batch becomes the anchor, any date
 * carrying a different (or missing) batch is rejected so one page can never
 * combine summary, map and detail from different batches.
 */
export function singleBatchDates(entries: readonly DatedSnapshotBatch[]): {
  batch: string | null;
  acceptedDates: string[];
  rejectedDates: string[];
} {
  const anchor = entries.find((entry) => typeof entry.batch === "string" && entry.batch)?.batch ?? null;
  if (!anchor) {
    return { batch: null, acceptedDates: entries.map((entry) => entry.date), rejectedDates: [] };
  }
  const acceptedDates: string[] = [];
  const rejectedDates: string[] = [];
  for (const entry of entries) {
    if (entry.batch === anchor) acceptedDates.push(entry.date);
    else rejectedDates.push(entry.date);
  }
  return { batch: anchor, acceptedDates, rejectedDates };
}
