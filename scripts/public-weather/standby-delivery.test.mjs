import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";
import { catalogueHash, targetDates } from "./batch-qualification.mjs";
import { signPair, verifyPair } from "./standby-delivery.mjs";

test("two-day delivery binds recipient, challenge, dates, integrity and common scores", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const catalogue = Array.from({ length: 54 }, (_, i) => ({ id: String(i), latitude: i, longitude: 110 }));
  const now = Date.parse("2026-12-09T15:58Z");
  const dates = targetDates(new Date(now));
  const runAt = "2026-12-09T06:00:00Z";
  const scoreVersion = "test";
  const job = { id: randomUUID(), challenge: randomUUID(), issued: now - 1000, environment: "local", dates, scoreVersion };
  job.batchId = job.id;
  const contract = { scoreVersion, providerValidationVersion: "v1", pressureQualityValidatorVersion: "v2" };
  const receipt = { runAt, dates, contract, completeness: { byDate: {} }, catalogueHash: catalogueHash(catalogue),
    referenceByDomain: { ncep_gfs013: runAt, ncep_gfs025: runAt }, sourceObjects: [{ path: "private" }],
    fetchedAt: new Date(now).toISOString(), completedAt: new Date(now).toISOString(), counters: {} };
  const q = { qualified: true, receipt, snapshots: {} };
  for (const date of dates) {
    receipt.counters[date] = { cloudSea: [54, 54] };
    const window = (n, score) => ({ score, coverage: { expectedHours: n, surfaceValidHours: n, pressureHours: n, scoreableHours: n } });
    const pressure = n => ({ expectedHours: n, usableHours: n, full17Hours: n });
    const sites = Object.fromEntries(catalogue.map(({ id }) => [id, { morning: window(4, 0), evening: window(3, 42) }]));
    receipt.completeness.byDate[date] = { cloudSea: {
      surfaceCompleteSites: 54, usableCompleteSites: 54, full17CompleteSites: 54, bothCompleteSites: 54,
    }, perSite: Object.fromEntries(catalogue.map(({ id }) => [id, {
      surface: { morning: true, evening: true }, pressure: { morning: pressure(4), evening: pressure(3) },
    }])) };
    q.snapshots[date] = { date, model: "gfs", sites, pressureFull17: { completeSites: 54 }, ...contract,
      surface: { availableSites: 54 }, pressure: { availableSites: 54 }, generatedAt: receipt.completedAt };
  }
  const pair = signPair(q, catalogue, job, now, privateKey);
  const verify = (data = pair, j = job, at = now) => verifyPair(data, publicKey, q, catalogue, j, at);
  assert.deepEqual(verify().common, [54,54]);
  assert.equal(verify().files[0].coverage[1].full17Sites, 54);
  assert.throws(() => verify(pair, { ...job, batchId: randomUUID() }));
  for (const field of Object.keys(contract)) {
    const invalid = structuredClone(q);
    delete invalid.receipt.contract[field];
    assert.throws(() => signPair(invalid, catalogue, job, now, privateKey));
  }
  for (const change of [
    d => { d.snapshots[dates[1]].generatedAt = "invalid"; },
    d => { d.snapshots[dates[0]].generatedAt = new Date(now + 1).toISOString(); },
    d => { d.snapshots[dates[0]].generatedAt = new Date(now - 1000).toISOString(); },
    d => { d.snapshots[dates[1]].sites["0"].morning.coverage.surfaceValidHours = 3; },
    d => { d.snapshots[dates[0]].sites["0"].morning.coverage.scoreableHours = 2; },
    d => { d.snapshots[dates[1]].sites["0"].evening.coverage.scoreableHours = 1; },
    d => { d.receipt.completeness.byDate[dates[1]].cloudSea.bothCompleteSites = 53; },
    d => { d.receipt.completeness.byDate[dates[0]].perSite["1"].pressure.evening.full17Hours = 2; },
  ]) {
    const invalid = structuredClone(q);
    change(invalid);
    assert.throws(() => signPair(invalid, catalogue, job, now, privateKey));
  }
  const minimum = structuredClone(q);
  minimum.snapshots[dates[0]].sites["0"].morning.coverage.scoreableHours = 3;
  minimum.snapshots[dates[1]].sites["0"].evening.coverage.scoreableHours = 2;
  assert.doesNotThrow(() => signPair(minimum, catalogue, job, now, privateKey));
  assert.equal(pair.bytes.includes("private"), false);
  assert.throws(() => verify(pair, { ...job, challenge: randomUUID() }));
  assert.throws(() => verify(pair, job, now + 120000));
  assert.throws(() => verify(pair, job, now + 900000));
  assert.throws(() => verify({ ...pair, bytes: Buffer.alloc(1048577) }));
  assert.throws(() => verify({ ...pair, signature: Buffer.alloc(64) }));
  q.snapshots[dates[1]].sites["0"].morning.score = 101;
  assert.throws(() => verify());
  delete q.snapshots[dates[1]].sites["0"];
  assert.throws(() => verify());
});
