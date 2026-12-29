import { execFile } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { signPair, verifyPair } from "./standby-delivery.mjs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  PUBLIC_BATCH_LIMITS,
  PUBLIC_BATCH_RETENTION,
  catalogueHash,
  isBatchId,
  pruneBatchDirectories,
  qualificationMessage,
  qualifyBatchDirectory,
  readActivePointer,
  sameDates,
  targetDates,
} from "./batch-qualification.mjs";

const script = (name) => fileURLToPath(new URL(name, import.meta.url));
const mode = "manual-open-meteo-s3";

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

export function createManualPublicRefresh(root, origin, activate, options = {}) {
  const controller = new AbortController();
  const jobs = new Map();
  const clock = typeof options.clock === "function" ? options.clock : () => new Date();
  const runCommand = typeof options.run === "function" ? options.run : run;
  let running = null;
  const journal = options.journal;
  const keys = journal && generateKeyPairSync("ed25519");
  let cancel;

  async function prune(reserve = false) {
    const pointer = await readActivePointer(root);
    const keepBatchIds = [pointer?.batch, pointer?.previous?.batch, ...(options.readers?.() ?? [])].filter(isBatchId);
    const result = await pruneBatchDirectories(root, {
      keepBatchIds,
      maxDirectories: PUBLIC_BATCH_RETENTION.maxDirectories - Number(reserve),
      maxTotalBytes: PUBLIC_BATCH_RETENTION.maxTotalBytes - (reserve ? PUBLIC_BATCH_LIMITS.maxBatchBytes : 0),
    });
    if (result.retainedCount > result.limits.maxDirectories || result.retainedBytes > result.limits.maxTotalBytes) {
      throw new Error("新批未启用：受保护批次占用超过容量预算");
    }
    return result;
  }

  async function capture(job) {
    const folder = resolve(root, job.id);
    const challenge = randomUUID();
    const catalogueFile = resolve(folder, "catalogue.json");
    const weatherFile = resolve(folder, "weather.json");
    const state = resolve(folder, "state");
    const abort = new AbortController();
    cancel = () => abort.abort();
    const signal = AbortSignal.any([controller.signal, abort.signal, AbortSignal.timeout(880_000)]);
    const check = () => {
      signal.throwIfAborted();
      journal?.check(job, clock().getTime());
      if (!sameDates(job.dates, targetDates(clock()))) throw new Error("公开气象批次跨上海午夜，已放弃启用");
    };
    await prune(true);
    await mkdir(folder);
    job.stage = "catalogue";
    await runCommand(process.execPath, [script("adapter.mjs"), "catalogue", catalogueFile], resolve(folder, "catalogue.log"), signal);
    const { cloudSea: catalogue, fireglow } = JSON.parse(await readFile(catalogueFile, "utf8"));
    const expected = options.fullCatalogue;
    if (expected && (catalogueHash(catalogue) !== catalogueHash(expected.cloudSea) ||
        catalogueHash(fireglow) !== catalogueHash(expected.fireglow))) {
      throw new Error("新批未启用：两专题目录已变化");
    }
    job.stage = "fetching";
    const previous = journal && options.previousReceipt?.();
    let unchanged = false;
    await runCommand("python", [script("fetch_public_om.py"), catalogueFile, weatherFile,
      ...(previous ? ["--previous-receipt", previous] : []),
      "--date", job.dates[0], "--date", job.dates[1], ...(expected ? ["--all-fireglow"] : [])],
      resolve(folder, "fetch.log"), signal, (line) => {
      if (line.startsWith("Unchanged source ")) unchanged = true;
      if (line.startsWith("Pressure valid ")) job.doneHours += 1;
    });
    check();
    if (previous && unchanged) {
      job.state = job.stage = "unchanged";
      return;
    }
    job.stage = "generating";
    await runCommand(process.execPath, [script("adapter.mjs"), "generate", weatherFile, state], resolve(folder, "score.log"), signal);
    if (!sameDates(job.dates, targetDates(clock()))) {
      throw new Error("公开气象批次跨上海午夜，已放弃启用");
    }
    job.stage = "qualifying";
    const qualification = await qualifyBatchDirectory({
      batchDir: folder, dates: job.dates, catalogue, fireglowCatalogue: expected?.fireglow, now: clock().getTime(),
    });
    job.qualification = qualification.qualified ? {
      traffic: qualification.summary.traffic,
      coverageByDate: qualification.summary.coverageByDate,
      scoredSitesByDate: qualification.summary.scoredSitesByDate,
    } : { issues: qualification.issues.slice(0, 6) };
    if (!qualification.qualified) {
      throw new Error(qualificationMessage(qualification));
    }
    if (expected && qualification.summary.contract.scoreVersion !== expected.scoreVersion) {
      throw new Error("新批未启用：评分版本不符");
    }
    if (!sameDates(job.dates, targetDates(clock()))) {
      throw new Error("公开气象批次跨上海午夜，已放弃启用");
    }
    job.stage = "activating";
    check();
    if (journal) {
      const task = { id: job.id, batchId: job.id, dates: job.dates, issued: Date.parse(job.createdAt), challenge,
        environment: "local", scoreVersion: expected.scoreVersion };
      const pair = signPair(qualification, catalogue, task, clock().getTime(), keys.privateKey);
      const manifest = verifyPair(pair, keys.publicKey, qualification, catalogue, task, clock().getTime());
      job.delivery = { bytes: pair.bytes.length, common: manifest.common, comparable: manifest.comparable };
      await writeFile(resolve(folder, "cloudsea-delivery.json"), pair.bytes, { flag: "wx" });
    }
    await activate(state, job.id, { ...qualification, batchId: job.id, dates: [...job.dates] }, check);
    const pointer = await readActivePointer(root);
    if (!pointer || pointer.batch !== job.id || !sameDates(pointer.dates, job.dates)) {
      throw new Error("活动指针读回批号或日期不一致");
    }
    job.activatedAt = pointer.activatedAt ?? clock().toISOString();
    // Space was reserved before capture. Do not report a committed swap as a
    // failed refresh if the post-commit directory inspection fails.
    job.retention = await prune().catch(error => {
      console.error("Public weather retention check failed", error.message);
      return { warning: "新批已启用，目录容量待复核" };
    });
    job.state = "ready";
    job.stage = "ready";
  }

  function handle(incoming, outgoing, url) {
    function send(status, body) {
      outgoing.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      outgoing.end(JSON.stringify(body));
    }

    if (incoming.method === "GET") {
      let job = jobs.get(url.searchParams.get("id"));
      if (!job && journal) {
        const saved = journal.read();
        if (saved?.id === url.searchParams.get("id")) job = saved;
      }
      if (job?.state === "running" && clock().getTime() >= (job.issued ?? Date.parse(job.createdAt)) + 900_000) {
        return send(410, { error: "更新任务已超时，未重新取数。" });
      }
      if (job) send(200, job);
      else send(404, { error: "找不到此更新任务" });
      return;
    }
    if (incoming.method !== "POST") return send(405, { error: "方法不支持" });
    if (incoming.headers.origin !== origin || incoming.headers["x-star-weather-mode"] !== mode) {
      return send(403, { error: "请从局域网预览页面手动更新" });
    }
    if (journal && url.searchParams.has("cancel")) {
      if (!running || running.id !== url.searchParams.get("cancel")) return send(404, { error: "找不到此更新任务" });
      if (running.stage === "activating") return send(409, { error: "已进入切换检查，请等待结果" });
      cancel();
      return send(202, { id: running.id, state: "canceling" });
    }
    if (!running) {
      const job = { id: randomUUID(), state: "running", stage: "queued", doneHours: 0, totalHours: 14,
        dates: targetDates(clock()), createdAt: clock().toISOString() };
      if (journal) {
        const saved = journal.start(job, Date.parse(job.createdAt));
        if (saved.id !== job.id) return send(202, saved);
      }
      running = job;
      jobs.set(job.id, job);
      if (jobs.size > 8) jobs.delete(jobs.keys().next().value);
      void capture(job).catch(async (error) => {
        await prune().catch(e => console.error("Public weather retention pruning failed", e.message));
        const message = error instanceof Error ? error.message : String(error);
        console.error("Public weather refresh failed", job.id, message);
        job.state = "error";
        job.stage = "error";
        job.error = message.startsWith("新批未启用") || message.startsWith("公开气象批次跨上海午夜")
          ? message
          : "公开气象更新失败，已保留现有批次。";
        job.failedAt = clock().toISOString();
      }).finally(() => {
        try { journal?.finish(job, clock().getTime()); }
        catch { console.error("更新任务结束状态未持久化，保留原租约"); }
        running = null;
      });
    }
    send(202, running);
  }

  return { handle, close: () => controller.abort() };
}
