import { createHash, randomUUID } from "node:crypto";
import { lstat, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Public Open-Meteo batch qualification and retention.
 *
 * This module is deliberately plain Node ESM: the manual preview server can
 * import it without a build step. All quality thresholds are carried in the
 * batch receipt produced by adapter.mjs (which imports the TypeScript source
 * of truth), so this gate never re-declares a score or validator version.
 */

export const PUBLIC_BATCH_LIMITS = Object.freeze({
  workers: 12,
  requestsPerBatch: 12_000,
  rangeBytesPerBatch: 36 * 1024 * 1024,
  maxSecondsPerBatch: 720,
  freshMs: 30 * 60_000,
  maxBatchBytes: 16 * 1024 * 1024,
});

export const PUBLIC_BATCH_RETENTION = Object.freeze({
  maxAgeMs: 6 * 60 * 60_000,
  maxDirectories: 4,
  maxTotalBytes: 64 * 1024 * 1024,
});

const BATCH_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const WINDOWS = Object.freeze({
  morning: [5, 6, 7, 8],
  evening: [17, 18, 19],
});
const CLOUD_SEA_FIELDS = [
  "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high",
  "relative_humidity_2m", "wind_speed_10m", "precipitation",
];

export function isBatchId(value) {
  return typeof value === "string" && BATCH_ID.test(value);
}

function shanghaiClock(now) {
  return new Date(now.getTime() + 8 * 3_600_000);
}

export function shanghaiDate(now = new Date()) {
  return shanghaiClock(now).toISOString().slice(0, 10);
}

export function targetDates(now = new Date()) {
  const base = Date.parse(shanghaiDate(now) + "T00:00:00Z");
  return [1, 2].map((offset) =>
    new Date(base + offset * 86_400_000).toISOString().slice(0, 10));
}

export function sameDates(left, right) {
  return Array.isArray(left) && Array.isArray(right) &&
    left.length === right.length && left.every((date, index) => date === right[index]);
}

export function catalogueHash(catalogue) {
  const canonical = catalogue
    .map(({ id, latitude, longitude }) => [id, Number(latitude), Number(longitude)])
    .sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/** Full Fireglow is opt-in. Never infer it from a score count. */
export function inspectFireglowScope(batch, catalogue) {
  const scope = batch.fireglowScope ?? "regional";
  const ids = Object.keys(batch.fireglow ?? {});
  if (scope !== "regional" && scope !== "catalogue") throw new Error("Unknown Fireglow scope");
  if (scope === "catalogue") {
    if (batch.tile != null || batch.cloudSeaScope !== "catalogue" || !catalogue.length ||
        ids.length !== catalogue.length || catalogue.some(site => !Object.hasOwn(batch.fireglow, site.id))) {
      throw new Error("Full public batch does not match the Fireglow catalogue");
    }
    for (const site of catalogue) {
      const grid = batch.fireglow[site.id];
      // Nearest GFS013 cell, half of the native spacing in each axis.
      if (!grid || !Number.isFinite(grid.latitude) || !Number.isFinite(grid.longitude) ||
          Math.abs(grid.latitude - site.latitude) > 0.11714935 / 2 + 1e-7 ||
          Math.abs(grid.longitude - site.longitude) > 180 / 3072 + 1e-7) {
        throw new Error("Fireglow native grid mismatch " + site.id);
      }
    }
  }
  return { fireglowScope: scope, fireglowSiteCount: ids.length,
    ...(scope === "catalogue" && { fireglowCatalogueHash: catalogueHash(catalogue) }) };
}

export function validateFireglowTrial(receipt, catalogue, snapshot, date, writable) {
  if ((receipt.fireglowScope ?? "regional") === "regional") return;
  if (writable) throw new Error("Full Fireglow trial requires a separate read-only preview");
  validateFireglowCatalogue(receipt, catalogue, snapshot, date);
}

export function validateFireglowCatalogue(receipt, catalogue, snapshot, date) {
  if (receipt.fireglowScope !== "catalogue" || receipt.fireglowSiteCount !== catalogue.length ||
      receipt.fireglowCatalogueHash !== catalogueHash(catalogue) || snapshot.date !== date ||
      snapshot.model !== "gfs" || Object.keys(snapshot.sites ?? {}).length !== catalogue.length) {
    throw new Error("Fireglow trial receipt or snapshot mismatch");
  }
  const fireglow = {};
  for (const { id } of catalogue) {
    const sources = snapshot.provenance?.sourcesBySite?.[id];
    const source = sources?.[0];
    if (!snapshot.sites[id]?.morning || !snapshot.sites[id]?.evening ||
        snapshot.sourceQuality?.bySite?.[id]?.status !== "available" ||
        sources?.length !== 1 || source?.nativeGrid?.providerModel !== "ncep_gfs013" ||
        source.providerRunAt !== receipt.runAt || source.sourceFetchedAt !== receipt.fetchedAt ||
        source.effectiveTimes?.length !== 24 || !Array.from({ length: 24 }, (_, hour) =>
          date + "T" + padHour(hour) + ":00").every((time, index) => source.effectiveTimes[index] === time)) {
      throw new Error("Fireglow trial source mismatch " + id);
    }
    fireglow[id] = source.nativeGrid;
  }
  inspectFireglowScope({ ...receipt, cloudSeaScope: "catalogue", fireglow }, catalogue);
  const recorded = receipt.counters?.[date]?.fireglow;
  if (recorded && ["morning", "evening"].some((phase, index) =>
    catalogue.filter(({ id }) => Number.isFinite(snapshot.sites[id][phase].score)).length !== recorded[index])) {
    throw new Error("Fireglow score count mismatch " + date);
  }
}

function padHour(hour) {
  return String(hour).padStart(2, "0");
}

const TARGET_WINDOW_HOURS = [5, 6, 7, 8, 17, 18, 19];

/** The S3 pressure object is named by its UTC valid time. */
function pressureObjectSuffix(date, hour) {
  const value = new Date(Date.parse(`${date}T${padHour(hour)}:00:00+08:00`));
  const pad = (number) => String(number).padStart(2, "0");
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}T${pad(value.getUTCHours())}${pad(value.getUTCMinutes())}.om`;
}

/** Validate that the batch time axis is exactly 24 UTC+08 hours for each date. */
export function validateBatchTimeAxis(times, dates) {
  const failures = [];
  if (!Array.isArray(dates) || dates.length !== 2 || dates[0] >= dates[1]) {
    failures.push("批次日期必须是两个递增的上海日期");
    return { ok: false, failures };
  }
  const next = new Date(Date.parse(dates[0] + "T00:00:00Z") + 86_400_000).toISOString().slice(0, 10);
  if (dates[1] !== next) failures.push("批次日期必须连续");
  const expected = dates.flatMap((date) => Array.from({ length: 24 },
    (_, hour) => Date.parse(`${date}T${padHour(hour)}:00:00+08:00`) / 1000));
  if (!Array.isArray(times) || times.length !== expected.length) {
    failures.push(`绝对时间轴应为 ${expected.length} 小时，实际 ${Array.isArray(times) ? times.length : "缺失"}`);
  } else if (times.some((value, index) => !Number.isSafeInteger(value) || value !== expected[index])) {
    failures.push("绝对时间轴必须按上海时区逐小时覆盖两日 00–23 时");
  }
  return { ok: failures.length === 0, failures };
}

function finiteTime(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function targetHourSet(date) {
  return new Set(Object.values(WINDOWS).flat()
    .map((hour) => `${date}T${padHour(hour)}:00`));
}

function coversTargetHours(effectiveTimes, date) {
  if (!Array.isArray(effectiveTimes)) return false;
  const present = new Set(effectiveTimes);
  return [...targetHourSet(date)].every((time) => present.has(time));
}

/**
 * Inspect one generated CloudSea snapshot. Completeness (ground + full
 * 17-level pressure evidence on every target hour) is counted separately from
 * actual published scores: a genuinely low or zero score is never a quality
 * failure.
 */
export function inspectCloudSeaSnapshot(snapshot, {
  date, catalogue, contract, runAt, now = Date.now(), freshMs = PUBLIC_BATCH_LIMITS.freshMs,
}) {
  const issues = [];
  const catalogueIds = new Set(catalogue.map((site) => site.id));
  const siteById = new Map(catalogue.map((site) => [site.id, site]));
  if (!snapshot || typeof snapshot !== "object") {
    return { issues: ["云海快照缺失"], summary: null };
  }
  const expectedContract = contract ?? {};
  if (snapshot.date !== date) issues.push(`快照日期 ${snapshot.date} 与目标 ${date} 不符`);
  if (snapshot.model !== "gfs") issues.push("快照模型不是 gfs");
  if (snapshot.scoreVersion !== expectedContract.scoreVersion) issues.push("评分版本与批次契约不符");
  if (snapshot.providerValidationVersion !== expectedContract.providerValidationVersion) issues.push("供应商校验版本与批次契约不符");
  if (snapshot.pressureQualitySchema !== expectedContract.pressureQualitySchema) issues.push("压力质量 schema 与批次契约不符");
  if (snapshot.pressureQualityValidatorVersion !== expectedContract.pressureQualityValidatorVersion) issues.push("压力质量校验器版本与批次契约不符");
  if (snapshot.stale !== false) issues.push("快照被标旧，不能作为新批启用");
  if (!finiteTime(snapshot.generatedAt)) issues.push("快照生成时刻无效");
  else if (now - Date.parse(snapshot.generatedAt) > freshMs) issues.push("快照超过 30 分钟新鲜上限");
  else if (Date.parse(snapshot.generatedAt) > now + 60_000) issues.push("快照生成时刻在未来");

  const sites = snapshot.sites && typeof snapshot.sites === "object" ? snapshot.sites : {};
  const missingSiteIds = catalogue.filter(({ id }) => !sites[id]).map(({ id }) => id);
  const extraSiteIds = Object.keys(sites).filter((id) => !catalogueIds.has(id));
  if (missingSiteIds.length) issues.push(`云海快照缺少 ${missingSiteIds.length} 个目录地点`);
  if (extraSiteIds.length) issues.push(`云海快照包含 ${extraSiteIds.length} 个目录外地点`);

  const coverage = { surfaceCompleteSites: 0, pressureCompleteSites: 0, full17CompleteSites: 0, bothCompleteSites: 0 };
  const scoredSites = { morning: 0, evening: 0 };
  const incomplete = [];
  for (const site of catalogue) {
    const windows = sites[site.id];
    if (!windows) continue;
    let surfaceComplete = true;
    let pressureComplete = true;
    for (const [phase, hours] of Object.entries(WINDOWS)) {
      const window = windows[phase];
      if (!window || !window.coverage) {
        surfaceComplete = pressureComplete = false;
        continue;
      }
      if (window.coverage.expectedHours !== hours.length ||
          window.coverage.surfaceValidHours !== hours.length) surfaceComplete = false;
      if (window.coverage.pressureHours !== hours.length || window.pressureStatus !== "available") pressureComplete = false;
      if (Number.isFinite(window.score)) scoredSites[phase] += 1;
    }
    if (surfaceComplete) coverage.surfaceCompleteSites += 1;
    if (pressureComplete) coverage.pressureCompleteSites += 1;
    if (!surfaceComplete || !pressureComplete) incomplete.push(site.id);
  }
  coverage.full17CompleteSites = snapshot.pressureFull17?.completeSites ?? 0;
  coverage.bothCompleteSites = Math.min(coverage.surfaceCompleteSites, coverage.full17CompleteSites);
  if (snapshot.pressureFull17?.totalSites !== catalogue.length) issues.push("17 层压力汇总地点数与目录不符");

  const surface = snapshot.surface;
  if (!surface || surface.totalSites !== catalogue.length || surface.availableSites !== catalogue.length ||
      surface.failedSites !== 0 || surface.status !== "available") {
    issues.push(`地面覆盖摘要未达全目录（${surface?.availableSites ?? "?"}/${catalogue.length}）`);
  }
  const pressure = snapshot.pressure;
  if (!pressure || pressure.totalSites !== catalogue.length || pressure.receivedSites !== catalogue.length ||
      pressure.availableSites !== catalogue.length || pressure.partialSites !== 0 ||
      pressure.failedSites !== 0 || pressure.status !== "available" || pressure.receiptCountsVerified !== true) {
    issues.push(`压力覆盖摘要未达全目录（收到 ${pressure?.receivedSites ?? "?"}，完整 ${pressure?.availableSites ?? "?"}/${catalogue.length}）`);
  }
  if (coverage.surfaceCompleteSites !== catalogue.length) issues.push(`地面目标时次完整地点 ${coverage.surfaceCompleteSites}/${catalogue.length}`);
  if (coverage.pressureCompleteSites !== catalogue.length) issues.push(`原规则压力完整地点 ${coverage.pressureCompleteSites}/${catalogue.length}`);
  if (coverage.full17CompleteSites !== catalogue.length) issues.push(`17 层压力完整地点 ${coverage.full17CompleteSites}/${catalogue.length}`);

  const provenance = snapshot.provenance;
  if (provenance?.version !== 1 || !provenance.sourcesBySite) {
    issues.push("快照缺少来源证据");
  } else {
    const missingSources = [];
    for (const site of catalogue) {
      const sources = provenance.sourcesBySite[site.id];
      if (!Array.isArray(sources)) { missingSources.push(site.id); continue; }
      const surfaceSource = sources.find((source) => source?.dataset === "surface");
      const pressureSource = sources.find((source) => source?.dataset === "pressure");
      for (const [dataset, source, providerModel] of [
        ["surface", surfaceSource, "ncep_gfs013"],
        ["pressure", pressureSource, "ncep_gfs025"],
      ]) {
        if (!source || source.provider !== "Open-Meteo" || source.model !== "gfs" ||
            source.providerRunAt !== runAt || !finiteTime(source.sourceFetchedAt) ||
            Date.parse(source.sourceFetchedAt) < Date.parse(runAt) ||
            now - Date.parse(source.sourceFetchedAt) > freshMs ||
            Date.parse(source.sourceFetchedAt) > now + 60_000 ||
            !source.nativeGrid || source.nativeGrid.providerModel !== providerModel ||
            !Number.isFinite(source.nativeGrid.latitude) || !Number.isFinite(source.nativeGrid.longitude) ||
            !Number.isFinite(source.nativeGrid.elevationM) ||
            !coversTargetHours(source.effectiveTimes, date)) {
          missingSources.push(`${site.id}:${dataset}`);
        } else {
          const grid = siteById.get(site.id);
          if (Math.abs(source.nativeGrid.latitude - grid.latitude) > 0.3 ||
              Math.abs(((source.nativeGrid.longitude - grid.longitude + 540) % 360) - 180) > 0.3) {
            missingSources.push(`${site.id}:${dataset}:coordinate`);
          }
        }
      }
    }
    if (missingSources.length) issues.push(`来源证据不足 ${missingSources.length} 项`);
  }

  return {
    issues,
    summary: { coverage, scoredSites, missingSiteIds, extraSiteIds, incompleteSiteIds: incomplete.slice(0, 10) },
  };
}

function inspectReceipt(receipt, { dates, catalogue, now, freshMs }) {
  const issues = [];
  const expectedHash = catalogueHash(catalogue);
  if (!receipt || typeof receipt !== "object") return { issues: ["receipt.json 缺失"], summary: null };
  if (receipt.source !== "open-meteo-s3" || receipt.model !== "gfs") issues.push("批次来源或模型标识不符");
  if (receipt.surfaceTimeAxis !== "om-variable-time-v1") issues.push("地面变量时间轴未经逐文件核验，请重新采集");
  if (!sameDates(receipt.dates, dates)) issues.push("批次日期与目标日期不符");
  if (receipt.cloudSiteCount !== catalogue.length) issues.push("批次目录数量不符");
  if (receipt.catalogueSize !== catalogue.length) issues.push("批次目录规模与当前目录不符");
  if (receipt.catalogueHash !== expectedHash) issues.push("批次目录指纹与当前目录不符");
  if (!finiteTime(receipt.runAt) || !finiteTime(receipt.fetchedAt)) issues.push("起报或采集时刻无效");
  else {
    if (Date.parse(receipt.runAt) > Date.parse(receipt.fetchedAt)) issues.push("起报时刻晚于采集时刻");
    if (now - Date.parse(receipt.fetchedAt) > freshMs) issues.push("批次超过 30 分钟新鲜上限");
    if (Date.parse(receipt.fetchedAt) > now + 60_000) issues.push("批次采集时刻在未来");
  }
  const referenceByDomain = receipt.referenceByDomain;
  const surfaceReference = referenceByDomain?.ncep_gfs013 ?? referenceByDomain?.surface;
  const pressureReference = referenceByDomain?.ncep_gfs025 ?? referenceByDomain?.pressure;
  if (surfaceReference !== receipt.runAt || pressureReference !== receipt.runAt) {
    issues.push("地面与压力不是同一 GFS 起报");
  }
  const contract = receipt.contract ?? {};
  for (const key of ["scoreVersion", "providerValidationVersion", "pressureQualitySchema", "pressureQualityValidatorVersion"]) {
    if (typeof contract[key] !== "string" || !contract[key]) issues.push(`批次契约缺少 ${key}`);
  }
  if (!Array.isArray(contract.surfaceFields) || contract.surfaceFields.length !== CLOUD_SEA_FIELDS.length) issues.push("批次契约地面字段不完整");
  if (!Array.isArray(contract.surfaceReadFields) || contract.surfaceReadFields.length < CLOUD_SEA_FIELDS.length) issues.push("批次契约地面原始字段不完整");
  if (!Array.isArray(contract.pressureLevels) || contract.pressureLevels.length !== 17) issues.push("批次契约不是 17 层压力");
  if (!Array.isArray(contract.pressureFields) || contract.pressureFields.length !== 17 * 4) issues.push("批次契约压力字段不完整");
  if (!receipt.surfaceEncoding || Object.keys(receipt.surfaceEncoding).length !== contract.surfaceReadFields?.length) issues.push("缺少地面源编码证据");
  if (!receipt.pressureEncoding || Object.keys(receipt.pressureEncoding).length !== 17 * 4) issues.push("缺少压力源编码证据");

  const traffic = receipt.traffic;
  if (!traffic || !Number.isFinite(traffic.requests) || !Number.isFinite(traffic.rangeBytes) || !Number.isFinite(traffic.seconds)) {
    issues.push("缺少公开源资源用量");
  } else {
    if (traffic.requests > PUBLIC_BATCH_LIMITS.requestsPerBatch) issues.push("公开源请求数超过 12,000");
    if (traffic.rangeBytes > PUBLIC_BATCH_LIMITS.rangeBytesPerBatch) issues.push("公开源 Range 超过 36 MiB");
    if (traffic.seconds > PUBLIC_BATCH_LIMITS.maxSecondsPerBatch) issues.push("公开源耗时超过 720 秒");
  }
  const objects = receipt.sourceObjects;
  if (!Array.isArray(objects) || objects.length < 10 ||
      objects.some((object) => typeof object?.path !== "string" || !object.path ||
        typeof object?.etag !== "string" || !object.etag || !Number.isFinite(object?.bytes))) {
    issues.push("缺少原始对象与 ETag 证据");
  } else {
    const paths = objects.map((object) => object.path);
    if (new Set(paths).size !== paths.length) issues.push("原始对象清单存在重复路径");
    if (!paths.some((value) => value.includes("/data_spatial/ncep_gfs025/"))) issues.push("缺少压力层原始对象");
    if (!paths.some((value) => value.includes("/data_run/ncep_gfs013/"))) issues.push("缺少地面原始对象");
    if (!paths.some((value) => value.includes("/data/ncep_gfs013/static/HSURF.om"))) issues.push("缺少地面地形对象");
    if (!paths.some((value) => value.includes("/data/ncep_gfs025/static/HSURF.om"))) issues.push("缺少压力地形对象");
    // Every target valid hour of both days must be backed by its own pressure
    // object, and every surface field by its own GFS013 object.
    const missingHours = [];
    for (const date of dates) {
      for (const hour of TARGET_WINDOW_HOURS) {
        const suffix = pressureObjectSuffix(date, hour);
        if (!paths.some((value) => value.includes("/data_spatial/ncep_gfs025/") && value.endsWith("/" + suffix))) {
          missingHours.push(`${date} ${padHour(hour)}:00`);
        }
      }
    }
    if (missingHours.length) issues.push(`缺少目标时次压力原始对象 ${missingHours.length} 个（${missingHours.slice(0, 3).join("、")}）`);
    const readFields = Array.isArray(contract.surfaceReadFields) ? contract.surfaceReadFields : [];
    const missingSurface = readFields.filter((field) =>
      !paths.some((value) => value.includes("/data_run/ncep_gfs013/") && value.endsWith(`/${field}.om`)));
    if (missingSurface.length) issues.push(`缺少地面原始对象字段 ${missingSurface.join("、")}`);
  }
  // New batches carry a source backoff ledger. Older qualified batches may
  // predate it; an absent ledger is accepted, a present malformed one is not.
  if (receipt.backoffs !== undefined && (!Array.isArray(receipt.backoffs) ||
      receipt.backoffs.some((entry) => !entry || typeof entry.source !== "string" || !entry.source ||
        !finiteTime(entry.at) || !Number.isFinite(entry.waitSeconds) || entry.waitSeconds < 0 ||
        (entry.status !== null && !Number.isInteger(entry.status))))) {
    issues.push("退避账本格式无效");
  }

  for (const date of dates) {
    const counters = receipt.counters?.[date];
    const completeness = receipt.completeness?.byDate?.[date]?.cloudSea;
    if (!counters) { issues.push(`${date} 缺少覆盖计数`); continue; }
    if (counters.cloudSurfaceCoverage?.availableSites !== catalogue.length) issues.push(`${date} 地面完整地点不足`);
    if (counters.cloudPressureCoverage?.receivedSites !== catalogue.length) issues.push(`${date} 压力收到地点不足`);
    if (counters.cloudPressureCoverage?.availableSites !== catalogue.length) issues.push(`${date} 原规则压力完整地点不足`);
    if (counters.cloudPressureCoverage?.receiptCountsVerified !== true) issues.push(`${date} 压力计数未经回执核验`);
    if (counters.cloudPressureFull17?.completeSites !== catalogue.length) issues.push(`${date} 17 层完整计数未达全目录`);
    if (!completeness || completeness.surfaceCompleteSites !== catalogue.length ||
        completeness.usableCompleteSites !== catalogue.length ||
        completeness.full17CompleteSites !== catalogue.length ||
        completeness.bothCompleteSites !== catalogue.length) {
      issues.push(`${date} 完整性计数未达全目录`);
    }
    const perSite = receipt.completeness?.byDate?.[date]?.perSite;
    if (!perSite || typeof perSite !== "object") {
      issues.push(`${date} 缺少逐地点完整性明细`);
    } else {
      const incompleteSites = catalogue.filter(({ id }) => {
        const row = perSite[id];
        return !row || row.surface?.morning !== true || row.surface?.evening !== true ||
          row.pressure?.morning?.usableHours !== row.pressure?.morning?.expectedHours ||
          row.pressure?.evening?.usableHours !== row.pressure?.evening?.expectedHours ||
          row.pressure?.morning?.full17Hours !== row.pressure?.morning?.expectedHours ||
          row.pressure?.evening?.full17Hours !== row.pressure?.evening?.expectedHours;
      }).map(({ id }) => id);
      if (incompleteSites.length) {
        issues.push(`${date} 逐地点完整性明细不足 ${incompleteSites.length} 个地点（${incompleteSites.slice(0, 3).join("、")}）`);
      }
    }
    if (!Array.isArray(counters.cloudSea) || counters.cloudSea.length !== 2 ||
        !counters.cloudSea.every((value) => Number.isInteger(value) && value >= 0 && value <= catalogue.length)) {
      issues.push(`${date} 评分计数无效`);
    }
  }
  return { issues, summary: { contract, traffic } };
}

/**
 * Read a batch directory prepared by manual-om-refresh and qualify it as a
 * whole. Any single failure keeps the active pointer unchanged.
 */
export async function qualifyBatchDirectory({
  batchDir, stateDir = path.join(batchDir, "state"), dates, catalogue, fireglowCatalogue, now = Date.now(), freshMs = PUBLIC_BATCH_LIMITS.freshMs,
}) {
  const issues = [];
  let receipt;
  try {
    receipt = JSON.parse(await readFile(path.join(stateDir, "receipt.json"), "utf8"));
  } catch {
    return { qualified: false, issues: ["无法读取 state/receipt.json"], summary: null };
  }
  const receiptCheck = inspectReceipt(receipt, { dates, catalogue, now, freshMs });
  issues.push(...receiptCheck.issues);
  const contract = receipt.contract ?? {};
  const totalBytes = await directorySize(batchDir);
  if (totalBytes > PUBLIC_BATCH_LIMITS.maxBatchBytes) issues.push("单批目录超过 16 MiB 资源上限");
  const perDate = {};
  const snapshots = {};
  for (const date of dates) {
    let snapshot;
    try {
      snapshot = JSON.parse(await readFile(
        path.join(stateDir, "cloudsea", `cloudsea-${date}-gfs.json`), "utf8"));
    } catch {
      issues.push(`${date} 云海快照无法读取`);
      continue;
    }
    snapshots[date] = snapshot;
    const inspected = inspectCloudSeaSnapshot(snapshot, {
      date, catalogue, contract, runAt: receipt.runAt, now, freshMs,
    });
    issues.push(...inspected.issues.map((issue) => `${date}: ${issue}`));
    perDate[date] = inspected.summary;
    if (fireglowCatalogue) {
      try {
        const fire = JSON.parse(await readFile(
          path.join(stateDir, "observing", "fireglow-source-v2-" + date + "-gfs.json"), "utf8"));
        const counts = receipt.counters?.[date]?.fireglow;
        if (!Array.isArray(counts) || counts.length !== 2) throw new Error("缺少晨晚统计");
        validateFireglowCatalogue(receipt, fireglowCatalogue, fire, date);
      } catch (error) {
        issues.push(date + " 火烧云全目录校验失败：" + (error.code ?? error.message));
      }
    }
  }
  return {
    qualified: issues.length === 0,
    issues,
    summary: {
      dates, runAt: receipt.runAt, fetchedAt: receipt.fetchedAt,
      traffic: receipt.traffic, contract,
      coverageByDate: perDate,
      scoredSitesByDate: Object.fromEntries(Object.entries(perDate).map(([date, summary]) => [date, summary?.scoredSites])),
      batchBytes: totalBytes,
    },
    receipt,
    snapshots,
  };
}

export function qualificationMessage(result) {
  if (result?.qualified) return "整批资格校验通过";
  const issues = Array.isArray(result?.issues) ? result.issues : ["未知资格错误"];
  const head = issues.slice(0, 4).join("；");
  return `新批未启用：${head}${issues.length > 4 ? `；另有 ${issues.length - 4} 项` : ""}`;
}

async function directorySize(root) {
  let total = 0;
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const target = path.join(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error("批次目录中不允许链接");
    if (entry.isDirectory()) total += await directorySize(target);
    else if (entry.isFile()) total += (await stat(target)).size;
  }
  return total;
}

// Only hash immutable input and snapshot files. Runtime logs are mutable.
async function batchDigest(root, batch, dates) {
  if (!isBatchId(batch) || !Array.isArray(dates) || dates.length !== 2 ||
      dates.some(date => typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
    throw new Error("无效的批次或日期");
  }
  const dir = path.join(root, batch);
  if (!(await lstat(dir)).isDirectory()) throw new Error("无效的批次目录");
  const hash = createHash("sha256");
  const files = ["catalogue.json", "state/receipt.json", ...dates.flatMap(date => [
    `state/cloudsea/cloudsea-${date}-gfs.json`, `state/observing/fireglow-source-v2-${date}-gfs.json`,
  ])];
  for (const name of files) {
    const data = await readFile(path.join(dir, name)).catch(error => {
      if (error.code === "ENOENT" && name.startsWith("state/observing/")) return null;
      throw error;
    });
    if (data) hash.update(name).update(String(data.length)).update(data);
  }
  return hash.digest("hex");
}

export async function readActivePointer(refreshRoot) {
  const file = path.join(refreshRoot, "active.json");
  try {
    const text = await readFile(file, "utf8");
    const value = JSON.parse(text);
    if (!isBatchId(value?.batch)) throw new Error("active.json 批号无效");
    if (value.previous != null && (!isBatchId(value.previous.batch) || value.previous.batch === value.batch)) {
      throw new Error("active.json 上一批无效");
    }
    return { ...value, file, text };
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Validate the active pointer and everything it points at. On restart the
 * preview must read back the batch and dates recorded in the pointer, never a
 * partially written or unqualified batch.
 */
export async function validateActivePointer({ refreshRoot, now = Date.now(), freshMs = PUBLIC_BATCH_RETENTION.maxAgeMs,
  previous = false, expectedCatalogue, fireglowCatalogue, scoreVersion }) {
  const active = await readActivePointer(refreshRoot);
  const pointer = previous ? active?.previous : active;
  if (previous && !pointer?.digest) throw new Error("没有可验证的上一合格批");
  if (!pointer) return { valid: true, pointer: null, qualification: null, issues: [] };
  const batchDir = path.join(refreshRoot, pointer.batch);
  let catalogue;
  let receiptDates;
  try {
    if (!(await lstat(batchDir)).isDirectory()) throw new Error("无效的批次目录");
    const raw = JSON.parse(await readFile(path.join(batchDir, "catalogue.json"), "utf8"));
    catalogue = raw.cloudSea;
    if (fireglowCatalogue && catalogueHash(raw.fireglow) !== catalogueHash(fireglowCatalogue)) {
      return { valid: false, pointer, issues: ["活动批火烧云目录不符"] };
    }
    const receipt = JSON.parse(await readFile(path.join(batchDir, "state", "receipt.json"), "utf8"));
    receiptDates = receipt.dates;
  } catch {
    return { valid: false, pointer, qualification: null, issues: ["活动批目录或 catalogue.json/回执缺失"] };
  }
  const dates = Array.isArray(pointer.dates) ? pointer.dates : receiptDates;
  if (!sameDates(dates, targetDates(new Date(now))) || !Array.isArray(catalogue)) {
    return { valid: false, pointer, issues: ["活动批目录或上海目标日期不符"] };
  }
  const qualification = await qualifyBatchDirectory({ batchDir, dates, catalogue: expectedCatalogue ?? catalogue, fireglowCatalogue, now, freshMs });
  const issues = [...qualification.issues];
  if (scoreVersion && qualification.receipt?.contract?.scoreVersion !== scoreVersion) issues.push("评分版本不符");
  if (pointer.digest && pointer.digest !== await batchDigest(refreshRoot, pointer.batch, dates)) issues.push("批次摘要不符");
  if (Array.isArray(pointer.dates) && !sameDates(pointer.dates, qualification.receipt?.dates)) issues.push("active.json 日期与批次回执不符");
  return { valid: issues.length === 0, pointer, qualification, issues };
}

async function replacePointer(file, text) {
  const temporary = path.join(path.dirname(file), `.active-${process.pid}-${randomUUID()}.tmp`);
  const { writeFile, rename, unlink } = await import("node:fs/promises");
  try {
    await writeFile(temporary, text, { flag: "wx", flush: true });
    await rename(temporary, file);
  } catch (error) {
    // Never remove a file that already existed or mask the original failure.
    if (error.code !== "EEXIST") await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

export async function writeActivePointer(refreshRoot, body) {
  const file = path.join(refreshRoot, "active.json");
  const old = await readActivePointer(refreshRoot);
  const previous = old?.batch && old.batch !== body.batch
    ? { batch: old.batch, dates: old.dates, activatedAt: old.activatedAt, digest: old.digest }
    : old?.previous;
  // Legacy single-generation pointers have no stored hash. Bind their
  // original bytes on the first successful upgrade, never on a failed fetch.
  if (previous && !previous.digest) {
    previous.digest = await batchDigest(refreshRoot, previous.batch, previous.dates);
  }
  const digest = await batchDigest(refreshRoot, body.batch, body.dates);
  const encoded = JSON.stringify({ ...body, digest, previous });
  await replacePointer(file, encoded);
  const readBack = JSON.parse(await readFile(file, "utf8"));
  if (JSON.stringify(readBack) !== encoded) {
    throw new Error("活动指针读回不一致");
  }
  return readBack;
}

export async function restoreActivePointer(refreshRoot, previousText) {
  const file = path.join(refreshRoot, "active.json");
  const { unlink } = await import("node:fs/promises");
  if (!previousText) {
    await unlink(file).catch(() => undefined);
    return;
  }
  await replacePointer(file, previousText);
}

/**
 * Keep the active batch, the previous qualified batch and the running job,
 * bounded by directory count and total bytes. Only UUID batch directories are
 * considered; unrelated files and symlinks are never deleted.
 */
export async function pruneBatchDirectories(refreshRoot, {
  keepBatchIds = [], maxDirectories = PUBLIC_BATCH_RETENTION.maxDirectories,
  maxTotalBytes = PUBLIC_BATCH_RETENTION.maxTotalBytes,
} = {}) {
  const entries = await readdir(refreshRoot, { withFileTypes: true });
  const batches = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isBatchId(entry.name)) continue;
    const target = path.join(refreshRoot, entry.name);
    const info = await lstat(target).catch(() => null);
    if (!info?.isDirectory() || info.isSymbolicLink()) continue;
    batches.push({ id: entry.name, bytes: await directorySize(target), mtimeMs: info.mtimeMs });
  }
  batches.sort((left, right) => left.mtimeMs - right.mtimeMs);
  const keep = new Set(keepBatchIds.filter(isBatchId));
  const removed = [];
  let retainedBytes = batches.reduce((sum, batch) => sum + batch.bytes, 0);
  let retainedCount = batches.length;
  for (const batch of batches) {
    if (retainedCount <= maxDirectories && retainedBytes <= maxTotalBytes) break;
    if (keep.has(batch.id)) continue;
    await rm(path.join(refreshRoot, batch.id), { recursive: true, force: true });
    removed.push(batch.id);
    retainedBytes -= batch.bytes;
    retainedCount -= 1;
  }
  return { removed, retainedCount, retainedBytes, limits: { maxDirectories, maxTotalBytes } };
}
