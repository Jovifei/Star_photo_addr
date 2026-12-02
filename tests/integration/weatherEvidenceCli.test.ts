import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { listenLoopback } from "../support/listenLoopback.mjs";
it("executes the actual cache-only CLI with48 read-only requests and records misses without science/device PASS", async () => {
  const requests: URL[] = [];
  const server = createServer((request, response) => {
    requests.push(new URL(request.url ?? "", "http://localhost"));
    if (request.url === "/api/acceptance-capabilities") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ app: "star-weather-planner", cacheOnlyVersion: 1, products: ["surface", "pressure", "fireglow", "cloudsea"] })); return;
    }
    response.writeHead(503, { "Content-Type": "application/json" }); response.end(JSON.stringify({ error: "cache-only-miss" }));
  });
  const port = await listenLoopback(server);
  try {
    const { stdout } = await promisify(execFile)(process.execPath, ["scripts/acceptance-weather-matrix.mjs", `--base=http://127.0.0.1:${port}`, "--cache-only", "--date=2026-10-08"]);
    const evidence = JSON.parse(stdout);
    expect(requests).toHaveLength(49);
    expect(requests.filter(url => url.pathname !== "/api/acceptance-capabilities").every(url => url.searchParams.get("cache_only") === "1" && !url.searchParams.has("refresh"))).toBe(true);
    expect(evidence.rows.every((row: { status: string }) => row.status === "NOT_RUN")).toBe(true);
    expect(evidence.scientificAccuracy).toBe("NOT_RUN"); expect(evidence.physicalDevice).toBe("NOT_RUN");
    expect(evidence.rows.filter((row: { product: string }) => row.product === "pressure")).toHaveLength(20);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
