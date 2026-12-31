import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer, request } from "node:http";
import { access, mkdir, readFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createManualPublicRefresh } from "./manual-om-refresh.mjs";
import { localOwner, manualJournal } from "./manual-owner.mjs";
import {
  PUBLIC_BATCH_RETENTION,
  qualifyBatchDirectory,
  qualificationMessage,
  readActivePointer,
  restoreActivePointer,
  sameDates,
  targetDates,
  validateActivePointer,
  validateFireglowCatalogue,
  validateFireglowTrial,
  writeActivePointer,
} from "./batch-qualification.mjs";

const [runtimePath, statePath, guardPath, candidate, host = "127.0.0.1", externalPort = "18615", internalPort = "18616",
  standbyPort, refreshPath, flag, ...extra] = process.argv.slice(2);
const fullManual = flag === "--all-fireglow";
const integerPort = (port) => /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;
const privateHost = isIPv4(host) && /^(?:127\.0\.0\.1$|10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host);
const ports = [externalPort, internalPort, ...(standbyPort ? [standbyPort] : [])];
if (!runtimePath || !statePath || !guardPath || !/^[a-f0-9]{40}$/.test(candidate ?? "") ||
    !privateHost || ports.some((port) => !integerPort(port)) || new Set(ports).size !== ports.length ||
    Boolean(standbyPort) !== Boolean(refreshPath) || extra.length || (flag !== undefined && !fullManual)) {
  throw new Error("Usage: node manual-om-preview.mjs <standalone> <isolated-state> <offline-guard> <sha> [private-ip] [port] [internal-port] [standby-port refresh-directory [--all-fireglow]]");
}
const serverPath = resolve(runtimePath, "server.js");
const publicOrigin = "http://" + host + ":" + externalPort;
const refreshRoot = refreshPath ? resolve(refreshPath) : null;
const ownerFile = process.env.STARPHOTO_MANUAL_OWNER_FILE;
const owner = refreshRoot && fullManual && ownerFile ? localOwner(ownerFile, externalPort) : null;
const pointer = refreshRoot && resolve(refreshRoot, "active.json");
const snapshots = new Set(["/api/cloudsea/snapshot", "/api/fireglow/snapshot"]);
const backends = new Set();
let closing = false;
let active;

async function startBackend(state, port, batch) {
  const observing = resolve(state, "observing");
  const cloudsea = resolve(state, "cloudsea");
  await Promise.all([observing, cloudsea, serverPath, guardPath].map((path) => access(path)));
  if (closing) throw new Error("Preview is shutting down");
  const child = spawn(process.execPath, ["--require", resolve(guardPath), serverPath], {
    cwd: resolve(runtimePath),
    env: {
      ...process.env,
      NODE_OPTIONS: "",
      E2E_OFFLINE: "1",
      E2E_OFFLINE_AUDIT: resolve(state, "blocked-network.jsonl"),
      HOSTNAME: "127.0.0.1",
      PORT: port,
      NODE_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_BUILD_REVISION: candidate,
      BUILD_REVISION: candidate,
      OBSERVING_SNAPSHOT_DIR: observing,
      STARPHOTO_CLOUDSEA_SNAPSHOT_DIR: cloudsea,
      STARPHOTO_CLOUDSEA_RANGE_EXPERIMENT: "0",
      OPEN_METEO_API_KEY: "",
    },
    stdio: "inherit",
    windowsHide: true,
  });
  const backend = { child, port, origin: "http://127.0.0.1:" + port, batch, readers: 0, retired: false };
  backends.add(backend);
  let startError;
  child.once("error", (error) => { startError = error; });
  child.once("close", () => backends.delete(backend));
  try {
    for (let attempt = 0; attempt < 35; attempt++) {
      if (startError || child.exitCode !== null || child.signalCode !== null || closing) {
        throw startError ?? new Error("Standalone did not start");
      }
      const health = await fetch(backend.origin + "/healthz", { signal: AbortSignal.timeout(700) })
        .then((response) => response.ok ? response.json() : null).catch(() => null);
      if (health) {
        if (health.buildRevision !== candidate) throw new Error("Wrong application revision");
        return backend;
      }
      await delay(350);
    }
    throw new Error("Standalone health verification timed out");
  } catch (error) {
    child.kill();
    throw error;
  }
}

function drain(backend) {
  if (backend.retired && backend.readers === 0) backend.child.kill();
}

let fireglowCatalogue;
async function verifyBackendBatch(backend, dates, qualification) {
  const { contract } = qualification.summary;
  for (const date of dates) {
    const response = await fetch(
      backend.origin + "/api/cloudsea/snapshot?date=" + encodeURIComponent(date) + "&model=gfs&cache_only=1&allow_partial=1",
      { signal: AbortSignal.timeout(15_000) },
    );
    const body = await response.json().catch(() => null);
    if (!response.ok || !body || body.date !== date || body.model !== "gfs" ||
        body.scoreVersion !== contract?.scoreVersion ||
        body.surface?.availableSites !== body.surface?.totalSites ||
        body.pressure?.availableSites !== body.pressure?.totalSites) {
      throw new Error("新批读回日期或覆盖不一致：" + date);
    }
    if (fireglowCatalogue) {
      const fire = await fetch(backend.origin + "/api/fireglow/snapshot?date=" + date + "&model=gfs&cache_only=1",
        { signal: AbortSignal.timeout(15_000) });
      if (!fire.ok) throw new Error("火烧云全目录读回失败：" + date);
      validateFireglowCatalogue(qualification.receipt, fireglowCatalogue, await fire.json(), date);
    }
  }
}

async function activate(state, batch, qualification, check) {
  if (!qualification?.qualified || qualification.batchId !== batch ||
      !Array.isArray(qualification.dates) || qualification.dates.length !== 2) {
    throw new Error(qualificationMessage(qualification));
  }
  if (!sameDates(qualification.dates, targetDates())) {
    throw new Error("公开气象批次跨上海午夜，已放弃启用");
  }
  const previousPointerText = await readFile(pointer, "utf8").catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const port = active.port === internalPort ? standbyPort : internalPort;
  const next = await startBackend(state, port, batch);
  try {
    await verifyBackendBatch(next, qualification.dates, qualification);
    if (!sameDates(qualification.dates, targetDates())) {
      throw new Error("公开气象批次跨上海午夜，已放弃启用");
    }
    const pointerBody = {
      batch,
      dates: [...qualification.dates],
      activatedAt: new Date().toISOString(),
      qualification: {
        runAt: qualification.summary?.runAt,
        traffic: qualification.summary?.traffic,
        coverageByDate: qualification.summary?.coverageByDate,
      },
    };
    check();
    await writeActivePointer(refreshRoot, pointerBody);
    const readBack = await readActivePointer(refreshRoot);
    if (!readBack || readBack.batch !== batch || !sameDates(readBack.dates, qualification.dates)) {
      throw new Error("活动指针读回批号或日期不一致");
    }
    check();
  } catch (error) {
    await restoreActivePointer(refreshRoot, previousPointerText).catch(() => undefined);
    next.child.kill();
    throw error;
  }
  next.dates = qualification.dates;
  next.state = state;
  next.fetchedAt = Date.parse(qualification.receipt.fetchedAt);
  const previous = active;
  active = next;
  previous.retired = true;
  drain(previous);
}

let manual = null;
let nightPreview = null;
let fullTrial = false;
function serve(incoming, outgoing) {
  const backend = active;
  let url;
  try {
    url = new URL(incoming.url ?? "/", backend.origin);
  } catch {
    outgoing.writeHead(400).end();
    return;
  }
  if (url.origin !== backend.origin) return outgoing.writeHead(400).end();
  if (url.pathname.startsWith("/api/manual-public-weather/")) {
    const send = (status, body) => {
      outgoing.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      outgoing.end(JSON.stringify(body));
    };
    if (owner && url.pathname.endsWith("/session")) return owner.login(incoming, outgoing);
    if (url.pathname.endsWith("/access") && incoming.method === "GET") {
      return send(200, { owner: Boolean(owner?.authorized(incoming)), fetchedAt: backend.fetchedAt });
    }
    if (!manual || !owner?.authorized(incoming)) return send(401, { error: "手机端只读。请在电脑上打开逐星本机更新页。" });
    if (url.pathname !== "/api/manual-public-weather/refresh") return send(404, {});
    if (incoming.headers["transfer-encoding"] || incoming.headers["content-encoding"] ||
        Number(incoming.headers["content-length"] ?? 0) !== 0) return send(413, { error: "更新请求不能携带数据" });
    try { return manual.handle(incoming, outgoing, url); }
    catch (error) {
      return send(error.limited ? 429 : 503, { error: error.limited ? error.message : "任务记录不可用，已暂停更新。" });
    }
  }
  if (!["GET", "HEAD"].includes(incoming.method)) return outgoing.writeHead(405).end();
  const night = nightPreview?.(url);
  if (night) {
    outgoing.writeHead(night.error ? 404 : 200, {
      "content-type": "application/json", "cache-control": "no-store",
      "x-star-weather-mode": "manual-open-meteo-s3-night", "x-forecast-model": "gfs",
      "x-data-stale": String(night.metadata?.stale ?? Boolean(night.error)),
    });
    return outgoing.end(incoming.method === "HEAD" ? undefined : JSON.stringify(night));
  }
  // This backend is offline. Read the staged map grid through its existing
  // disk-cache path instead of attempting a provider refresh on every visit.
  if (url.pathname === "/api/forecast") {
    url.searchParams.delete("refresh");
    url.searchParams.set("cache_only", "1");
  }
  const snapshot = snapshots.has(url.pathname);
  if (snapshot) {
    if (Date.now() - backend.fetchedAt > PUBLIC_BATCH_RETENTION.maxAgeMs ||
        !sameDates(backend.dates, targetDates()) || !backend.dates.includes(url.searchParams.get("date"))) {
      outgoing.writeHead(404, { "content-type": "application/json", "cache-control": "no-store" });
      outgoing.end(JSON.stringify({ error: "该日期无合格批次，请更新数据" }));
      return;
    }
    url.searchParams.delete("refresh");
    url.searchParams.set("cache_only", "1");
    if (url.pathname.includes("cloudsea")) url.searchParams.set("allow_partial", "1");
  }

  backend.readers++;
  const upstream = request(url, {
    method: incoming.method,
    headers: { ...Object.fromEntries(Object.entries(incoming.headers)
      .filter(([name]) => !["cookie", "authorization", "x-forwarded-host"].includes(name))), host: url.host },
  }, (response) => {
    const headers = { ...response.headers, "x-star-weather-mode": "manual-open-meteo-s3" };
    if (snapshot) {
      headers["cache-control"] = "no-store";
      headers["x-star-weather-batch"] = backend.batch;
      if (fullTrial) headers["x-star-fireglow-scope"] = "catalogue";
    }
    outgoing.writeHead(response.statusCode, headers);
    response.pipe(outgoing);
  });
  upstream.setTimeout(10_000, () => upstream.destroy());
  upstream.on("error", () => {
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  });
  outgoing.on("close", () => {
    upstream.destroy();
    backend.readers--;
    drain(backend);
  });
  upstream.end();
}
const proxy = createServer(serve);
const local = owner && host !== "127.0.0.1" ? createServer(serve) : null;

function shutdown() {
  closing = true;
  manual?.close();
  proxy.close();
  local?.close();
  for (const backend of backends) backend.child.kill();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
local?.on("error", (error) => { shutdown(); console.error(error.message); process.exitCode = 1; });
proxy.on("error", (error) => {
  shutdown();
  console.error(error);
  process.exitCode = 1;
});

try {
  let seed = statePath;
  let batch = "initial";
  const expected = JSON.parse(execFileSync(process.execPath, [
    fileURLToPath(new URL("adapter.mjs", import.meta.url)), "catalogue", "-",
  ], { encoding: "utf8", windowsHide: true }));
  fireglowCatalogue = fullManual ? expected.fireglow : undefined;
  if (process.env.STARPHOTO_MANUAL_NIGHT_FILE) {
    const { loadNightPreview } = await import("./night-preview.mjs");
    nightPreview = await loadNightPreview(process.env.STARPHOTO_MANUAL_NIGHT_FILE, expected.fireglow);
  }
  const previous = process.env.STARPHOTO_RESTORE_PREVIOUS === "1";
  if (previous && !refreshRoot) throw new Error("恢复上一批需要指定写入目录");
  let selected;
  if (refreshRoot) {
    await mkdir(refreshRoot, { recursive: true });
    const validation = await validateActivePointer({
      refreshRoot, previous, expectedCatalogue: expected.cloudSea, fireglowCatalogue, scoreVersion: expected.scoreVersion,
    });
    if (!validation.valid) {
      throw new Error("活动公开天气批次未通过启用资格校验：" + validation.issues.slice(0, 4).join("；"));
    }
    if (validation.pointer) {
      selected = validation;
      batch = validation.pointer.batch;
      seed = resolve(refreshRoot, batch, "state");
    }
  }
  const dates = targetDates();
  const qualification = selected?.qualification ?? await qualifyBatchDirectory({
    batchDir: seed, stateDir: seed, catalogue: expected.cloudSea, fireglowCatalogue, dates, freshMs: PUBLIC_BATCH_RETENTION.maxAgeMs,
  });
  if (!qualification.qualified || qualification.summary.contract.scoreVersion !== expected.scoreVersion) {
    throw new Error("初始批次不合格或评分版本不符：" + qualificationMessage(qualification));
  }
  fullTrial = (qualification.receipt.fireglowScope ?? "regional") !== "regional";
  if (fullTrial && !selected) batch = "catalogue-" + qualification.receipt.fetchedAt;
  if (fullTrial && !fullManual) {
    for (const date of dates) {
      const fire = JSON.parse(await readFile(resolve(seed, "observing", "fireglow-source-v2-" + date + "-gfs.json"), "utf8"));
      validateFireglowTrial(qualification.receipt, expected.fireglow, fire, date, Boolean(refreshRoot));
    }
  }
  active = await startBackend(seed, internalPort, batch);
  await verifyBackendBatch(active, dates, qualification);
  if (!sameDates(dates, targetDates())) throw new Error("启动时已跨上海午夜");
  active.dates = dates;
  active.state = seed;
  active.fetchedAt = Date.parse(qualification.receipt.fetchedAt);
  if (previous) await writeActivePointer(refreshRoot, selected.pointer);
  manual = owner ? createManualPublicRefresh(refreshRoot, owner.origin, activate, {
    journal: manualJournal(refreshRoot),
    previousReceipt: () => resolve(active.state, "receipt.json"),
    fullCatalogue: fullManual ? expected : undefined,
    readers: () => [...backends].filter(backend => backend.readers > 0).map(backend => backend.batch),
  }) : null;
  local?.listen(Number(externalPort), "127.0.0.1");
  proxy.listen(Number(externalPort), host, () => console.log("Manual Open-Meteo AWS preview " + publicOrigin + " " + candidate));
} catch (error) {
  shutdown();
  throw error;
}
