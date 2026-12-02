"use client";

import { useMemo } from "react";
import { ImageOverlay } from "react-leaflet";
import { buildProbabilityOverlay } from "@/lib/fireglowOverlay";
import type { RankedSite } from "./FireglowApp";

export default function FireglowScoreOverlay({ ranked }: { ranked: RankedSite[] }) {
  const overlay = useMemo(() => buildProbabilityOverlay(
    ranked.map(({ latitude, longitude, window }) => ({ latitude, longitude, score: window.score })),
  ), [ranked]);
  if (!overlay) return null;
  return <ImageOverlay
    url={overlay.url}
    bounds={overlay.bounds}
    interactive={false}
    zIndex={260}
    alt="火烧云条件指数分布色块"
  />;
}
