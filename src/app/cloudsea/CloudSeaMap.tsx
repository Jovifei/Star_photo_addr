"use client";

import MapViewportObserver from "@/components/MapViewportObserver";
import MapTileStatus from "@/components/MapTileStatus";
import BasemapPreviewHandoff from "@/components/BasemapPreviewHandoff";
import BlankMapPicker from "@/components/BlankMapPicker";
import ChineseLabelLayer from "@/components/ChineseLabelLayer";
import BoundaryLayers from "@/components/BoundaryLayers";
import {
  CircleMarker,
  ImageOverlay,
  MapContainer,
  Popup,
  TileLayer,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import {
  BASEMAP_ATTRIBUTION,
  BASEMAP_SUBDOMAINS,
  BASEMAP_TILE_CLASS_NAME,
  BASEMAP_TILE_URL,
} from "@/lib/constants";
import { markerLevelFor } from "@/lib/markerStatus";
import type { Coordinate } from "@/lib/nearbyDirectorySites";
import { useEffect, useMemo, useRef } from "react";
import type { CircleMarker as LeafletCircleMarker, Map as LeafletMap } from "leaflet";
import type { RankedSite } from "./CloudSeaApp";
import { buildProbabilityOverlay } from "@/lib/cloudseaOverlay";
import type { CloudSeaConditionLevel } from "@/lib/cloudsea";
import CloudSeaWindowEvidence from "./CloudSeaWindowEvidence";

export default function CloudSeaMap({
  initialView,
  rankedSites, selectedSiteId, pickedPoint, onMapReady,
  levelColors, unknownMarkerColor, onSelect, onPick, onBasemapReady,
}: {
  initialView: { latitude: number; longitude: number; zoom: number };
  rankedSites: RankedSite[];
  selectedSiteId: string | null;
  pickedPoint: Coordinate | null;
  onMapReady: (map: LeafletMap | null) => void;
  levelColors: Record<CloudSeaConditionLevel, string>;
  unknownMarkerColor: string;
  onSelect: (id: string) => void;
  onPick: (point: Coordinate) => void;
  onBasemapReady: () => void;
}) {
  const markerRefs = useRef(new Map<string, LeafletCircleMarker>());
  const conditionOverlay = useMemo(() => {
    if (!rankedSites.some(({ window }) => Number.isFinite(window.score))) return null;
    return buildProbabilityOverlay(rankedSites.map(({ site, window }) => ({
      latitude: site.latitude,
      longitude: site.longitude,
      score: window.score,
    })));
  }, [rankedSites]);
  useEffect(() => {
    if (selectedSiteId) markerRefs.current.get(selectedSiteId)?.bringToFront();
  }, [rankedSites, selectedSiteId]);
  return (
          <MapContainer
            center={[initialView.latitude, initialView.longitude]}
            zoom={initialView.zoom}
            minZoom={3}
            maxZoom={12}
            scrollWheelZoom={true}
            dragging
            touchZoom
            doubleClickZoom
            ref={onMapReady}
          >
            <TileLayer
              attribution={BASEMAP_ATTRIBUTION}
              url={BASEMAP_TILE_URL}
              subdomains={BASEMAP_SUBDOMAINS}
              className={BASEMAP_TILE_CLASS_NAME}
              eventHandlers={{ load: onBasemapReady, tileerror: onBasemapReady }}
            />
            <BasemapPreviewHandoff onComplete={onBasemapReady} />
            <BoundaryLayers />
            <ChineseLabelLayer />

            {conditionOverlay && (
              <ImageOverlay
                url={conditionOverlay.url}
                bounds={conditionOverlay.bounds}
                opacity={0.7}
                alt="云海条件指数点位插值色面"
              />
            )}

            {rankedSites.map(({ site, window: windowScore }) => {
              const level = markerLevelFor(
                windowScore.score,
                windowScore.conditionLevel,
              );
              const isUnknown = level === "unknown";
              const color = isUnknown ? unknownMarkerColor : levelColors[level];
              const isSelected = site.id === selectedSiteId;

              return (
                <CircleMarker
                  key={site.id}
                  ref={(marker) => {
                    if (marker) markerRefs.current.set(site.id, marker);
                    else markerRefs.current.delete(site.id);
                  }}
                  center={[site.latitude, site.longitude]}
                  className="topic-site-marker"
                  radius={isSelected ? 10 : isUnknown ? 6 : 7}
                  pathOptions={{
                    // 点位在深色底图上用浅色描边勾出轮廓；选中时加粗为纯白。
                    color: isSelected
                      ? "#ffffff"
                      : isUnknown
                        ? "rgba(234, 244, 247, 0.38)"
                        : "rgba(234, 244, 247, 0.72)",
                    weight: isSelected ? 3 : 1.5,
                    fillColor: color,
                    fillOpacity: isUnknown ? 0.38 : 0.88,
                    bubblingMouseEvents: false,
                    dashArray: isUnknown ? "3 3" : undefined,
                  }}
                  eventHandlers={{
                    click: () => { onSelect(site.id); },
                  }}
                >
                  <Popup className="cloudsea-popup">
                    <div style={{ color: "#eaf4f7", minWidth: "180px" }}>
                      <h3
                        style={{ margin: "0 0 4px", fontSize: "14px", color: "#f0f7f9" }}
                      >
                        {site.name}（{site.altitude}m）
                      </h3>
                      <p
                        style={{
                          margin: "0 0 6px",
                          fontSize: "12px",
                          color: "#9ab7c6",
                        }}
                      >
                        {site.province} · {site.viewpoint}
                      </p>
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          justifyContent: "space-between",
                          gap: "2px 8px",
                          fontWeight: "bold",
                          marginBottom: "4px",
                        }}
                      >
                        <span style={{ whiteSpace: "nowrap" }}>
                          窗口平均条件指数: {windowScore.conditionLabel ?? "—"}
                        </span>
                        <span
                          style={{
                            color:
                              windowScore.cloudPosition === "above"
                                ? "#7ce6a8"
                                : "#ffc266",
                            textAlign: "end",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {windowScore.peakTime ? `${windowScore.peakTime} 层位 · ` : ""}{windowScore.positionLabel}
                        </span>
                      </div>
                      <CloudSeaWindowEvidence window={windowScore} />
                      {windowScore.score == null ? (
                        <div className="cloudsea-popup-unavailable">数据不足</div>
                      ) : null}
                      <div style={{ fontSize: "11px", color: "#8aa5b2" }}>
                        {windowScore.cloudPosition === "in" ? "最高有云采样层" : "模式云顶"}: {windowScore.cloudTopM != null ? `${windowScore.cloudTopM}m` : "—"} · {windowScore.cloudPosition === "in" ? "最低有云采样层" : "模式云底"}:{" "}
                        {windowScore.cloudBaseM != null
                          ? `${windowScore.cloudBaseM}m`
                          : "—"}
                      </div>
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}
            <BlankMapPicker point={pickedPoint} onPick={onPick} />
            <MapViewportObserver />
            <MapTileStatus />
          </MapContainer>
  );
}
