
import { createRequire } from "node:module";
import { inspectFireglowScope } from "./batch-qualification.mjs";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { normalizeOmNativeElevation, normalizeOmPressurePercentage } from "./om-encoding.mjs";

const repo = resolve(process.env.STARPHOTO_SOURCE_ROOT ?? fileURLToPath(new URL("../..", import.meta.url)));
const require = createRequire(repo + "/package.json");
const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
const server = await createServer({
  root: repo,
  configFile: false,
  resolve: { alias: { "@": repo + "/src" } },
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: "custom",
  cacheDir: resolve(process.env.STARPHOTO_PROGRAM_CACHE_DIR ?? repo + "/node_modules/.cache/star-public-weather"),
  optimizeDeps: { noDiscovery: true, include: [] },
  logLevel: "error",
});

try {
  const [{ CLOUD_SEA_SITES }, { OBSERVING_SITES }, { buildCloudSeaSnapshot, CLOUD_SEA_SCORE_VERSION },
    { buildFireGlowSnapshot }, { parsePressureForecast }, { PRESSURE_LEVELS },
    { providerFieldRule, validateProviderHourlyFields, isValidProviderValue, PROVIDER_VALIDATION_VERSION },
    { normalizeEpochHours }, { FIRE_GLOW_FRESH_MS },
    { classifyPressureProviderFields, PRESSURE_PROVIDER_QUALITY_SCHEMA, PRESSURE_PROVIDER_VALIDATOR_VERSION },
    { isCompletePressureLevelSample, pressureProfileAt, hasUsablePressureProfile }] = await Promise.all([
    server.ssrLoadModule("/src/lib/cloudseaSites.ts"),
    server.ssrLoadModule("/src/lib/observingSitePresentation.ts"),
    server.ssrLoadModule("/src/lib/cloudsea.ts"),
    server.ssrLoadModule("/src/lib/fireglow.ts"),
    server.ssrLoadModule("/src/lib/pressure.ts"),
    server.ssrLoadModule("/src/lib/pressureLevels.ts"),
    server.ssrLoadModule("/src/lib/providerWeatherIntegrity.ts"),
    server.ssrLoadModule("/src/lib/absoluteForecastTime.ts"),
    server.ssrLoadModule("/src/lib/fireglowQuality.ts"),
    server.ssrLoadModule("/src/lib/pressureProviderIntegrity.ts"),
    server.ssrLoadModule("/src/lib/pressureIntegrity.ts"),
  ]);

  const [command, inputArg, outputArg] = process.argv.slice(2);
  if (command === "catalogue") {
    if (!inputArg) throw new Error("Usage: node adapter.mjs catalogue <new-output.json>");
    const catalogue = {
      cloudSea: CLOUD_SEA_SITES.map(({ id, latitude, longitude }) => ({ id, latitude, longitude })),
      fireglow: OBSERVING_SITES.map(({ id, latitude, longitude }) => ({ id, latitude, longitude })),
    };
    if (inputArg === "-") {
      console.log(JSON.stringify({ ...catalogue, scoreVersion: CLOUD_SEA_SCORE_VERSION }));
    } else {
      const output = resolve(inputArg);
      await writeFile(output, JSON.stringify(catalogue, null, 2), { flag: "wx" });
      console.log(JSON.stringify({ output, cloudSea: CLOUD_SEA_SITES.length, fireglow: OBSERVING_SITES.length }));
    }
  } else if (command === "generate") {
    if (!inputArg || !outputArg) throw new Error("Usage: node adapter.mjs generate <batch.json> <empty-output-directory>");
    const batch = JSON.parse(await readFile(resolve(inputArg), "utf8"));
    if (batch.version !== 1 || batch.source !== "open-meteo-s3" || batch.model !== "gfs") throw new Error("Unknown source identity");
    const fireScope = inspectFireglowScope(batch, OBSERVING_SITES);
    const cloudSiteCount = Object.keys(batch.cloudSea ?? {}).length;
    if (batch.cloudSeaScope === "catalogue" &&
        (cloudSiteCount !== CLOUD_SEA_SITES.length || CLOUD_SEA_SITES.some(({ id }) => !batch.cloudSea[id]))) {
      throw new Error("Full public batch does not match the CloudSea catalogue");
    }
    if (!Number.isFinite(Date.parse(batch.runAt)) || !Number.isFinite(Date.parse(batch.fetchedAt)) ||
        Date.parse(batch.runAt) > Date.parse(batch.fetchedAt) || Date.parse(batch.fetchedAt) > Date.now() + 60000) {
      throw new Error("Invalid run or acquisition time");
    }
    if (!Array.isArray(batch.dates) || batch.dates.length !== 2 ||
        batch.dates.some((day) => !/^\d{4}-\d{2}-\d{2}$/.test(day)) || batch.dates[0] >= batch.dates[1]) {
      throw new Error("Two increasing ISO forecast dates required");
    }
    const consecutive = new Date(Date.parse(batch.dates[0] + "T00:00:00Z") + 86_400_000).toISOString().slice(0, 10);
    if (batch.dates[1] !== consecutive) throw new Error("Forecast dates must be consecutive Shanghai days");
    if (!Array.isArray(batch.times) || batch.times.length !== 48) throw new Error("Missing 48-hour absolute time axis");
    const clocks = normalizeEpochHours(batch.times, "Asia/Shanghai");
    const indexes = Object.fromEntries(batch.dates.map((date) => [
      date, clocks.map((clock, index) => ({ clock, index })).filter(({ clock }) => clock.time.startsWith(date + "T"))
    ]));
    for (const date of batch.dates) {
      const hours = indexes[date].map(({ clock }) => Number(clock.time.slice(11, 13)));
      if (hours.length !== 24 || new Set(hours).size !== 24 ||
          hours.some((hour, index) => hour !== index) ||
          indexes[date].some(({ clock }) => clock.utcOffsetSeconds !== 28800)) {
        throw new Error("Missing matching UTC+08 forecast date " + date);
      }
    }
    const contract = {
      scoreVersion: CLOUD_SEA_SCORE_VERSION,
      providerValidationVersion: PROVIDER_VALIDATION_VERSION,
      pressureQualitySchema: PRESSURE_PROVIDER_QUALITY_SCHEMA,
      pressureQualityValidatorVersion: PRESSURE_PROVIDER_VALIDATOR_VERSION,
      surfaceFields: ["cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "relative_humidity_2m", "wind_speed_10m", "precipitation"],
      surfaceReadFields: ["cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation", "relative_humidity_2m", "wind_u_component_10m", "wind_v_component_10m"],
      pressureFields: PRESSURE_LEVELS.flatMap((level) => [
        "cloud_cover_" + level + "hPa", "relative_humidity_" + level + "hPa",
        "temperature_" + level + "hPa", "geopotential_height_" + level + "hPa",
      ]),
      pressureLevels: [...PRESSURE_LEVELS],
    };
    const catalogueHash = createHash("sha256").update(JSON.stringify(
      CLOUD_SEA_SITES.map(({ id, latitude, longitude }) => [id, Number(latitude), Number(longitude)])
        .sort(([left], [right]) => left.localeCompare(right)),
    )).digest("hex");
    const traffic = batch.traffic;
    if (!traffic || !Number.isInteger(traffic.requests) || !Number.isInteger(traffic.rangeBytes) ||
        !Number.isFinite(traffic.seconds) || traffic.requests > 12_000 ||
        traffic.rangeBytes > 36 * 1024 * 1024 || traffic.seconds > 720) {
      throw new Error("Public source traffic evidence is missing or exceeds the 12-worker / 12,000-request / 36-MiB / 720-second limits");
    }
    const objects = batch.sourceObjects;
    if (!Array.isArray(objects) || objects.length < 10 || objects.some((object) =>
      typeof object?.path !== "string" || !object.path || typeof object?.etag !== "string" ||
      !object.etag || !Number.isFinite(object?.bytes))) {
      throw new Error("Public batch lacks original object / ETag evidence");
    }
    const references = batch.referenceByDomain;
    if (!references ||
        (references.ncep_gfs013 ?? references.surface) !== batch.runAt ||
        (references.ncep_gfs025 ?? references.pressure) !== batch.runAt) {
      throw new Error("Surface and pressure do not share one GFS run");
    }
    if (!batch.surfaceEncoding || Object.keys(batch.surfaceEncoding).length !== contract.surfaceReadFields.length ||
        !batch.pressureEncoding || Object.keys(batch.pressureEncoding).length !== contract.pressureFields.length) {
      throw new Error("Public batch lacks source encoding evidence");
    }

    const surfaceFields = [
      "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "relative_humidity_2m", "wind_speed_10m", "precipitation"
    ];
    const pressureFields = PRESSURE_LEVELS.flatMap((level) => [
      "cloud_cover_" + level + "hPa", "relative_humidity_" + level + "hPa",
      "temperature_" + level + "hPa", "geopotential_height_" + level + "hPa"
    ]);
    const fireFields = ["cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation"];
    const fireOptional = ["visibility", "wind_gusts_10m"];
    const knownUnits = Object.fromEntries([...new Set([...surfaceFields, ...pressureFields,
      ...fireOptional, "temperature_2m", "cloud_cover"])].map((name) => [name, providerFieldRule(name)?.unit]));

    function checkGrid(grid, domain, required) {
      if (!grid || !grid.fields || typeof grid.fields !== "object") throw new Error("Missing " + domain + " data");
      for (const key of ["latitude", "longitude", "elevation"]) {
        if (typeof grid[key] !== "number" || !Number.isFinite(grid[key])) throw new Error("Invalid " + domain + " " + key);
      }
      const elevation = normalizeOmNativeElevation(grid);
      if (Math.abs(grid.latitude) > 90 || Math.abs(grid.longitude) > 180 || elevation < -500 || elevation >= 9999) {
        throw new Error("Out-of-range " + domain + " grid identity");
      }
      for (const field of required) {
        if (!Array.isArray(grid.fields[field])) throw new Error("Missing required field " + domain + " " + field);
      }
      const checked = Object.fromEntries(Object.entries(grid.fields).filter(([field]) => knownUnits[field]));
      const units = { time: "unixtime", ...Object.fromEntries(Object.keys(checked).map((field) => [field, knownUnits[field]])) };
      if (domain === "pressure") {
        // Pressure outliers are classified by the existing pressure validator.
        // parsePressureForecast records each invalid value as a provider issue.
        classifyPressureProviderFields({ time: batch.times, ...checked }, units);
      } else {
        validateProviderHourlyFields({ time: batch.times, ...checked }, units);
      }
      return checked;
    }
    function slice(fields, date) {
      return Object.fromEntries(Object.entries(fields).map(([name, values]) =>
        [name, indexes[date].map(({ index }) => values[index])]));
    }
    function sourceTime(grid) {
      const value = grid.fetchedAt ?? batch.fetchedAt;
      if (!Number.isFinite(Date.parse(value)) || Date.parse(value) < Date.parse(batch.runAt) ||
          Date.parse(value) > Date.now() + 60000) throw new Error("Invalid grid acquisition time");
      return value;
    }
    function sourceMeta(source, grid, fetchedAt, effectiveTimes) {
      return { ...source, sourceFetchedAt: fetchedAt, providerRunAt: batch.runAt,
        transport: "Open-Meteo AWS Open Data", timeZone: "Asia/Shanghai",
        nativeGrid: { providerModel: grid.providerModel, latitude: grid.latitude, longitude: grid.longitude,
          elevationM: normalizeOmNativeElevation(grid), ...(grid.elevation === -999 ? { rawElevationM: -999, terrain: "water" } : {}) },
        effectiveTimes };
    }
    function windowIndexes(date, dateClocks, hours) {
      return hours.map((hour) => dateClocks.findIndex((clock) => clock.time === `${date}T${String(hour).padStart(2, "0")}:00`));
    }
    function surfaceWindowComplete(date, surf, dateClocks, hours) {
      return windowIndexes(date, dateClocks, hours).every((index) =>
        index >= 0 && surfaceFields.every((field) => isValidProviderValue(field, surf[field]?.[index])));
    }
    function pressureWindowStats(date, response, dateClocks, hours) {
      let usableHours = 0;
      let full17Hours = 0;
      for (const index of windowIndexes(date, dateClocks, hours)) {
        const clock = dateClocks[index];
        const profile = response ? pressureProfileAt(response, clock.time, clock.epochSeconds) : null;
        if (profile && hasUsablePressureProfile(profile)) usableHours += 1;
        if (profile && profile.length === PRESSURE_LEVELS.length && profile.every(isCompletePressureLevelSample)) full17Hours += 1;
      }
      return { expectedHours: hours.length, usableHours, full17Hours };
    }

    const generated = [];
    const counters = {};
    const completeness = { byDate: {} };
    const pressureAdjustments = [];
    let pressureProviderIssueCount = 0;
    for (const date of batch.dates) {
      const dateClocks = indexes[date].map(({ clock }) => clock);
      const epochs = dateClocks.map((clock) => clock.epochSeconds);
      const time = dateClocks.map((clock) => clock.time);
      const weather = {};
      const profiles = {};
      const errors = {};
      const siteCompleteness = {};
      for (const site of CLOUD_SEA_SITES) {
        const row = batch.cloudSea?.[site.id];
        if (!row) {
          errors[site.id] = "公开源没有这个点位";
          siteCompleteness[site.id] = {
            surface: { morning: false, evening: false },
            pressure: {
              morning: { expectedHours: 4, usableHours: 0, full17Hours: 0 },
              evening: { expectedHours: 3, usableHours: 0, full17Hours: 0 },
            },
          };
          continue;
        }
        if (row.surface?.providerModel !== "ncep_gfs013" || row.pressure?.providerModel !== "ncep_gfs025") {
          throw new Error("CloudSea domain identity mismatch " + site.id);
        }
        const surf = slice(checkGrid(row.surface, "surface", surfaceFields), date);
        const pressure = slice(checkGrid(row.pressure, "pressure", pressureFields), date);
        for (const [field, values] of Object.entries(pressure)) {
          const encoding = batch.pressureEncoding?.[field];
          pressure[field] = values.map((value, index) => {
            const adjusted = normalizeOmPressurePercentage(field, value, encoding);
            if (adjusted !== value) {
              pressureAdjustments.push({ siteId: site.id, field, effectiveTime: time[index], raw: value, adjusted, encoding });
            }
            return adjusted;
          });
        }
        const surfaceFetchedAt = sourceTime(row.surface);
        const pressureFetchedAt = sourceTime(row.pressure);
        if (Date.now() - Date.parse(surfaceFetchedAt) > FIRE_GLOW_FRESH_MS || Date.now() - Date.parse(pressureFetchedAt) > FIRE_GLOW_FRESH_MS) throw new Error("CloudSea source acquisition is expired " + site.id);
        weather[site.id] = { ...surf, time, sourceFetchedAt: surfaceFetchedAt,
          sourceGrid: { providerModel: row.surface.providerModel, latitude: row.surface.latitude,
            longitude: row.surface.longitude, elevation: normalizeOmNativeElevation(row.surface) } };
        const units = { time: "unixtime", ...Object.fromEntries(Object.keys(pressure).map((name) => [name, knownUnits[name]])) };
        try {
          const result = parsePressureForecast({
            latitude: row.pressure.latitude, longitude: row.pressure.longitude, elevation: normalizeOmNativeElevation(row.pressure),
            timezone: "Asia/Shanghai", utc_offset_seconds: 28800,
            hourly: { time: epochs, ...pressure }, hourly_units: units,
          }, site.id, "gfs", true);
          profiles[site.id] = { ...result, fetchedAt: pressureFetchedAt,
            providerModel: row.pressure.providerModel, requestedLatitude: site.latitude, requestedLongitude: site.longitude };
        } catch (error) {
          errors[site.id] = error.message;
        }
        siteCompleteness[site.id] = {
          surface: {
            morning: surfaceWindowComplete(date, surf, dateClocks, [5, 6, 7, 8]),
            evening: surfaceWindowComplete(date, surf, dateClocks, [17, 18, 19]),
          },
          pressure: {
            morning: pressureWindowStats(date, profiles[site.id], dateClocks, [5, 6, 7, 8]),
            evening: pressureWindowStats(date, profiles[site.id], dateClocks, [17, 18, 19]),
          },
        };
      }
      const cloud = buildCloudSeaSnapshot(date, "gfs", { [date]: weather }, profiles, errors);
      cloud.providerValidationVersion = PROVIDER_VALIDATION_VERSION;
      cloud.source = "Open-Meteo AWS Open Data · NOAA GFS013 地面 / GFS025 压力层";
      for (const [id, sources] of Object.entries(cloud.provenance.sourcesBySite)) {
        const row = batch.cloudSea?.[id];
        cloud.provenance.sourcesBySite[id] = sources.map((source) => {
          const grid = source.dataset === "surface" ? row.surface : row.pressure;
          return sourceMeta(source, grid, sourceTime(grid), source.effectiveTimes);
        });
      }
      for (const response of Object.values(profiles)) {
        for (const profile of Object.values(response.profilesByEpoch ?? {})) {
          for (const sample of profile) pressureProviderIssueCount += sample.providerIssues?.length ?? 0;
        }
      }
      const records = {};
      for (const site of OBSERVING_SITES) {
        const grid = batch.fireglow?.[site.id];
        if (!grid) continue;
        if (grid.providerModel !== "ncep_gfs013") throw new Error("Fireglow domain identity mismatch " + site.id);
        const values = slice(checkGrid(grid, "fireglow", fireFields), date);
        if (fireScope.fireglowScope === "catalogue" && fireFields.some(field =>
          values[field].length !== 24 || !values[field].every(value => isValidProviderValue(field, value)))) {
          throw new Error("Incomplete Fireglow field coverage " + site.id + " " + date);
        }
        const fetchedAt = sourceTime(grid);
        if (Date.now() - Date.parse(fetchedAt) > FIRE_GLOW_FRESH_MS) throw new Error("Fireglow source acquisition is expired " + site.id);
        records[site.id] = { hourly: { ...values, time }, status: "available", fetchedAt, model: "gfs",
          provenance: { sourceFetchedAt: fetchedAt, providerRunAt: batch.runAt } };
      }
      const fire = buildFireGlowSnapshot(date, "gfs", { [date]: records });
      fire.providerValidationVersion = PROVIDER_VALIDATION_VERSION;
      fire.source = "Open-Meteo AWS Open Data · NOAA GFS013 云层与降水 + 太阳高度角";
      for (const [id, sources] of Object.entries(fire.provenance.sourcesBySite)) {
        const grid = batch.fireglow[id];
        fire.provenance.sourcesBySite[id] = sources.map((source) => sourceMeta(source, grid, sourceTime(grid), time));
      }
      if (Date.now() - Date.parse(batch.fetchedAt) > FIRE_GLOW_FRESH_MS) {
        cloud.stale = true;
        fire.stale = true;
      }
      generated.push(
        ["cloudsea/cloudsea-" + date + "-gfs.json", cloud],
        ["observing/fireglow-source-v2-" + date + "-gfs.json", fire],
      );
      const scores = (snapshot, phase) => Object.values(snapshot.sites)
        .filter((site) => Number.isFinite(site[phase]?.score)).length;
      const siteRows = CLOUD_SEA_SITES.map((site) => siteCompleteness[site.id]).filter(Boolean);
      const completeSites = (predicate) => siteRows.filter(predicate).length;
      const surfaceCompleteSites = completeSites((row) => row.surface.morning && row.surface.evening);
      const usableCompleteSites = completeSites((row) =>
        row.pressure.morning.usableHours === row.pressure.morning.expectedHours &&
        row.pressure.evening.usableHours === row.pressure.evening.expectedHours);
      const full17CompleteSites = completeSites((row) =>
        row.pressure.morning.full17Hours === row.pressure.morning.expectedHours &&
        row.pressure.evening.full17Hours === row.pressure.evening.expectedHours);
      const bothCompleteSites = completeSites((row) =>
        row.surface.morning && row.surface.evening &&
        row.pressure.morning.full17Hours === row.pressure.morning.expectedHours &&
        row.pressure.evening.full17Hours === row.pressure.evening.expectedHours);
      if (cloud.pressureFull17?.completeSites !== full17CompleteSites) {
        throw new Error("Pressure 17-level completeness changed between snapshot and receipt");
      }
      completeness.byDate[date] = {
        cloudSea: {
          surfaceCompleteSites, usableCompleteSites, full17CompleteSites, bothCompleteSites,
          missingSurfaceSiteIds: CLOUD_SEA_SITES.filter((site) => {
            const row = siteCompleteness[site.id];
            return !row || !row.surface.morning || !row.surface.evening;
          }).map((site) => site.id),
          missingPressureSiteIds: CLOUD_SEA_SITES.filter((site) => {
            const row = siteCompleteness[site.id];
            return !row || row.pressure.morning.usableHours !== row.pressure.morning.expectedHours ||
              row.pressure.evening.usableHours !== row.pressure.evening.expectedHours;
          }).map((site) => site.id),
          missingFull17SiteIds: CLOUD_SEA_SITES.filter((site) => {
            const row = siteCompleteness[site.id];
            return !row || row.pressure.morning.full17Hours !== row.pressure.morning.expectedHours ||
              row.pressure.evening.full17Hours !== row.pressure.evening.expectedHours;
          }).map((site) => site.id),
        },
        perSite: siteCompleteness,
      };
      counters[date] = { cloudSea: ["morning", "evening"].map((phase) => scores(cloud, phase)),
        fireglow: ["morning", "evening"].map((phase) => scores(fire, phase)),
        cloudSurfaceCoverage: cloud.surface, cloudPressureCoverage: cloud.pressure,
        cloudPressureFull17: cloud.pressureFull17 };
    }
    const root = resolve(outputArg);
    await mkdir(root, { recursive: true });
    if ((await readdir(root)).length) throw new Error("Output directory must be empty");
    for (const [relative, data] of generated) {
      const output = resolve(root, relative);
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, JSON.stringify(data), { flag: "wx" });
    }
    const waterGrids = Object.entries(batch.cloudSea ?? {}).flatMap(([siteId, site]) =>
      ["surface", "pressure"].filter((type) => site[type].elevation === -999).map((type) => ({ siteId, type, raw: -999, adjusted: 0 })));
    const receipt = { input: resolve(inputArg), runAt: batch.runAt, fetchedAt: batch.fetchedAt,
      completedAt: batch.completedAt, source: batch.source, model: batch.model, dates: batch.dates,
      ...fireScope, cloudSiteCount, catalogueSize: CLOUD_SEA_SITES.length, catalogueHash, contract,
      referenceByDomain: batch.referenceByDomain, surfaceEncoding: batch.surfaceEncoding,
      pressureEncoding: batch.pressureEncoding, sourceObjects: objects, limits: batch.limits,
      traffic: batch.traffic, backoffs: Array.isArray(batch.backoffs) ? batch.backoffs : [],
      pressureAdjustmentCount: pressureAdjustments.length,
      pressureProviderIssueCount, waterGrids, completeness, counters };
    await writeFile(resolve(root, "pressure-quantization.json"), JSON.stringify(pressureAdjustments), { flag: "wx" });
    await writeFile(resolve(root, "receipt.json"), JSON.stringify(receipt, null, 2), { flag: "wx" });
    console.log(JSON.stringify(receipt));
  } else {
    throw new Error("Usage: node adapter.mjs catalogue <new-output.json> | generate <batch.json> <empty-output-directory>");
  }
} finally {
  await server.close();
}
