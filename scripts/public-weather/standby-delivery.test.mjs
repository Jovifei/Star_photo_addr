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
  const receipt = { runAt, dates, contract: { scoreVersion }, catalogueHash: catalogueHash(catalogue),
    referenceByDomain: { ncep_gfs013: runAt, ncep_gfs025: runAt }, sourceObjects: [{ path: "private" }],
    fetchedAt: new Date(now).toISOString(), completedAt: new Date(now).toISOString(), counters: {} };
  const q = { qualified: true, receipt, snapshots: {} };
  for (const date of dates) {
    receipt.counters[date] = { cloudSea: [54, 54] };
    const sites = Object.fromEntries(catalogue.map(({ id }) => [id, { morning: { score: 0 }, evening: { score: 42 } }]));
    q.snapshots[date] = { date, model: "gfs", sites, pressureFull17: { completeSites: 54 }, scoreVersion };
  }
  const pair = signPair(q, catalogue, job, now, privateKey);
  const verify = (data = pair, j = job, at = now) => verifyPair(data, publicKey, q, catalogue, j, at);
  assert.deepEqual(verify().common, [54,54]);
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
