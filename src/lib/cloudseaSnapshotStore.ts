import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CLOUD_SEA_SCORE_VERSION,
  hasValidCloudSeaCoverageCounts,
  qualifyCloudSeaSnapshot,
  type CloudSeaSnapshot,
} from "@/lib/cloudsea";
import { CLOUD_SEA_SITES } from "@/lib/cloudseaSites";
import { dataAgeMs } from "@/lib/forecastIntegrity";
import {
  PRESSURE_PROVIDER_QUALITY_SCHEMA,
  PRESSURE_PROVIDER_VALIDATOR_VERSION,
} from "@/lib/pressureProviderIntegrity";
import { PROVIDER_VALIDATION_VERSION } from "@/lib/providerWeatherIntegrity";
import { snapshotSourceAgeMs } from "@/lib/snapshotProvenance";
import type { ForecastModel } from "@/lib/types";

function snapshotFile(date: string, model: ForecastModel): string | null {
  const directory = process.env.STARPHOTO_CLOUDSEA_SNAPSHOT_DIR?.trim();
  if (!directory || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return path.join(directory, "cloudsea-" + date + "-" + model + ".json");
}

function restorable(value: unknown, date: string, model: ForecastModel): value is CloudSeaSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as CloudSeaSnapshot;
  if (snapshot.date !== date || snapshot.model !== model || snapshot.stale !== false ||
      snapshot.scoreVersion !== CLOUD_SEA_SCORE_VERSION ||
      snapshot.providerValidationVersion !== PROVIDER_VALIDATION_VERSION ||
      snapshot.pressureQualitySchema !== PRESSURE_PROVIDER_QUALITY_SCHEMA ||
      snapshot.pressureQualityValidatorVersion !== PRESSURE_PROVIDER_VALIDATOR_VERSION ||
      !Number.isFinite(dataAgeMs(snapshot.generatedAt)) || typeof snapshot.source !== "string" ||
      !hasValidCloudSeaCoverageCounts(snapshot.surface, CLOUD_SEA_SITES.length) ||
      !hasValidCloudSeaCoverageCounts(snapshot.pressure, CLOUD_SEA_SITES.length) ||
      !Number.isInteger(snapshot.pressure?.receivedSites) || snapshot.pressure?.receiptCountsVerified !== true) return false;
  if (!snapshot.sites || Object.keys(snapshot.sites).length !== CLOUD_SEA_SITES.length ||
      !CLOUD_SEA_SITES.every(({ id }) => snapshot.sites[id]?.morning && snapshot.sites[id]?.evening)) return false;

  const provenance = snapshot.provenance;
  if (provenance?.version !== 1 || !provenance.sourcesBySite) return false;
  if (!Object.values(provenance.sourcesBySite).every((entries) =>
    Array.isArray(entries) && entries.every((entry) => entry?.provider === "Open-Meteo" &&
      entry.model === model && (entry.dataset === "surface" || entry.dataset === "pressure")))) return false;
  return Number.isFinite(snapshotSourceAgeMs(provenance));
}

export async function readCloudSeaSnapshot(date: string, model: ForecastModel): Promise<CloudSeaSnapshot | null> {
  const file = snapshotFile(date, model);
  if (!file) return null;
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"));
    return restorable(value, date, model) ? qualifyCloudSeaSnapshot(value) : null;
  } catch {
    return null;
  }
}

export async function writeCloudSeaSnapshot(snapshot: CloudSeaSnapshot): Promise<void> {
  const file = snapshotFile(snapshot.date, snapshot.model);
  if (!file || !restorable(snapshot, snapshot.date, snapshot.model)) return;
  const temporary = file + "." + randomUUID() + ".tmp";
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(temporary, JSON.stringify(snapshot), "utf8");
    await rename(temporary, file);
  } catch {
    await unlink(temporary).catch(() => undefined);
  }
}
