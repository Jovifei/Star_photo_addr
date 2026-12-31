import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { isBatchId, shanghaiDate } from "./batch-qualification.mjs";

const token = () => randomBytes(32).toString("hex");
const ttl = 15 * 60_000;
const cooldown = 30 * 60_000;
const same = (s, secret) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s) &&
  timingSafeEqual(Buffer.from(s), Buffer.from(secret));

// Owner credentials never traverse the LAN. Only a local file can exchange
// the bootstrap secret for a short-lived loopback-only session.
export function localOwner(file, port, clock = Date.now) {
  const origin = "http://127.0.0.1:" + port;
  const path = "/api/manual-public-weather";
  const secret = token();
  let session;
  let issued = 0;
  let until = 0;
  writeFileSync(file, `<!doctype html><html lang="zh"><meta charset="utf-8">
<meta name="referrer" content="no-referrer"><title>逐星 · 本机手动更新</title>
<form method="post" action="${origin}${path}/session">
<input type="hidden" name="key" value="${secret}"><button>进入逐星本机更新页</button></form></html>`,
    { mode: 0o600, flag: "wx" });
  function loopback(req) {
    return req.socket.remoteAddress === "127.0.0.1" && req.socket.localAddress === "127.0.0.1" &&
      req.headers.host === "127.0.0.1:" + port;
  }
  function authorized(req) {
    if (!loopback(req) || !session) return false;
    const now = clock();
    if (now < issued || now >= until) {
      session = undefined;
      return false;
    }
    const value = req.headers.cookie?.split(/;\s*/).find(c => c.startsWith("star_owner="))?.slice(11);
    return same(value, session);
  }
  function login(req, res) {
    if (!loopback(req) || req.method !== "POST" || req.headers.origin !== "null" ||
        req.headers["content-type"] !== "application/x-www-form-urlencoded" ||
        req.headers["content-length"] !== "68" || req.headers["transfer-encoding"] || req.headers["content-encoding"]) {
      return res.writeHead(403).end();
    }
    let body = "";
    req.setEncoding("ascii");
    req.on("data", bytes => { body += bytes; });
    req.on("end", () => {
      if (!body.startsWith("key=") || !same(body.slice(4), secret)) return res.writeHead(403).end();
      session = token();
      issued = clock();
      until = issued + 3600_000;
      res.writeHead(303, {
        "Set-Cookie": "star_owner=" + session + "; HttpOnly; SameSite=Strict; Max-Age=3600; Path=" + path,
        "Cache-Control": "no-store", Location: "/cloudsea?model=gfs",
      }).end();
    });
  }
  return { origin, login, authorized };
}

// Short exclusive filesystem transaction. Malformed state and abandoned
// transaction locks are never interpreted as a fresh allowance.
export function manualJournal(root) {
  const lock = resolve(root, ".manual-lock");
  const file = resolve(root, "manual-job.json");
  function read() {
    if (!existsSync(file)) return null;
    const row = JSON.parse(readFileSync(file, "utf8"));
    if (!isBatchId(row.id) || !Number.isInteger(row.starts) || row.starts < 1 || row.starts > 4 ||
        !Number.isSafeInteger(row.issued) || row.issued < 0 || !["running", "error", "ready", "unchanged"].includes(row.state) ||
        (row.state === "running" ? row.finished !== undefined
          : !Number.isSafeInteger(row.finished) || row.finished < row.issued)) throw new Error("更新记录异常");
    return row;
  }
  function transaction(change) {
    mkdirSync(lock);
    try {
      const previous = read();
      const row = change(previous);
      if (row !== previous) {
        const temp = file + "." + randomUUID();
        writeFileSync(temp, JSON.stringify(row), { flag: "wx", flush: true });
        renameSync(temp, file);
      }
      return row;
    } finally { rmdirSync(lock); }
  }
  function start(job, now) {
    return transaction(old => {
      const today = shanghaiDate(new Date(now));
      const starts = old && shanghaiDate(new Date(old.issued)) === today ? old.starts : 0;
      if (old) {
        if (now < (old.finished ?? old.issued)) throw new Error("时钟异常");
        if (old.state === "running" && now < old.issued + ttl) return old;
        if (now < (old.finished ?? old.issued + ttl) + cooldown || starts >= 4) {
          throw Object.assign(new Error("本机更新需间隔 30 分钟，每天最多 4 次。现有数据已保留。"), { limited: true });
        }
      }
      return { id: job.id, dates: job.dates, issued: now, state: "running", starts: starts + 1 };
    });
  }
  function check(job, now) {
    const row = read();
    if (row?.id !== job.id || row.state !== "running" || now < row.issued || now >= row.issued + ttl) {
      throw new Error("新批未启用：任务已失效");
    }
  }
  function finish(job, now) {
    transaction(old => {
      if (old?.id !== job.id || old.state !== "running") throw new Error("任务已失效");
      if (!Number.isSafeInteger(now) || now < old.issued) throw new Error("时钟异常");
      return { ...old, state: job.state, finished: now, error: job.error };
    });
  }
  return { start, finish, read, check };
}
