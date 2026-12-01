/** Same Web Mercator tile and URL substitutions as the initial Leaflet view. */
export function basemapPreview(latitude: number, longitude: number, zoom: number, template: string, subdomains: string) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isInteger(zoom) || zoom < 0 || zoom > 19 || Math.abs(latitude) > 85 || Math.abs(longitude) > 180) return null;
  const scale = 256 * 2 ** zoom;
  const sin = Math.sin(latitude * Math.PI / 180);
  const px = (longitude + 180) / 360 * scale;
  const py = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  const tileX = Math.floor(px / 256), y = Math.floor(py / 256);
  const x = ((tileX % 2 ** zoom) + 2 ** zoom) % 2 ** zoom;
  const values: Record<string, string> = { x: String(x), y: String(y), z: String(zoom), "-y": String(2 ** zoom - 1 - y), s: subdomains[Math.abs(x + y) % subdomains.length] ?? "", r: "" };
  if ([...template.matchAll(/\{\s*([^}\s]+)\s*\}/g)].some((match) => !Object.hasOwn(values, match[1]))) return null;
  const url = (retina: boolean) => template.replace(/\{\s*([^}\s]+)\s*\}/g, (_, key: string) => key === "r" ? (retina ? "@2x" : "") : values[key]);
  return { url: url(false), retinaUrl: url(true), left: tileX * 256 - px, top: y * 256 - py };
}
