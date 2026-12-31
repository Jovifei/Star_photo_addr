import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  PUBLIC_BATCH_LIMITS,
  catalogueHash,
  inspectFireglowScope,
  validateFireglowTrial,
  pruneBatchDirectories,
  qualifyBatchDirectory,
  readActivePointer,
  restoreActivePointer,
  sameDates,
  targetDates,
  validateActivePointer,
  validateBatchTimeAxis,
  writeActivePointer,
} from "./batch-qualification.mjs";
import { createManualPublicRefresh } from "./manual-om-refresh.mjs";

const RUN_AT = "2026-12-09T06:00:00Z";
const NOW = Date.parse("2026-12-09T07:00:00Z");
const DATES = ["2026-12-10", "2026-12-11"];
const LEVELS = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 725, 700, 650, 600, 550, 500];
const SURFACE_FIELDS = ["cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "relative_humidity_2m", "wind_speed_10m", "precipitation"];
const SURFACE_READ_FIELDS = ["cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation", "relative_humidity_2m", "wind_u_component_10m", "wind_v_component_10m"];
const PRESSURE_FIELDS = LEVELS.flatMap((level) => [
  `cloud_cover_${level}hPa`, `relative_humidity_${level}hPa`,
  `temperature_${level}hPa`, `geopotential_height_${level}hPa`,
]);
const CONTRACT = {
  scoreVersion: "test-score-v1",
  providerValidationVersion: "test-provider-v1",
  pressureQualitySchema: "test-schema-v1",
  pressureQualityValidatorVersion: "test-validator-v1",
  surfaceFields: SURFACE_FIELDS,
  surfaceReadFields: SURFACE_READ_FIELDS,
  pressureFields: PRESSURE_FIELDS,
  pressureLevels: LEVELS,
};
const CATALOGUE = ["alpha", "bravo", "charlie"].map((id, index) => ({
  id, latitude: 30 + index * 0.1, longitude: 119 + index * 0.1,
}));

function epochTimes(dates) {
  return dates.flatMap((date) => Array.from({ length: 24 },
    (_, hour) => Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00+08:00`) / 1000));
}

function windowScore(expectedHours, score, overrides = {}) {
  return {
    score,
    peakScore: score,
    peakTime: score === null ? null : "05:00",
    coverage: {
      expectedHours,
      surfaceValidHours: expectedHours,
      scoreableHours: score === null ? 0 : expectedHours,
      pressureHours: expectedHours,
      ...overrides.coverage,
    },
    pressureStatus: overrides.pressureStatus ?? "available",
  };
}

function allTargetTimes(date) {
  return [5, 6, 7, 8, 17, 18, 19].map((hour) =>
    `${date}T${String(hour).padStart(2, "0")}:00`);
}

function makeSnapshot(date, {
  zeroSite = null, nullSite = null, missingSurfaceSite = null, missingPressureSite = null,
  runMismatchSite = null, generatedAt = "2026-12-09T06:30:00Z",
} = {}) {
  const sites = {};
  const sourcesBySite = {};
  for (const site of CATALOGUE) {
    const surfaceHours = missingSurfaceSite === site.id ? 3 : 4;
    const pressureHours = missingPressureSite === site.id ? 3 : 4;
    sites[site.id] = {
      morning: windowScore(4, zeroSite === site.id ? 0 : nullSite === site.id ? null : 80, {
        coverage: { surfaceValidHours: surfaceHours, pressureHours },
        pressureStatus: missingPressureSite === site.id ? "partial" : "available",
      }),
      evening: windowScore(3, nullSite === site.id ? null : 80, {
        coverage: { pressureHours: missingPressureSite === site.id ? 2 : 3 },
        pressureStatus: missingPressureSite === site.id ? "partial" : "available",
      }),
    };
    const source = (dataset, providerModel) => ({
      provider: "Open-Meteo", dataset, model: "gfs", providerRunAt: runMismatchSite === site.id && dataset === "pressure" ? "2026-12-09T00:00:00Z" : RUN_AT,
      sourceFetchedAt: "2026-12-09T06:30:00Z", observedAt: null,
      transport: "Open-Meteo AWS Open Data", timeZone: "Asia/Shanghai",
      nativeGrid: { providerModel, latitude: site.latitude, longitude: site.longitude, elevationM: 100 },
      effectiveTimes: allTargetTimes(date),
    });
    sourcesBySite[site.id] = [source("surface", "ncep_gfs013"), source("pressure", "ncep_gfs025")];
  }
  const pressureComplete = missingPressureSite ? CATALOGUE.length - 1 : CATALOGUE.length;
  const pressureFull17 = missingPressureSite ? CATALOGUE.length - 1 : CATALOGUE.length;
  return {
    date, model: "gfs", generatedAt, scoreVersion: CONTRACT.scoreVersion,
    providerValidationVersion: CONTRACT.providerValidationVersion,
    pressureQualitySchema: CONTRACT.pressureQualitySchema,
    pressureQualityValidatorVersion: CONTRACT.pressureQualityValidatorVersion,
    stale: false, source: "Open-Meteo AWS Open Data",
    surface: { status: missingSurfaceSite ? "partial" : "available",
      availableSites: missingSurfaceSite ? CATALOGUE.length - 1 : CATALOGUE.length,
      totalSites: CATALOGUE.length, failedSites: missingSurfaceSite ? 1 : 0 },
    pressure: { status: missingPressureSite ? "partial" : "available",
      receivedSites: CATALOGUE.length, receiptCountsVerified: true,
      availableSites: pressureComplete, partialSites: missingPressureSite ? 1 : 0,
      totalSites: CATALOGUE.length, failedSites: missingPressureSite ? 1 : 0 },
    pressureFull17: { completeSites: pressureFull17, totalSites: CATALOGUE.length },
    provenance: { version: 1, sourcesBySite },
    sites,
  };
}

function makeReceipt(dates, overrides = {}) {
  const targetHours = [5, 6, 7, 8, 17, 18, 19];
  const pressureObject = (date, hour) => {
    const value = new Date(Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00+08:00`));
    const pad = (number) => String(number).padStart(2, "0");
    return `/data_spatial/ncep_gfs025/${value.toISOString().slice(0, 10).replaceAll("-", "/")}/${pad(value.getUTCHours())}00Z/${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}T${pad(value.getUTCHours())}00.om`;
  };
  const objects = [
    ...dates.flatMap((date) => targetHours.map((hour) => pressureObject(date, hour))),
    "/data_spatial/ncep_gfs025/latest.json",
    ...SURFACE_READ_FIELDS.map((field) => `/data_run/ncep_gfs013/2026/12/09/0600Z/${field}.om`),
    "/data_run/ncep_gfs013/2026/12/09/0600Z/meta.json",
    "/data/ncep_gfs013/static/HSURF.om",
    "/data/ncep_gfs025/static/HSURF.om",
  ].map((objectPath, index) => ({ path: objectPath, etag: `"etag-${index}"`, bytes: 100 + index, rangeRequests: 1, rangeBytes: 100 + index }));
  const counters = {};
  const completenessByDate = {};
  for (const date of dates) {
    const coverage = { status: "available", availableSites: CATALOGUE.length, totalSites: CATALOGUE.length, failedSites: 0 };
    counters[date] = {
      cloudSea: [2, 2], fireglow: [1, 1],
      cloudSurfaceCoverage: coverage,
      cloudPressureCoverage: { status: "available", receivedSites: CATALOGUE.length,
        receiptCountsVerified: true, availableSites: CATALOGUE.length, partialSites: 0,
        totalSites: CATALOGUE.length, failedSites: 0 },
      cloudPressureFull17: { completeSites: CATALOGUE.length, totalSites: CATALOGUE.length },
    };
    completenessByDate[date] = {
      cloudSea: {
        surfaceCompleteSites: CATALOGUE.length, usableCompleteSites: CATALOGUE.length,
        full17CompleteSites: CATALOGUE.length, bothCompleteSites: CATALOGUE.length,
        missingSurfaceSiteIds: [], missingPressureSiteIds: [], missingFull17SiteIds: [],
      },
      perSite: Object.fromEntries(CATALOGUE.map((site) => [site.id, {
        surface: { morning: true, evening: true },
        pressure: {
          morning: { expectedHours: 4, usableHours: 4, full17Hours: 4 },
          evening: { expectedHours: 3, usableHours: 3, full17Hours: 3 },
        },
      }])),
    };
  }
  const receipt = {
    input: "batch.json", runAt: RUN_AT, fetchedAt: "2026-12-09T06:30:00Z", completedAt: "2026-12-09T06:32:00Z",
    source: "open-meteo-s3", model: "gfs", dates, cloudSiteCount: CATALOGUE.length,
    surfaceTimeAxis: "om-variable-time-v1",
    catalogueSize: CATALOGUE.length, catalogueHash: catalogueHash(CATALOGUE), contract: CONTRACT,
    referenceByDomain: { ncep_gfs013: RUN_AT, ncep_gfs025: RUN_AT },
    surfaceEncoding: Object.fromEntries(SURFACE_READ_FIELDS.map((field) => [field, ["pfor_delta_2d_int16", 1, 0]])),
    pressureEncoding: Object.fromEntries(PRESSURE_FIELDS.map((field) => [field, ["pfor_delta_2d_int16", 0.975, 0]])),
    sourceObjects: objects, limits: { ...PUBLIC_BATCH_LIMITS }, backoffs: [],
    traffic: { requests: 5000, ranges: 4900, rangeBytes: 20 * 1024 * 1024, seconds: 200 },
    pressureAdjustmentCount: 0, pressureProviderIssueCount: 0, waterGrids: [],
    completeness: { byDate: completenessByDate }, counters,
  };
  return { ...receipt, ...overrides };
}

async function writeState(stateDir, dates, options = {}) {
  await mkdir(path.join(stateDir, "cloudsea"), { recursive: true });
  const receipt = options.receipt ?? makeReceipt(dates, options.receiptOverrides);
  await writeFile(path.join(stateDir, "receipt.json"), JSON.stringify(receipt, null, 2));
  for (const date of dates) {
    const snapshot = options.snapshot?.(date) ?? makeSnapshot(date, options.snapshotOptions);
    await writeFile(path.join(stateDir, "cloudsea", `cloudsea-${date}-gfs.json`), JSON.stringify(snapshot));
  }
  return receipt;
}

async function writeBatch(root, batchId, options = {}) {
  const batchDir = path.join(root, batchId);
  await mkdir(batchDir, { recursive: true });
  await writeFile(path.join(batchDir, "catalogue.json"), JSON.stringify({ cloudSea: CATALOGUE, fireglow: [] }));
  await writeState(path.join(batchDir, "state"), options.dates ?? DATES, options);
  return batchDir;
}

function batchId(index) {
  const hex = index.toString(16).padStart(8, "0");
  return `${hex}-0000-4000-8000-000000000000`;
}

test("Shanghai target dates roll at local midnight", () => {
  assert.deepEqual(targetDates(new Date("2026-12-09T15:59:00Z")), ["2026-12-10", "2026-12-11"]);
  assert.deepEqual(targetDates(new Date("2026-12-09T16:00:00Z")), ["2026-12-11", "2026-12-12"]);
  assert.equal(sameDates(targetDates(new Date("2026-12-09T16:00:00Z")), ["2026-12-10", "2026-12-11"]), false);
});

test("accepts a whole batch with complete ground, 17 levels, provenance and traffic evidence", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1));
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, true, result.issues.join("\n"));
    assert.deepEqual(result.summary.coverageByDate[DATES[0]].coverage, {
      surfaceCompleteSites: 3, pressureCompleteSites: 3, full17CompleteSites: 3, bothCompleteSites: 3,
    });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("requires per-variable OM timestamps even when the file ETags match", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), { receiptOverrides: { surfaceTimeAxis: undefined } });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("逐文件核验")));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a candidate missing target ground hours", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), { snapshotOptions: { missingSurfaceSite: "alpha" } });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("地面目标时次完整地点 2/3")), result.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a candidate missing pressure hours or 17-level completeness", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), { snapshotOptions: { missingPressureSite: "bravo" } });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("17 层压力完整地点 2/3")), result.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects two domains from different GFS runs", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), {
      receiptOverrides: { referenceByDomain: { ncep_gfs013: RUN_AT, ncep_gfs025: "2026-12-09T00:00:00Z" } },
    });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("同一 GFS 起报")), result.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a candidate without original object ETag evidence", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), {
      receiptOverrides: { sourceObjects: [{ path: "/data_spatial/ncep_gfs025/x.om", etag: "", bytes: 1 }] },
    });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("原始对象与 ETag")), result.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a candidate whose provenance run or target times do not match", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), { snapshotOptions: { runMismatchSite: "charlie" } });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("来源证据不足")), result.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("accepts real zero and unscoreable results while keeping counts separate", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), { snapshotOptions: { zeroSite: "alpha", nullSite: "bravo" } });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, true, result.issues.join("\n"));
    assert.deepEqual(result.summary.scoredSitesByDate[DATES[0]], { morning: 2, evening: 2 });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a stale time axis after a Shanghai midnight rollover", () => {
  const before = epochTimes(["2026-12-10", "2026-12-11"]);
  assert.equal(validateBatchTimeAxis(before, ["2026-12-10", "2026-12-11"]).ok, true);
  const after = validateBatchTimeAxis(before, ["2026-12-11", "2026-12-12"]);
  assert.equal(after.ok, false);
  assert.ok(after.failures.some((failure) => failure.includes("绝对时间轴")));
});

test("pointer write is read back and invalid pointer batches fail closed", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const id = batchId(2);
    await writeBatch(root, id);
    await writeActivePointer(root, { batch: id, dates: DATES, activatedAt: "2026-12-09T06:40:00Z" });
    const pointer = await readActivePointer(root);
    assert.equal(pointer.batch, id);
    assert.deepEqual(pointer.dates, DATES);
    const valid = await validateActivePointer({ refreshRoot: root, now: NOW });
    assert.equal(valid.valid, true, valid.issues.join("\n"));

    const snapshotFile = path.join(root, id, "state", "cloudsea", `cloudsea-${DATES[0]}-gfs.json`);
    await writeFile(snapshotFile, JSON.stringify({ ...JSON.parse(await readFile(snapshotFile, "utf8")), date: "2026-12-09" }));
    const invalid = await validateActivePointer({ refreshRoot: root, now: NOW });
    assert.equal(invalid.valid, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a candidate without per-site completeness evidence", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const dir = await writeBatch(root, batchId(1), {
      receiptOverrides: {
        completeness: {
          byDate: Object.fromEntries(DATES.map((date) => [date, {
            cloudSea: {
              surfaceCompleteSites: CATALOGUE.length, usableCompleteSites: CATALOGUE.length,
              full17CompleteSites: CATALOGUE.length, bothCompleteSites: CATALOGUE.length,
              missingSurfaceSiteIds: [], missingPressureSiteIds: [], missingFull17SiteIds: [],
            },
            perSite: {},
          }])),
        },
      },
    });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("逐地点完整性明细不足")), result.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects a candidate missing one target-hour pressure object", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const receipt = makeReceipt(DATES);
    receipt.sourceObjects = receipt.sourceObjects.filter((object) =>
      !object.path.endsWith("2026-12-10T2100.om"));
    const dir = await writeBatch(root, batchId(1), { receiptOverrides: { sourceObjects: receipt.sourceObjects } });
    const result = await qualifyBatchDirectory({ batchDir: dir, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(result.qualified, false);
    assert.ok(result.issues.some((issue) => issue.includes("缺少目标时次压力原始对象")), result.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("records source-directed backoffs and rejects a malformed ledger", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const backoffs = [{ source: "open-meteo-s3", at: "2026-12-09T06:20:00Z",
      status: 429, attempt: 1, waitSeconds: 12.5, retryAfter: "12", reason: "HTTP 429",
      url: "https://openmeteo.s3.amazonaws.com/data_spatial/ncep_gfs025/latest.json" }];
    const good = await writeBatch(root, batchId(1), { receiptOverrides: { backoffs } });
    const accepted = await qualifyBatchDirectory({ batchDir: good, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(accepted.qualified, true, accepted.issues.join("\n"));
    const bad = await writeBatch(root, batchId(2), { receiptOverrides: { backoffs: [{ source: "", at: "invalid" }] } });
    const rejected = await qualifyBatchDirectory({ batchDir: bad, dates: DATES, catalogue: CATALOGUE, now: NOW });
    assert.equal(rejected.qualified, false);
    assert.ok(rejected.issues.some((issue) => issue.includes("退避账本")), rejected.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("consecutive failed refreshes keep the active and previous qualified batch", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-refresh-"));
  const previous = batchId(33);
  await writeBatch(root, previous, { dates: ["2026-12-10", "2026-12-11"] });
  await writeActivePointer(root, { batch: previous, dates: ["2026-12-10", "2026-12-11"], activatedAt: "2026-12-09T06:40:00Z" });
  const current = new Date("2026-12-09T07:00:00Z");
  const pipeline = fakePipeline({ clock: () => current, failFetch: true });
  const refresh = createManualPublicRefresh(root, "http://origin", async () => { throw new Error("must not activate"); }, {
    run: pipeline.run, clock: () => current, initialBatch: previous,
  });
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const started = post(refresh);
      const job = await waitForJob(refresh, started.body.id);
      assert.equal(job.state, "error");
      const pointer = await readActivePointer(root);
      assert.equal(pointer.batch, previous);
      await assert.doesNotReject(readFile(path.join(root, previous, "catalogue.json"), "utf8"));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("retains the active and previous qualified batches under a bound", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  try {
    const ids = [];
    for (let index = 0; index < 6; index += 1) {
      const id = batchId(10 + index);
      ids.push(id);
      await writeBatch(root, id);
    }
    const result = await pruneBatchDirectories(root, {
      keepBatchIds: [ids[4], ids[5]], maxDirectories: 3, maxTotalBytes: 64 * 1024 * 1024,
    });
    assert.equal(result.removed.length, 3);
    assert.equal(result.retainedCount, 3);
    assert.ok(!result.removed.includes(ids[4]));
    assert.ok(!result.removed.includes(ids[5]));
    for (const removed of result.removed) {
      await assert.rejects(readFile(path.join(root, removed, "catalogue.json"), "utf8"));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

function mockResponse() {
  let statusCode = 0;
  let body = "";
  return {
    writeHead(code) { statusCode = code; },
    end(value) { body = String(value ?? ""); },
    result() { return { status: statusCode, body: body ? JSON.parse(body) : null }; },
  };
}

function post(refresh, origin = "http://origin") {
  const response = mockResponse();
  refresh.handle({ method: "POST", headers: { origin, "x-star-weather-mode": "manual-open-meteo-s3" } }, response,
    new URL("http://origin/api/manual-public-weather/refresh"));
  return response.result();
}

function get(refresh, id) {
  const response = mockResponse();
  refresh.handle({ method: "GET", headers: {} }, response,
    new URL("http://origin/api/manual-public-weather/refresh?id=" + encodeURIComponent(id)));
  return response.result();
}

async function waitForJob(refresh, id, predicate = (job) => job.state !== "running") {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const job = get(refresh, id).body;
    if (predicate(job)) return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("job did not settle");
}

function fakePipeline({ failGenerate = false, failFetch = false, onGenerate = null, fireglow = [] } = {}) {
  let pendingDates;
  const runs = [];
  const run = async (command, args, log) => {
    runs.push([command, ...args]);
    await writeFile(log, "fake\n", { flag: "wx" });
    if (args[1] === "catalogue") {
      await writeFile(args[2], JSON.stringify({ cloudSea: CATALOGUE, fireglow }), { flag: "wx" });
      return;
    }
    if (String(args[0]).endsWith("fetch_public_om.py")) {
      if (failFetch) throw new Error("public source unavailable");
      pendingDates = [args[4], args[6]];
      await writeFile(args[2], "{}", { flag: "wx" });
      return;
    }
    if (args[1] === "generate") {
      if (failGenerate) throw new Error("partial state write failed");
      await writeState(args[3], pendingDates, {});
      if (onGenerate) await onGenerate(args[3]);
    }
  };
  return { run, runs, dates: () => pendingDates };
}

test("shared manual requests run one batch, activate it atomically and read the same batch id", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-refresh-"));
  const activations = [];
  let current = new Date("2026-12-09T07:00:00Z");
  const pipeline = fakePipeline({ clock: () => current });
  const activate = async (state, batch, qualification) => {
    activations.push({ state, batch, dates: qualification.dates });
    await writeActivePointer(root, { batch, dates: qualification.dates, activatedAt: current.toISOString() });
  };
  const refresh = createManualPublicRefresh(root, "http://origin", activate, {
    run: pipeline.run, clock: () => current,
  });
  try {
    const first = post(refresh);
    const second = post(refresh);
    assert.equal(first.status, 202);
    assert.equal(second.status, 202);
    assert.equal(first.body.id, second.body.id);
    const job = await waitForJob(refresh, first.body.id);
    assert.equal(job.state, "ready", JSON.stringify(job));
    assert.equal(activations.length, 1);
    const pointer = await readActivePointer(root);
    assert.equal(pointer.batch, first.body.id);
    assert.deepEqual(pointer.dates, job.dates);
    assert.equal(pipeline.runs.length, 3);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a batch that crosses Shanghai midnight is abandoned without changing the pointer", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-refresh-"));
  const previous = batchId(30);
  await writeBatch(root, previous, { dates: ["2026-12-10", "2026-12-11"] });
  await writeActivePointer(root, { batch: previous, dates: ["2026-12-10", "2026-12-11"], activatedAt: "2026-12-09T06:40:00Z" });
  let current = new Date("2026-12-09T15:59:30Z");
  const pipeline = fakePipeline({ clock: () => current, onGenerate: () => { current = new Date("2026-12-09T16:00:30Z"); } });
  const refresh = createManualPublicRefresh(root, "http://origin", async () => { throw new Error("must not activate"); }, {
    run: pipeline.run, clock: () => current, initialBatch: previous,
  });
  try {
    const started = post(refresh);
    const job = await waitForJob(refresh, started.body.id);
    assert.equal(job.state, "error");
    assert.ok(job.error.includes("跨上海午夜"), job.error);
    assert.equal((await readActivePointer(root)).batch, previous);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a partial local write failure keeps the previous qualified batch", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-refresh-"));
  const previous = batchId(31);
  await writeBatch(root, previous, { dates: ["2026-12-10", "2026-12-11"] });
  await writeActivePointer(root, { batch: previous, dates: ["2026-12-10", "2026-12-11"], activatedAt: "2026-12-09T06:40:00Z" });
  const current = new Date("2026-12-09T07:00:00Z");
  const pipeline = fakePipeline({ clock: () => current, failGenerate: true });
  const refresh = createManualPublicRefresh(root, "http://origin", async () => { throw new Error("must not activate"); }, {
    run: pipeline.run, clock: () => current, initialBatch: previous,
  });
  try {
    const started = post(refresh);
    const job = await waitForJob(refresh, started.body.id);
    assert.equal(job.state, "error");
    assert.equal(job.error, "公开气象更新失败，已保留现有批次。");
    assert.equal((await readActivePointer(root)).batch, previous);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a public fetch failure keeps the previous qualified batch", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-refresh-"));
  const previous = batchId(32);
  await writeBatch(root, previous, { dates: ["2026-12-10", "2026-12-11"] });
  await writeActivePointer(root, { batch: previous, dates: ["2026-12-10", "2026-12-11"], activatedAt: "2026-12-09T06:40:00Z" });
  const current = new Date("2026-12-09T07:00:00Z");
  const pipeline = fakePipeline({ clock: () => current, failFetch: true });
  const refresh = createManualPublicRefresh(root, "http://origin", async () => { throw new Error("must not activate"); }, {
    run: pipeline.run, clock: () => current, initialBatch: previous,
  });
  try {
    const started = post(refresh);
    const job = await waitForJob(refresh, started.body.id);
    assert.equal(job.state, "error");
    assert.equal(job.error, "公开气象更新失败，已保留现有批次。");
    assert.equal((await readActivePointer(root)).batch, previous);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("restart reads the same active batch past the fresh window without promoting stale activation", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-gate-"));
  const id = batchId(40);
  await writeBatch(root, id, { dates: DATES });
  await writeActivePointer(root, { batch: id, dates: DATES, activatedAt: "2026-12-09T06:40:00Z" });
  try {
    const restart = await validateActivePointer({ refreshRoot: root, now: NOW + 2 * 60 * 60_000 });
    assert.equal(restart.valid, true, restart.issues.join("\n"));
    assert.equal(restart.pointer.batch, id);
    assert.deepEqual(restart.pointer.dates, DATES);
    const freshActivation = await qualifyBatchDirectory({
      batchDir: path.join(root, id), dates: DATES, catalogue: CATALOGUE,
      now: NOW + 2 * 60 * 60_000, freshMs: PUBLIC_BATCH_LIMITS.freshMs,
    });
    assert.equal(freshActivation.qualified, false);
    assert.ok(freshActivation.issues.some((issue) => issue.includes("30 分钟新鲜上限")), freshActivation.issues.join("\n"));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("two activations, restart and three failed fetches preserve both generations", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "two-batches-"));
  const clock = () => new Date(NOW);
  const activate = (_, batch, q) => writeActivePointer(root, { batch, dates: q.dates, activatedAt: clock().toISOString() });
  function manager(options) {
    return createManualPublicRefresh(root, "http://origin", activate, { clock, run: fakePipeline(options).run });
  }
  const run = async (refresh) => waitForJob(refresh, post(refresh).body.id);
  try {
    const manager1 = manager({});
    const a = await run(manager1);
    const b = await run(manager1);
    assert.equal(a.state, "ready");
    assert.equal(b.state, "ready");
    const receipt = (id) => readFile(path.join(root, id, "state", "receipt.json"), "utf8");
    const original = await receipt(a.id);
    const restarted = manager({ failFetch: true });
    for (let i = 0; i < 4; i++) {
      assert.equal((await run(restarted)).state, "error");
      assert.equal((await readActivePointer(root)).batch, b.id);
      assert.equal(await receipt(a.id), original);
    }
    const pointer = await readActivePointer(root);
    assert.equal(pointer.previous.batch, a.id);
    const c = await run(manager({}));
    assert.equal(c.state, "ready");
    assert.equal((await readActivePointer(root)).previous.batch, b.id);
    console.log("retention", { a: a.id, b: b.id, c: c.id, failures: 4, ...c.retention });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("restart and explicit rollback verify the catalogue, score, age, target dates and immutable bytes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "rollback-"));
  try {
    const a = batchId(11), b = batchId(12);
    const dir = await writeBatch(root, a);
    await writeActivePointer(root, { batch: a, dates: DATES });
    await writeBatch(root, b);
    await writeActivePointer(root, { batch: b, dates: DATES });
    const validate = (options) => validateActivePointer({ refreshRoot: root, now: NOW, ...options });
    assert.equal((await validate({ now: NOW + 6 * 3600_000 })).valid, false);
    assert.equal((await validate({ now: NOW + 24 * 3600_000 })).valid, false);
    assert.equal((await validate({ scoreVersion: "wrong" })).valid, false);
    assert.equal((await validate({ expectedCatalogue: CATALOGUE.slice(1) })).valid, false);
    const previous = await validate({ previous: true });
    assert.equal(previous.valid, true);
    assert.equal(previous.pointer.batch, a);
    const file = path.join(dir, "state", "receipt.json");
    const original = await readFile(file, "utf8");
    await writeFile(file, original + " ");
    assert.equal((await validate({ previous: true })).valid, false);
    assert.equal((await readActivePointer(root)).batch, b);
    await writeFile(file, original);
    await writeActivePointer(root, previous.pointer);
    assert.equal((await validate()).pointer.batch, a);
    assert.equal((await validate({ previous: true })).pointer.batch, b);
    const pointer = path.join(root, "active.json");
    for (const invalid of ['{', '{"batch":"../invalid"}', JSON.stringify({ batch: a, previous: { batch: "../" } })]) {
      await writeFile(pointer, invalid);
      await assert.rejects(validate());
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("refuses a fifth writer when both generations and two readers are protected", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "busy-"));
  try {
    const ids = [1, 2, 3, 4].map(batchId);
    for (const batch of ids) await writeBatch(root, batch);
    for (const batch of ids.slice(2)) await writeActivePointer(root, { batch, dates: DATES });
    const pipeline = fakePipeline({});
    const refresh = createManualPublicRefresh(root, "http://origin", assert.fail, {
      run: pipeline.run, clock: () => new Date(NOW), readers: () => ids.slice(0, 2),
    });
    const job = await waitForJob(refresh, post(refresh).body.id);
    assert.equal(job.state, "error");
    assert.match(job.error, /容量/);
    assert.equal(pipeline.runs.length, 0);
    for (const id of ids) await readFile(path.join(root, id, "catalogue.json"));
    assert.equal((await readActivePointer(root)).batch, ids[3]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("a failed backend handover cannot publish or displace the live batch", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "handover-"));
  try {
    const batch = batchId(55);
    await writeBatch(root, batch);
    await writeActivePointer(root, { batch, dates: DATES });
    const original = (await readActivePointer(root)).text;
    const refresh = createManualPublicRefresh(root, "http://origin", async () => {
      throw new Error("standby failed");
    }, { run: fakePipeline({}).run, clock: () => new Date(NOW) });
    assert.equal((await waitForJob(refresh, post(refresh).body.id)).state, "error");
    assert.equal((await readActivePointer(root)).text, original);
    const seed = path.join(root, batch, "state");
    const check = () => qualifyBatchDirectory({ batchDir: seed, stateDir: seed, catalogue: CATALOGUE, dates: DATES, now: NOW });
    assert.equal((await check()).qualified, true);
    await writeFile(path.join(seed, "receipt.json"), "{");
    assert.equal((await check()).qualified, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("regional rows and catalogue placeholders are not evidence of full Fireglow coverage", () => {
  const fireglow = Object.fromEntries(CATALOGUE.map(site => [site.id, site]));
  const batch = { fireglow, fireglowScope: "catalogue", cloudSeaScope: "catalogue" };
  assert.equal(inspectFireglowScope({ fireglow }, CATALOGUE).fireglowScope, "regional");
  assert.throws(() => inspectFireglowScope({ ...batch, tile: [1, 2] }, CATALOGUE), /catalogue/);
  assert.throws(() => inspectFireglowScope({ ...batch, fireglow: { ...fireglow, alpha: fireglow.bravo } }, CATALOGUE), /grid/);
  assert.throws(() => inspectFireglowScope({ ...batch, fireglow: { alpha: fireglow.alpha } }, CATALOGUE), /catalogue/);
  assert.throws(() => inspectFireglowScope({ ...batch, fireglowScope: "all" }, CATALOGUE), /scope/);
  const receipt = { ...inspectFireglowScope(batch, CATALOGUE), runAt: RUN_AT, fetchedAt: RUN_AT };
  const date = DATES[0];
  const byId = make => Object.fromEntries(CATALOGUE.map(site => [site.id, make(site)]));
  const snapshot = { date, model: "gfs", sites: byId(() => ({ morning: {}, evening: {} })),
    sourceQuality: { bySite: byId(() => ({ status: "available" })) },
    provenance: { sourcesBySite: byId(site => [{ providerRunAt: RUN_AT, sourceFetchedAt: RUN_AT,
      nativeGrid: { ...site, providerModel: "ncep_gfs013" },
      effectiveTimes: Array.from({ length: 24 }, (_, h) => date + "T" + String(h).padStart(2, "0") + ":00"),
    }]) } };
  validateFireglowTrial(receipt, CATALOGUE, snapshot, date, false);
  assert.throws(() => validateFireglowTrial(receipt, CATALOGUE, snapshot, date, true), /read-only/);
  assert.throws(() => validateFireglowTrial(receipt, CATALOGUE, snapshot, DATES[1], false), /mismatch/);
  snapshot.provenance.sourcesBySite.alpha = [];
  assert.throws(() => validateFireglowTrial(receipt, CATALOGUE, snapshot, date, false), /alpha/);
});

test("a failed pointer replacement leaves the target and unrelated files untouched", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "star-pointer-"));
  try {
    // A directory at the target forces a real, platform-independent rename failure.
    await mkdir(path.join(root, "active.json"));
    await writeFile(path.join(root, "keep.tmp"), "keep");
    await assert.rejects(restoreActivePointer(root, '{"v":1}'));
    assert.deepEqual((await readdir(root)).sort(), ["active.json", "keep.tmp"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("full manual capture and restart require both Fireglow dates, exact catalogue and sources", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "batch-full-"));
  const fullCatalogue = { cloudSea: CATALOGUE, fireglow: CATALOGUE, scoreVersion: CONTRACT.scoreVersion };
  const clock = () => new Date(NOW);
  let defect = "";
  const pipeline = fakePipeline({ clock, fireglow: CATALOGUE, onGenerate: async (state) => {
    if (defect === "regional") return;
    const receipt = makeReceipt(DATES, {
      fireglowScope: "catalogue", fireglowSiteCount: CATALOGUE.length,
      fireglowCatalogueHash: catalogueHash(CATALOGUE),
    });
    await writeFile(path.join(state, "receipt.json"), JSON.stringify(receipt));
    const dir = path.join(state, "observing");
    await mkdir(dir, { recursive: true });
    const bySite = make => Object.fromEntries(CATALOGUE.map(site => [site.id, make(site)]));
    for (const date of DATES) {
      const snapshot = { date, model: "gfs",
        sites: bySite(site => ({ morning: { score: site.id === "alpha" ? 42 : null },
          evening: { score: site.id === "bravo" ? 0 : null } })),
        sourceQuality: { bySite: bySite(() => ({ status: "available" })) },
        provenance: { sourcesBySite: bySite(site => [{
          nativeGrid: { ...site, providerModel: "ncep_gfs013" },
          providerRunAt: RUN_AT, sourceFetchedAt: receipt.fetchedAt,
          effectiveTimes: Array.from({ length: 24 }, (_, h) => date + "T" + String(h).padStart(2, "0") + ":00"),
        }]) } };
      if (date === DATES[1]) {
        if (defect === "missing") continue;
        if (defect === "station") delete snapshot.sites.alpha;
        if (defect === "wrong-run") snapshot.provenance.sourcesBySite.alpha[0].providerRunAt = receipt.fetchedAt;
        if (defect === "scores") snapshot.sites.bravo.evening.score = null;
      }
      await writeFile(path.join(dir, "fireglow-source-v2-" + date + "-gfs.json"), JSON.stringify(snapshot));
    }
  }});
  const refresh = createManualPublicRefresh(root, "http://origin", async (_, batch, q) =>
    writeActivePointer(root, { batch, dates: q.dates, activatedAt: clock().toISOString() }),
    { clock, fullCatalogue, run: pipeline.run });
  try {
    const ok = await waitForJob(refresh, post(refresh).body.id);
    assert.equal(ok.state, "ready", JSON.stringify(ok));
    assert.ok(pipeline.runs[1].includes("--all-fireglow"));
    const options = { refreshRoot: root, now: NOW, expectedCatalogue: CATALOGUE, fireglowCatalogue: CATALOGUE };
    assert.ok((await validateActivePointer(options)).valid);
    assert.equal((await validateActivePointer({ ...options, fireglowCatalogue: CATALOGUE.slice(1) })).valid, false);
    const initial = await readActivePointer(root);
    for (defect of ["regional", "missing", "station", "wrong-run", "scores"]) {
      const failure = await waitForJob(refresh, post(refresh).body.id);
      assert.equal(failure.state, "error", defect);
      assert.match(failure.error, /火烧云/);
      assert.deepEqual(await readActivePointer(root), initial);
    }
  } finally { refresh.close(); await rm(root, { recursive: true, force: true }); }
});
