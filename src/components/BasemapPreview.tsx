"use client";

import { useState } from "react";
import { preconnect } from "react-dom";
import { BASEMAP_ATTRIBUTION, BASEMAP_SUBDOMAINS, BASEMAP_TILE_CLASS_NAME, BASEMAP_TILE_URL } from "@/lib/constants";
import { basemapPreview } from "@/lib/basemapPreview";

/** One guaranteed visible tile; no offscreen prefetch or weather-data substitute. */
export default function BasemapPreview({ latitude, longitude, zoom, ready }: { latitude: number; longitude: number; zoom: number; ready: boolean }) {
  const [failed, setFailed] = useState(false);
  const tile = basemapPreview(latitude, longitude, zoom, BASEMAP_TILE_URL, BASEMAP_SUBDOMAINS);
  if (ready || failed || !tile) return null;
  // A connection hint belongs to the provider origin, regardless of tile coordinates.
  try {
    const address = new URL(tile.url);
    if (address.protocol === "https:" || address.protocol === "http:") preconnect(address.origin);
  } catch { /* Keep rendering when the configured tile URL is relative. */ }
  // eslint-disable-next-line @next/next/no-img-element -- Share the provider URL with Leaflet.
  const image = <img src={tile.url} width={256} height={256} alt="初始地图中心的底图预览" className={BASEMAP_TILE_CLASS_NAME} style={{ left: `calc(50% + ${tile.left}px)`, top: `calc(50% + ${tile.top}px)` }} fetchPriority="high" onError={() => setFailed(true)} />;
  return <div className="basemap-preview" data-testid="basemap-preview">
    {/* A needless picture wrapper prevents React's early image preload. */}
    {tile.retinaUrl !== tile.url ? <picture><source media="(min-resolution: 1.001dppx)" srcSet={tile.retinaUrl} />{image}</picture> : image}
    <span className="basemap-preview-status" role="status">底图预览 · 地图初始化中，天气另行加载</span>
    <span className="basemap-preview-attribution" dangerouslySetInnerHTML={{ __html: BASEMAP_ATTRIBUTION }} />
  </div>;
}
