// Local delivery rehearsal. No listener, remote commands or private keys on disk.
import { createHash, sign, verify } from "node:crypto";
import { catalogueHash, isBatchId, sameDates, targetDates } from "./batch-qualification.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const phases = ["morning", "evening"];
const check = condition => { if (!condition) throw new Error("新批未启用：云海交付包验证失败"); };

function payload(q, catalogue, job, now) {
  const { receipt: r, snapshots } = q;
  const { scoreVersion, providerValidationVersion, pressureQualityValidatorVersion } = r.contract;
  check([scoreVersion, providerValidationVersion, pressureQualityValidatorVersion].every(
    v => typeof v === "string" && /^[A-Za-z0-9._-]{1,96}$/.test(v)));
  check(q.qualified && isBatchId(job.id) && job.id === job.batchId && isBatchId(job.challenge) && job.environment === "local" &&
    Number.isSafeInteger(job.issued) && job.issued <= now && now < job.issued + 900_000 &&
    sameDates(r.dates, targetDates(new Date(now))) && sameDates(r.dates, job.dates) &&
    catalogue.length === 54 && new Set(catalogue.map(s => s.id)).size === 54 && r.catalogueHash === catalogueHash(catalogue) &&
    r.contract.scoreVersion === job.scoreVersion && r.referenceByDomain.ncep_gfs013 === r.runAt &&
    r.referenceByDomain.ncep_gfs025 === r.runAt && Date.parse(r.fetchedAt) >= job.issued - 1000 &&
    Date.parse(r.fetchedAt) <= Date.parse(r.completedAt) && Date.parse(r.completedAt) <= now &&
    now - Date.parse(r.fetchedAt) <= 1800_000);
  const days = r.dates.map(date => {
    const snapshot = snapshots[date];
    const generated = Date.parse(snapshot.generatedAt);
    const full = r.completeness.byDate[date];
    check(full.cloudSea.surfaceCompleteSites === 54 && full.cloudSea.usableCompleteSites === 54 &&
      full.cloudSea.full17CompleteSites === 54 && full.cloudSea.bothCompleteSites === 54 &&
      Object.keys(full.perSite).length === 54);
    check(typeof snapshot.generatedAt === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(snapshot.generatedAt) &&
      generated >= Date.parse(r.completedAt) && generated <= now &&
      snapshot.providerValidationVersion === providerValidationVersion &&
      snapshot.pressureQualityValidatorVersion === pressureQualityValidatorVersion &&
      snapshot.surface.availableSites === 54 && snapshot.pressure.availableSites === 54);
    check(snapshot.date === date && snapshot.model === "gfs" && snapshot.scoreVersion === job.scoreVersion &&
      Object.keys(snapshot.sites).length === 54 && snapshot.pressureFull17.completeSites === 54);
    const counts = [0, 0];
    const coverage = phases.map((phase, i) => ({
      phase, expectedHours: i === 0 ? 4 : 3, surfaceSites: 0, pressureSites: 0, full17Sites: 0,
    }));
    const rows = catalogue.map(({ id }) => {
      const windows = phases.map((phase, i) => {
        const { score, summary, peakTime, coverage: hours } = snapshot.sites[id][phase];
        const station = full.perSite[id];
        const profile = station.pressure[phase];
        const expected = coverage[i].expectedHours;
        check(hours.expectedHours === expected && profile.expectedHours === expected &&
          hours.surfaceValidHours === expected && station.surface[phase] === true &&
          hours.pressureHours === expected && profile.usableHours === expected && profile.full17Hours === expected &&
          Number.isInteger(hours.scoreableHours) && hours.scoreableHours >= 0 && hours.scoreableHours <= expected);
        coverage[i].surfaceSites++;
        coverage[i].pressureSites++;
        coverage[i].full17Sites++;
        if (score !== null) {
          check(hours.scoreableHours * 2 > expected);
          check(Number.isFinite(score) && score >= 0 && score <= 100);
          counts[i]++;
        }
        check(peakTime == null || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(peakTime));
        // Never include free-form provider strings, source paths or error messages.
        if (score === null) check(typeof summary === "string" && summary.length);
        return { score, peakTime: peakTime ?? null, reason: score === null ? "insufficient-window" : null,
          scoreableHours: hours.scoreableHours };
      });
      return { id, windows };
    });
    check(counts.every((n, i) => n === r.counters[date].cloudSea[i]));
    return { date, generatedAt: snapshot.generatedAt, counts, coverage, rows };
  });
  const common = phases.map((_, i) => days[0].rows.filter((row, k) =>
    row.windows[i].score !== null && days[1].rows[k].windows[i].score !== null).length);
  const files = days.map(({ date, generatedAt, counts, coverage, rows }) => {
    const data = JSON.stringify(rows);
    return { date, generatedAt, counts, coverage, bytes: Buffer.byteLength(data), sha256: hash(data) };
  });
  const manifest = {
    v: 2, environment: job.environment, jobId: job.id, batchId: job.batchId, challenge: job.challenge, expires: job.issued + 900_000,
    source: "open-meteo-s3", models: ["ncep_gfs013", "ncep_gfs025"], runAt: r.runAt,
    fetchedAt: r.fetchedAt, completedAt: r.completedAt, catalogue: r.catalogueHash, scoreVersion,
    providerValidationVersion, pressureQualityValidatorVersion, evidence: hash(JSON.stringify(r.sourceObjects)),
    files, common, comparable: common.every(n => n >= 2),
  };
  const bytes = Buffer.from(JSON.stringify({ manifest, days }));
  check(bytes.length <= 1_048_576);
  return bytes;
}

export function signPair(qualification, catalogue, job, now, privateKey) {
  const bytes = payload(qualification, catalogue, job, now);
  return { bytes, signature: sign(null, bytes, privateKey) };
}

// Re-derive the allowlisted projection from the validated local originals.
// A separate public receiver would need its own trust and validation boundary.
export function verifyPair(pair, publicKey, qualification, catalogue, job, now) {
  check(pair.bytes.length <= 1_048_576 && pair.signature.length === 64 &&
    verify(null, pair.bytes, publicKey, pair.signature) &&
    pair.bytes.equals(payload(qualification, catalogue, job, now)));
  return JSON.parse(pair.bytes).manifest;
}
