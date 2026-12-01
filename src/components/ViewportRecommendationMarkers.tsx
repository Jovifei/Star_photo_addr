"use client";

import L from "leaflet";
import { useMemo } from "react";
import { Marker, Tooltip, useMap } from "react-leaflet";
import { useStore } from "@/lib/store";
import {
  observingSiteToLocation,
  recommendationColor,
} from "@/lib/observingSitePresentation";
import type { ViewportRecommendation } from "@/lib/viewportRecommendations";

function rankIcon(rank: number, color: string, selected: boolean): L.DivIcon {
  return L.divIcon({
    className: "viewport-rank-marker",
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    html: `<span class="viewport-rank-marker-dot" style="--viewport-rank-color:${color};--viewport-rank-scale:${selected ? "1.16" : "1"}"><b>${rank}</b></span>`,
  });
}

function ViewportRankMarker({ item, count }: {
  item: ViewportRecommendation; count: number;
}) {
  const map = useMap();
  const { state, selectLocation, setDetailOpen } = useStore();
  const selected = state.selectedLocation?.id === item.site.id;
  const color = recommendationColor(item.score?.band ?? "unknown");
  // Preserve the hovered DOM when unrelated forecast/store updates arrive.
  const icon = useMemo(() => rankIcon(item.rank, color, selected), [item.rank, color, selected]);
  return (
    <Marker
      position={[item.site.latitude, item.site.longitude]}
      icon={icon}
      zIndexOffset={900 + (count - item.rank)}
      title={`${item.rank}. ${item.site.name}`}
      eventHandlers={{
        click: () => {
          void selectLocation(observingSiteToLocation(item.site));
          setDetailOpen(true);
          map.flyTo(
            [item.site.latitude, item.site.longitude],
            Math.max(8, map.getZoom()),
            { duration: 0.45 },
          );
        },
      }}
    >
      <Tooltip direction="top" offset={[0, -14]} opacity={0.96}>
        <span className="viewport-rank-tooltip">
          <b>{item.rank}. {item.site.name}</b>
          <small>
            {item.score?.score == null ? "等待评分" : `观星分 ${item.score.score}`}
            {" · "}参考 B{item.site.bortle}
          </small>
        </span>
      </Tooltip>
    </Marker>
  );
}

export default function ViewportRecommendationMarkers({ recommendations }: {
  recommendations: ViewportRecommendation[];
}) {
  return <>{recommendations.map(item => <ViewportRankMarker key={item.site.id} item={item} count={recommendations.length} />)}</>;
}
