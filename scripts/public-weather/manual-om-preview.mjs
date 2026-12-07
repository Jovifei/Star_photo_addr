import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createManualPublicRefresh } from "./manual-om-refresh.mjs";

const [runtimePath, statePath, guardPath, candidate, host = "127.0.0.1", externalPort = "18615", internalPort = "18616",
  standbyPort, refreshPath] =
  process.argv.slice(2);
const integerPort = (port) => /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;
const privateHost = isIPv4(host) && /^(?:127\.0\.0\.1$|10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host);
const ports = [externalPort, internalPort, ...(standbyPort ? [standbyPort] : [])];
if (!runtimePath || !statePath || !guardPath || !/^[a-f0-9]{40}$/.test(candidate ?? "") ||
    !privateHost || ports.some((port) => !integerPort(port)) || new Set(ports).size !== ports.length ||
    Boolean(standbyPort) !== Boolean(refreshPath)) {
  throw new Error("Usage: node manual-om-preview.mjs <standalone> <isolated-state> <offline-guard> <sha> [private-ip] [port] [internal-port] [standby-port refresh-directory]");
}
const serverPath = resolve(runtimePath, "server.js");
const publicOrigin = "http://" + host + ":" + externalPort;
const refreshRoot = refreshPath ? resolve(refreshPath) : null;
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

async function activate(state, batch) {
  const port = active.port === internalPort ? standbyPort : internalPort;
  const next = await startBackend(state, port, batch);
  try {
    if (closing) throw new Error("Preview is shutting down");
    const temporary = resolve(refreshRoot, batch, "active.json");
    await writeFile(temporary, JSON.stringify({ batch }), { flag: "wx" });
    await rename(temporary, pointer);
  } catch (error) {
    next.child.kill();
    throw error;
  }
  const previous = active;
  active = next;
  previous.retired = true;
  drain(previous);
}

const manual = refreshRoot && createManualPublicRefresh(refreshRoot, publicOrigin, activate);
const proxy = createServer((incoming, outgoing) => {
  const backend = active;
  let url;
  try {
    url = new URL(incoming.url ?? "/", backend.origin);
  } catch {
    outgoing.writeHead(400).end();
    return;
  }
  if (url.origin !== backend.origin) return outgoing.writeHead(400).end();
  if (manual && url.pathname === "/api/manual-public-weather/refresh") {
    manual.handle(incoming, outgoing, url);
    return;
  }
  if (!["GET", "HEAD"].includes(incoming.method)) return outgoing.writeHead(405).end();
  const snapshot = snapshots.has(url.pathname);
  if (snapshot) {
    url.searchParams.delete("refresh");
    url.searchParams.set("cache_only", "1");
    if (url.pathname.includes("cloudsea")) url.searchParams.set("allow_partial", "1");
  }

  backend.readers++;
  const upstream = request(url, {
    method: incoming.method,
    headers: { ...incoming.headers, host: url.host },
  }, (response) => {
    const headers = { ...response.headers, "x-star-weather-mode": "manual-open-meteo-s3" };
    if (snapshot) {
      headers["cache-control"] = "no-store";
      headers["x-star-weather-batch"] = backend.batch;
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
});

function shutdown() {
  closing = true;
  manual?.close();
  proxy.close();
  for (const backend of backends) backend.child.kill();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
proxy.on("error", (error) => {
  shutdown();
  console.error(error);
  process.exitCode = 1;
});

try {
  let seed = statePath;
  let batch = "initial";
  if (refreshRoot) {
    await mkdir(refreshRoot, { recursive: true });
    const saved = await readFile(pointer, "utf8").catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (saved) {
      batch = JSON.parse(saved).batch;
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(batch)) {
        throw new Error("Invalid active public weather batch");
      }
      seed = resolve(refreshRoot, batch, "state");
    }
  }
  active = await startBackend(seed, internalPort, batch);
  proxy.listen(Number(externalPort), host, () => console.log("Manual Open-Meteo AWS preview " + publicOrigin + " " + candidate));
} catch (error) {
  shutdown();
  throw error;
}
