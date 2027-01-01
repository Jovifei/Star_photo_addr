import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { localOwner, manualJournal } from "./manual-owner.mjs";

function isolated(t) {
  const root = mkdtempSync(join(tmpdir(), "local-standby-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("owner session is bound to local socket, host, secret and expiry", t => {
  const file = join(isolated(t), "owner.html");
  let now = Date.now();
  const owner = localOwner(file, "18631", () => now);
  const req = Object.assign(new EventEmitter(), { method: "POST", setEncoding() {},
    socket: { remoteAddress: "127.0.0.1", localAddress: "127.0.0.1" },
    headers: { host: "127.0.0.1:18631", origin: "null", "content-type": "application/x-www-form-urlencoded", "content-length": "68" } });
  let status;
  const res = { writeHead(code, headers) {
    status = code;
    if (headers) req.headers.cookie = headers["Set-Cookie"].split(";")[0];
    return this;
  }, end() {} };
  assert.equal(owner.authorized(req), false);
  owner.login(req, res);
  req.emit("data", "key=" + readFileSync(file, "utf8").match(/value="([a-f0-9]{64})"/)[1]);
  req.emit("end");
  assert.equal(status, 303);
  assert.equal(owner.authorized(req), true);
  const old = req.headers.cookie;
  req.removeAllListeners();
  owner.login(req, res);
  req.emit("data", "key=" + readFileSync(file, "utf8").match(/value="([a-f0-9]{64})"/)[1]);
  req.emit("end");
  assert.notEqual(req.headers.cookie, old);
  assert.equal(owner.authorized({ ...req, headers: { ...req.headers, cookie: old } }), false);
  assert.equal(owner.authorized(req), true);
  req.socket.remoteAddress = "192.168.0.5";
  assert.equal(owner.authorized(req), false);
  req.socket.remoteAddress = "127.0.0.1";
  req.headers.host = "other:18631";
  assert.equal(owner.authorized(req), false);
  req.headers.host = "127.0.0.1:18631";
  now += 3600_000;
  assert.equal(owner.authorized(req), false);
});

test("20 clicks share one lease, restart cannot relaunch or finish a late task", t => {
  const root = isolated(t);
  const queue = manualJournal(root);
  const now = Date.parse("2026-12-09T01:00Z");
  const jobs = Array.from({ length: 20 }, () => queue.start({ id: randomUUID() }, now));
  assert.equal(new Set(jobs.map(j => j.id)).size, 1);
  assert.equal(manualJournal(root).start({ id: randomUUID() }, now + 1000).id, jobs[0].id);
  assert.throws(() => queue.check(jobs[0], now + 900000));
  assert.throws(() => queue.start({ id: randomUUID() }, now + 900000));
  const next = queue.start({ id: randomUUID() }, now + 2700000);
  assert.throws(() => queue.finish({ ...jobs[0], state: "ready" }, now + 2700000));
  assert.equal(next.starts, 2);
});

test("failed attempts consume the daily allowance, cooldown and corrupt state fail closed", t => {
  const root = isolated(t);
  let now = Date.parse("2026-12-09T01:00Z");
  for (let index = 0; index < 4; index++) {
    const journal = manualJournal(root);
    const job = journal.start({ id: randomUUID() }, now);
    journal.finish({ ...job, state: "error" }, now + 1);
    assert.throws(() => journal.start({ id: randomUUID() }, now + 1000));
    now += 1801000;
  }
  assert.throws(() => manualJournal(root).start({ id: randomUUID() }, now));
  writeFileSync(join(root, "manual-job.json"), "{}");
  assert.throws(() => manualJournal(root).start({ id: randomUUID() }, now + 86400000));
});

test("rejects reversed finish times on write, reload, and clock rollback", t => {
  const root = isolated(t);
  const journal = manualJournal(root);
  const job = journal.start({ id: randomUUID() }, 9000000);
  assert.throws(() => journal.finish({ ...job, state: "error" }, 8999999));
  assert.throws(() => journal.start({ id: randomUUID() }, 8999999));
  assert.equal(journal.read().starts, 1);
  journal.finish({ ...job, state: "ready" }, 9000010);
  assert.throws(() => journal.start({ id: randomUUID() }, 9000002));
  assert.equal(journal.read().starts, 1);
  writeFileSync(join(root, "manual-job.json"), JSON.stringify({ ...job, state: "error", finished: 0 }));
  assert.throws(() => manualJournal(root).start({ id: randomUUID() }, 96000000));
});
