import { readFile } from "node:fs/promises";
import { weatherModules } from "./weather-modules.mjs";
import { normalizeOmNativeElevation } from "./om-encoding.mjs";

const hour = 3600000;
const source = "Open-Meteo AWS · GFS013/025 · GEFS025 三小时降水概率插值 · 露点、风与天气代码为本地推导";
const surface = ["cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation",
  "showers", "snowfall_water_equivalent", "temperature_2m", "relative_humidity_2m", "boundary_layer_height",
  "wind_u_component_10m", "wind_v_component_10m"];
const coarse = ["wind_gusts_10m", "visibility", "cape", "lifted_index", "convective_inhibition", "categorical_freezing_rain"];

export function verifyNightBatch(batch, catalogue, now = Date.now()) {
  const { runAt, fetchedAt, completedAt, times, anchors, rows, objects, traffic } = batch;
  const run = Date.parse(runAt);
  const start = Date.parse(times[0]);
  const lead = times.length - 82;
  const evening = start + lead * hour;
  const fetched = Date.parse(fetchedAt);
  const end = Date.parse(completedAt);
  if (!(run <= fetched && fetched <= end && end <= now && end - fetched <= 720000 &&
      fetched - run <= 18 * hour && run % (6 * hour) === 0 && run < start - 3 * hour &&
      evening % (24 * hour) === 12 * hour)) {
    throw new Error("Invalid night issue or acquisition time");
  }
  if (lead < 0 || lead > 15 || lead % 3 || times.some((t, i) => Date.parse(t) !== start + i * hour) ||
      anchors.length !== 30 + lead / 3 || anchors.some((t, i) => Date.parse(t) !== start + (i - 1) * 3 * hour)) {
    throw new Error("Incomplete GFS or GEFS time axis");
  }
  if (!(traffic.requests > 0 && traffic.requests <= 12000 && traffic.rangeBytes > 0 &&
      traffic.rangeBytes <= 36 * 1024 * 1024 && traffic.seconds <= 720 && traffic.requestsDuringBackoff === 0)) {
    throw new Error("Night capture traffic limits exceeded");
  }
  const issue = new Date(run).toISOString();
  const prefix = issue.slice(0, 10).replaceAll("-", "/") + "/" + issue.slice(11, 13) + "00Z/";
  const required = ["data/ncep_gfs013/static/HSURF.om",
    ...surface.map(key => "data_run/ncep_gfs013/" + prefix + key + ".om"),
    ...coarse.map(key => "data_run/ncep_gfs025/" + prefix + key + ".om"),
    ...anchors.map(t => "data_spatial/ncep_gefs025/" + prefix + t.slice(0, 13) + "00.om")];
  const ids = new Set(objects.filter(o => o.etag && o.rangeBytes > 0 && o.rangeRequests > 0).map(o => o.path));
  if (required.some(path => !ids.has("https://openmeteo.s3.amazonaws.com/" + path))) {
    throw new Error("Missing source object or mixed model issues");
  }
  if (rows.length !== catalogue.length + 30 ||
      new Set(rows.map(r => r.site.id)).size !== rows.length) throw new Error("Incomplete or duplicate catalogue");
  rows.forEach(({ site, grid, terrain, raw, probabilities }, i) => {
    const expected = catalogue[i];
    if (expected ? (site.id !== expected.id || site.latitude !== expected.latitude || site.longitude !== expected.longitude)
      : site.id !== "grid-" + (i - catalogue.length)) throw new Error("Mismatched night site " + site.id);
    if (!expected) {
      const index = i - catalogue.length;
      const first = rows[catalogue.length].site;
      const last = rows.at(-1).site;
      const lat = first.latitude + Math.floor(index / 6) * (last.latitude - first.latitude) / 4;
      const lon = first.longitude + (index % 6) * (last.longitude - first.longitude) / 5;
      if (!(last.latitude > first.latitude && last.longitude > first.longitude &&
          Math.abs(site.latitude - lat) < 0.000002 && Math.abs(site.longitude - lon) < 0.000002)) {
        throw new Error("Invalid map grid");
      }
    }
    for (const [domain, step, origin] of [["ncep_gfs013", 360 / 3072, -0.11714935 * 1535 / 2], ["ncep_gfs025", 0.25, -90]]) {
      const [y, x, lat, lon] = grid[domain];
      const dy = domain === "ncep_gfs013" ? 0.11714935 : step;
      if (!(Number.isInteger(y) && Number.isInteger(x) && Math.abs(lat - (origin + y * dy)) < 1e-6 &&
            Math.abs(lon - (x * step - 180)) < 1e-6 && Math.abs(site.latitude - lat) <= dy / 2 + 1e-6 &&
            Math.abs(site.longitude - lon) <= step / 2 + 1e-6)) throw new Error("Wrong grid for " + site.id);
    }
    if (!Number.isFinite(terrain) || probabilities.length !== anchors.length ||
        !probabilities.every(v => Number.isFinite(v) && v >= 0 && v <= 100) ||
        [...surface, ...coarse].some(k => raw[k]?.length !== times.length || !raw[k].every(Number.isFinite)) ||
        ["showers", "snowfall_water_equivalent", "boundary_layer_height", "cape", "convective_inhibition"]
          .some(k => raw[k].some(v => v < 0)) || raw.categorical_freezing_rain.some(v => v !== 0 && v !== 1)) {
      throw new Error("Incomplete hourly values for " + site.id);
    }
  });
}

// Three-hour ensemble anchors are preserved exactly. Intervening hours use bounded cubic Hermite interpolation.
export function hourlyProbability(samples, i) {
  const index = Math.floor(i / 3) + 1;
  const t = (i % 3) / 3;
  if (!t) return samples[index];
  const [a, b, c, d] = samples.slice(index - 1, index + 3);
  const left = (c - a) / 2;
  const right = (d - b) / 2;
  const value = b + t * (left + t * (3 * (c - b) - 2 * left - right + t * (2 * (b - c) + left + right)));
  return Math.min(100, Math.max(0, Math.round(value)));
}

// This is a local risk classification, not an observed or provider-issued WMO code.
export function weatherCode(raw, i) {
  const rain = raw.precipitation[i];
  const cloud = raw.cloud_cover[i];
  const showers = raw.showers[i] > 0;
  const snow = raw.snowfall_water_equivalent[i];
  const unstable = raw.cape[i] >= 300 && raw.lifted_index[i] <= 0 && raw.convective_inhibition[i] <= 100;
  if (unstable && (showers || rain >= 1 || raw.cape[i] >= 800)) return 95;
  if (rain > 0 && raw.categorical_freezing_rain[i] >= 1) return rain >= 2.5 ? 67 : 66;
  if (snow > 0) return snow >= 1.2 ? 75 : snow >= 0.3 ? 73 : 71;
  if (rain > 0) {
    if (showers) return rain >= 7.6 ? 82 : rain >= 2.5 ? 81 : 80;
    return rain >= 7.6 ? 65 : rain >= 2.5 ? 63 : rain >= 1.3 ? 61 : 51;
  }
  if (raw.visibility[i] <= 1000) return 45;
  return cloud >= 80 ? 3 : cloud >= 50 ? 2 : cloud >= 20 ? 1 : 0;
}

function toForecast(row, epochs, providerFieldRule) {
  const { raw, probabilities, grid, terrain } = row;
  const [, , latitude, longitude] = grid.ncep_gfs013;
  const u = raw.wind_u_component_10m;
  const v = raw.wind_v_component_10m;
  const hourly = {
    time: epochs,
    ...Object.fromEntries([...surface.slice(0, 5), "relative_humidity_2m", "temperature_2m", "visibility", "wind_gusts_10m"]
      .map(key => [key, raw[key]])),
    wind_speed_10m: u.map((x, i) => Math.hypot(x, v[i])),
    wind_direction_10m: u.map((x, i) => (Math.atan2(-x, -v[i]) * 180 / Math.PI + 360) % 360),
    dew_point_2m: raw.temperature_2m.map((temp, i) => {
      const gamma = Math.log(raw.relative_humidity_2m[i] / 100) + 17.625 * temp / (243.04 + temp);
      return 243.04 * gamma / (17.625 - gamma);
    }),
    precipitation_probability: epochs.map((_, i) => hourlyProbability(probabilities, i)),
    weather_code: epochs.map((_, i) => weatherCode(raw, i)),
  };
  const units = Object.fromEntries(Object.keys(hourly).map(key => [key, key === "time" ? "unixtime" : providerFieldRule(key).unit]));
  const elevation = normalizeOmNativeElevation({ providerModel: "ncep_gfs013", elevation: terrain });
  return { latitude, longitude, elevation, timezone: "Asia/Shanghai", utc_offset_seconds: 28800, hourly, hourly_units: units };
}

export async function loadNightPreview(path, catalogue) {
  const batch = JSON.parse(await readFile(path, "utf8"));
  verifyNightBatch(batch, catalogue);
  const server = await weatherModules();
  try {
    const [sites, forecast, finder, integrity, provider, clock] = await Promise.all([
      "observingSites", "forecast", "stargazingFinderWeather", "forecastIntegrity", "providerWeatherIntegrity", "nighttime",
    ].map(name => server.ssrLoadModule("/src/lib/" + name + ".ts")));
    const { runAt, fetchedAt, rows } = batch;
    const epochs = batch.times.map(t => Date.parse(t) / 1000);
    const samples = rows.map(row => toForecast(row, epochs, provider.providerFieldRule));
    samples.forEach(forecast.validateRawForecast);
    const locations = forecast.normalizeSurfaceForecasts(rows.map(row => row.site), samples, "gfs", fetchedAt, runAt);
    const times = locations[0].hourly.map(h => h.time);
    const dates = times.filter(time => time.endsWith("T20:00")).map(time => time.slice(0, 10));
    if (dates.length !== 4) throw new Error("Expected four complete nights");
    const records = {};
    const coordinates = new Map();
    const key = (lat, lon) => lat.toFixed(6) + "," + lon.toFixed(6);
    const details = { manualNight: true, providerRunAt: runAt, firstHour: times[0], lastHour: times.at(-1) };
    const grid = rows.slice(catalogue.length).map(({ site }) => site);
    locations.forEach((location, i) => {
      if (location.hourly.some(h => integrity.missingNightInputs(h).length)) throw new Error("Invalid hourly inputs");
      coordinates.set(key(location.requestedLatitude, location.requestedLongitude), location);
      if (i >= catalogue.length) return;
      const sample = samples[i];
      const hourly = { ...sample.hourly, time: times };
      finder.validateFinderRawForecast({ ...sample, hourly, hourly_units: { ...sample.hourly_units, time: "iso8601" } });
      records[location.locationId] = { hourly, model: "gfs", status: "available", fetchedAt,
        timezone: location.timezone, utcOffsetSeconds: location.utcOffsetSeconds, provenance: location.provenance };
    });
    const byNight = Object.fromEntries(dates.map(date => [date, records]));
    const snapshots = new Map();
    for (const [i, date] of dates.entries()) {
      for (const days of [1, 3]) {
        if (i + days > dates.length) continue;
        const snapshot = sites.buildObservationSnapshot(date, days, "gfs", byNight);
        if (snapshot.stale || Object.values(snapshot.sites).some(scores =>
          scores.some(score => score.validHours !== 10 || !Number.isFinite(score.score)))) {
          throw new Error("Night scoring incomplete or expired for " + date);
        }
        snapshots.set(date + "/" + days, { ...snapshot, ...details, source });
      }
    }
    const focus = new Map(times.map(time => {
      const scores = {};
      for (const site of sites.OBSERVING_SITES) {
        const score = sites.scoreObservingSiteAtTime(site, records[site.id], time, "gfs");
        if (!Number.isFinite(score.score)) throw new Error("No focus score for " + site.id + " at " + time);
        scores[site.id] = score;
      }
      return [time, scores];
    }));
    const expires = Date.parse(fetchedAt) + integrity.MAX_FORECAST_AGE_MS;
    return (url, now = Date.now()) => {
      const params = url.searchParams;
      if (params.get("model") !== "gfs" || !["/api/observing/snapshot", "/api/forecast", "/api/observing/night-grid"].includes(url.pathname)) return null;
      if ([...params.keys()].some(name => params.getAll(name).length !== 1)) return { error: "参数重复" };
      if (now > expires || now < Date.parse(fetchedAt)) return { error: "夜间免费批次已失效，请在本机重新采集" };
      if (url.pathname === "/api/observing/night-grid") return { samples: grid, ...details, fetchedAt, source };
      if (url.pathname === "/api/forecast") {
        const lat = params.get("latitude")?.split(",");
        const lon = params.get("longitude")?.split(",");
        if (!lat || !lon || lat.length !== lon.length || lat.length > 30 ||
            [...lat, ...lon].some(v => !v.trim() || !Number.isFinite(Number(v)))) return { error: "坐标无效" };
        const points = lat.map((v, i) => coordinates.get(key(Number(v), Number(lon[i]))));
        if (points.some(point => !point)) return { error: "本次离线批次未采集此网格" };
        const metadata = { ...points[0].metadata, ...details, description: source };
        // The API identifies response slots. Two distinct catalogue entries can share coordinates.
        return { metadata, locations: points.map((point, i) => ({ ...point, locationId: "loc-" + i, metadata })) };
      }
      const date = params.get("date");
      const snapshot = snapshots.get(date + "/" + (params.get("days") ?? "1"));
      if (!snapshot) return { error: "该观测夜未包含在本批次中" };
      const time = params.get("time");
      if (time === null) return snapshot;
      if (!focus.has(time) || clock.scoreDateForForecastTime(time, "") !== date) return { error: "时次与观测夜不匹配" };
      return { ...snapshot, focusTime: time, focusScores: focus.get(time) };
    };
  } finally {
    await server.close();
  }
}
