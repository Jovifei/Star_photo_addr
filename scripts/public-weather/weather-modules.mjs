import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

// Load the application's own catalogue, input gates and scoring functions without a dev listener.
export async function weatherModules() {
  const repo = resolve(process.env.STARPHOTO_SOURCE_ROOT ?? fileURLToPath(new URL("../..", import.meta.url)));
  const require = createRequire(repo + "/package.json");
  const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
  return createServer({
    root: repo,
    configFile: false,
    resolve: { alias: { "@": repo + "/src" } },
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: "custom",
    cacheDir: resolve(process.env.STARPHOTO_PROGRAM_CACHE_DIR ?? repo + "/node_modules/.cache/star-public-weather"),
    optimizeDeps: { noDiscovery: true, include: [] },
    logLevel: "error",
  });
}
