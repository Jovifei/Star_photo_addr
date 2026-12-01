// Generate the weather workspace's synchronous name-to-elevation lookup.
// Usage: node scripts/build-catalog-elevation-index.mjs
import { readFile, writeFile } from "node:fs/promises";

const directory = new URL("../src/data/observingSites/", import.meta.url);
const { locations } = JSON.parse(await readFile(new URL("catalog.json", directory), "utf8"));
const byName = new Map();

for (const location of locations) {
  const match = location.description.match(/(?:海拔|平均海拔)\s*(\d{3,5})\s*(?:m|米)/);
  const elevation = location.elevation ?? (match ? Number(match[1]) : null);
  if (!Number.isFinite(elevation) || elevation < -500 || elevation > 9000) continue;
  const names = new Set([location.name, location.area].filter(Boolean).map((name) =>
    name.normalize("NFKC").toLocaleLowerCase("zh-CN").replace(/[\s·・,，。_-]+/g, ""),
  ));
  for (const name of names) {
    if (name) byName.set(name, byName.has(name) ? null : Math.round(elevation));
  }
}

const matches = Object.fromEntries([...byName.keys()].sort().flatMap((name) => {
  const elevation = byName.get(name);
  return elevation === null ? [] : [[name, elevation]];
}));
await writeFile(new URL("elevation-index.json", directory), `${JSON.stringify(matches, null, 2)}\n`, "utf8");
