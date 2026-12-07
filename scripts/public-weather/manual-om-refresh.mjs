import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const script = (name) => fileURLToPath(new URL(name, import.meta.url));
const mode = "manual-open-meteo-s3";
const shanghaiDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });

function targetDates() {
  const base = Date.parse(shanghaiDate.format(new Date()) + "T00:00:00Z");
  return [1, 2].map((day) => new Date(base + day * 86_400_000).toISOString().slice(0, 10));
}

function run(command, args, log, signal, onLine) {
  return new Promise((resolveRun, reject) => {
    const child = execFile(command, args, { windowsHide: true, timeout: 750_000, maxBuffer: 256 * 1024, signal },
      (error, stdout, stderr) => {
        writeFile(log, stdout + stderr, { flag: "wx" }).then(() => {
          if (error) reject(error);
          else resolveRun();
        }, reject);
      });
    if (onLine) createInterface({ input: child.stdout }).on("line", onLine);
  });
}

export function createManualPublicRefresh(root, origin, activate) {
  const controller = new AbortController();
  const jobs = new Map();
  let running = null;

  async function capture(job) {
    const folder = resolve(root, job.id);
    const catalogueFile = resolve(folder, "catalogue.json");
    const weatherFile = resolve(folder, "weather.json");
    const state = resolve(folder, "state");
    const signal = controller.signal;
    await mkdir(folder);
    await run(process.execPath, [script("adapter.mjs"), "catalogue", catalogueFile], resolve(folder, "catalogue.log"), signal);
    await run("python", [script("fetch_public_om.py"), catalogueFile, weatherFile,
      "--date", job.dates[0], "--date", job.dates[1]], resolve(folder, "fetch.log"), signal, (line) => {
      if (line.startsWith("Pressure valid ")) job.doneHours += 1;
    });
    await run(process.execPath, [script("adapter.mjs"), "generate", weatherFile, state], resolve(folder, "score.log"), signal);
    const catalogue = JSON.parse(await readFile(catalogueFile, "utf8")).cloudSea.length;
    const receipt = JSON.parse(await readFile(resolve(state, "receipt.json"), "utf8"));
    if (job.dates.join() !== targetDates().join() || receipt.dates.join() !== job.dates.join() ||
        receipt.cloudSiteCount !== catalogue || receipt.source !== "open-meteo-s3" ||
        job.dates.some((date) => receipt.counters[date]?.cloudPressureCoverage.receivedSites !== catalogue)) {
      throw new Error("Public batch dates, source or cloud-sea coverage did not match");
    }
    await activate(state, job.id);
    job.state = "ready";
  }

  function handle(incoming, outgoing, url) {
    function send(status, body) {
      outgoing.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      outgoing.end(JSON.stringify(body));
    }

    if (incoming.method === "GET") {
      const job = jobs.get(url.searchParams.get("id"));
      if (job) send(200, job);
      else send(404, { error: "找不到此更新任务" });
      return;
    }
    if (incoming.method !== "POST") return send(405, { error: "方法不支持" });
    if (incoming.headers.origin !== origin || incoming.headers["x-star-weather-mode"] !== mode) {
      return send(403, { error: "请从局域网预览页面手动更新" });
    }
    if (!running) {
      const job = { id: randomUUID(), state: "running", doneHours: 0, totalHours: 14, dates: targetDates() };
      running = job;
      jobs.set(job.id, job);
      if (jobs.size > 8) jobs.delete(jobs.keys().next().value);
      void capture(job).catch((error) => {
        console.error("Public weather refresh failed", job.id, error.message);
        job.state = "error";
        job.error = "公开气象更新失败，已保留现有批次。";
      }).finally(() => { running = null; });
    }
    send(202, running);
  }

  return { handle, close: () => controller.abort() };
}
