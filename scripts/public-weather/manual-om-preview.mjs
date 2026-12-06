import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { access } from "node:fs/promises";
import { isIPv4 } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [runtimePath, statePath, guardPath, candidate, host = "127.0.0.1", externalPort = "18615", internalPort = "18616"] =
  process.argv.slice(2);
const integerPort = (port) => /^[1-9]\d{0,4}$/.test(port) && Number(port) <= 65535;
const privateHost = isIPv4(host) && /^(?:127\.0\.0\.1$|10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host);
if (!runtimePath || !statePath || !guardPath || !/^[a-f0-9]{40}$/.test(candidate ?? "") ||
    !privateHost || !integerPort(externalPort) || !integerPort(internalPort) || externalPort === internalPort) {
  throw new Error("Usage: node manual-om-preview.mjs <standalone> <isolated-state> <offline-guard> <sha> [private-ip] [port] [internal-port]");
}
const observing = resolve(statePath, "observing");
const cloudsea = resolve(statePath, "cloudsea");
const serverPath = resolve(runtimePath, "server.js");
await Promise.all([observing, cloudsea, serverPath, guardPath].map((path) => access(path)));
const backendOrigin = "http://127.0.0.1:" + internalPort;

const child = spawn(process.execPath, ["--require", resolve(guardPath), serverPath], {
  cwd: resolve(runtimePath),
  env: {
    ...process.env,
    NODE_OPTIONS: "",
    E2E_OFFLINE: "1",
    E2E_OFFLINE_AUDIT: resolve(statePath, "blocked-network.jsonl"),
    HOSTNAME: "127.0.0.1",
    PORT: internalPort,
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

const publicOrigin = "http://" + host + ":" + externalPort;
const snapshots = new Set(["/api/cloudsea/snapshot", "/api/fireglow/snapshot"]);
const proxy = createServer((incoming, outgoing) => {
  if (!["GET", "HEAD"].includes(incoming.method)) {
    outgoing.writeHead(405).end();
    return;
  }
  const url = new URL(incoming.url ?? "/", backendOrigin);
  if (url.origin !== backendOrigin) {
    outgoing.writeHead(400).end();
    return;
  }
  const snapshot = snapshots.has(url.pathname);
  if (snapshot) {
    url.searchParams.delete("refresh");
    url.searchParams.set("cache_only", "1");
    if (url.pathname.includes("cloudsea")) url.searchParams.set("allow_partial", "1");
  }

  const upstream = request(url, {
    method: incoming.method,
    headers: { ...incoming.headers, host: url.host },
  }, (response) => {
    const headers = { ...response.headers, "x-star-weather-mode": "manual-open-meteo-s3" };
    if (snapshot) headers["cache-control"] = "no-store";
    outgoing.writeHead(response.statusCode, headers);
    response.pipe(outgoing);
  });
  upstream.setTimeout(10_000, () => upstream.destroy());
  upstream.on("error", () => {
    if (!outgoing.headersSent) outgoing.writeHead(502);
    outgoing.end();
  });
  outgoing.on("close", () => upstream.destroy());
  upstream.end();
});

function shutdown() {
  proxy.close();
  child.kill();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
child.on("exit", () => proxy.close());
proxy.on("error", (error) => {
  shutdown();
  console.error(error);
  process.exitCode = 1;
});

try {
  for (let i = 0; i < 35; i++) {
    if (child.exitCode !== null) throw new Error("Standalone did not start");
    let health = null;
    try {
      const response = await fetch(backendOrigin + "/healthz", { signal: AbortSignal.timeout(700) });
      if (response.ok) health = await response.json();
    } catch {}
    if (!health) {
      await delay(350);
      continue;
    }
    if (health.buildRevision !== candidate) throw new Error("Wrong application revision");
    proxy.listen(Number(externalPort), host, () => console.log("Manual Open-Meteo AWS preview " + publicOrigin + " " + candidate));
    break;
  }
  if (!proxy.listening && child.exitCode !== null) throw new Error("Standalone exited");
  if (!proxy.listening) {
    await delay(100);
    if (!proxy.listening) throw new Error("Standalone health verification timed out");
  }
} catch (error) {
  shutdown();
  throw error;
}
