"use client";

import MapViewportObserver from "@/components/MapViewportObserver";
import MapTileStatus from "@/components/MapTileStatus";
import BasemapPreviewHandoff from "@/components/BasemapPreviewHandoff";
import BlankMapPicker from "@/components/BlankMapPicker";
import ChineseLabelLayer from "@/components/ChineseLabelLayer";
import BoundaryLayers from "@/components/BoundaryLayers";
import { CircleMarker, ImageOverlay, MapContainer, Popup, TileLayer } from "react-leaflet";
import { memo, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import "leaflet/dist/leaflet.css";
import {
  BASEMAP_ATTRIBUTION,
  BASEMAP_SUBDOMAINS,
  BASEMAP_TILE_CLASS_NAME,
  BASEMAP_TILE_URL,
} from "@/lib/constants";
import { markerLevelFor } from "@/lib/markerStatus";
import type { Coordinate } from "@/lib/nearbyDirectorySites";
import type { LatLngTuple, Map as LeafletMap } from "leaflet";
import type { RankedSite } from "./FireglowApp";
import { buildProbabilityOverlay } from "@/lib/fireglowOverlay";
import type { FireGlowProbabilityLevel } from "@/lib/fireglow";
import { fireGlowWindowLabel } from "@/lib/fireglowWindowStatus";
import { useMapViewportSites } from "@/hooks/useMapViewportSites";

export default function FireglowMap({
  ranked, selectedId, pickedPoint, onMapReady, initialView,
  levelColors, unknownMarkerColor, onSelect, onPick, onBasemapReady,
}: {
  ranked: RankedSite[];
  initialView: { latitude: number; longitude: number; zoom: number };
  selectedId: string | null;
  pickedPoint: Coordinate | null;
  onMapReady: (map: LeafletMap | null) => void;
  levelColors: Record<FireGlowProbabilityLevel, string>;
  unknownMarkerColor: string;
  onSelect: (id: string) => void;
  onPick: (point: Coordinate) => void;
  onBasemapReady: () => void;
}) {
  const onSelectRef = useRef(onSelect);
  const overlay = useMemo(() => {
    if (!ranked.length) return null;
    return buildProbabilityOverlay(
      ranked.map(({ latitude, longitude, window }) => ({ latitude, longitude, score: window.score })),
    );
  }, [ranked]);
  useLayoutEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);
  const selectSite = useCallback((id: string) => onSelectRef.current(id), []);
  return (
          <MapContainer
            ref={onMapReady}
            center={[initialView.latitude, initialView.longitude]}
            zoom={initialView.zoom}
            minZoom={3}
            maxZoom={12}
            zoomControl
            dragging
            touchZoom
            doubleClickZoom
            scrollWheelZoom
            attributionControl
            style={{ width: "100%", height: "100%" }}
          >
            <TileLayer
              url={BASEMAP_TILE_URL}
              subdomains={BASEMAP_SUBDOMAINS}
              attribution={BASEMAP_ATTRIBUTION}
              className={BASEMAP_TILE_CLASS_NAME}
              eventHandlers={{ load: onBasemapReady, tileerror: onBasemapReady }}
            />
            <BasemapPreviewHandoff onComplete={onBasemapReady} />
            {overlay && (
              <ImageOverlay
                url={overlay.url}
                bounds={overlay.bounds}
                interactive={false}
                zIndex={260}
                alt="火烧云条件指数分布色块"
              />
            )}
            <ChineseLabelLayer />
            <BoundaryLayers />
            <FireglowSiteLayer ranked={ranked} selectedId={selectedId}
              levelColors={levelColors} unknownMarkerColor={unknownMarkerColor} onSelect={selectSite} />
            <BlankMapPicker point={pickedPoint} onPick={onPick} />
            <MapViewportObserver />
            <MapTileStatus />
          </MapContainer>
  );
}

function FireglowSiteLayer({ ranked, selectedId, levelColors, unknownMarkerColor, onSelect }: {
  ranked: RankedSite[];
  selectedId: string | null;
  levelColors: Record<FireGlowProbabilityLevel, string>;
  unknownMarkerColor: string;
  onSelect: (id: string) => void;
}) {
  const visibleSites = useMapViewportSites(ranked, selectedId);
  return <>{visibleSites.map(({ site, longitude }) => {
    const level = markerLevelFor(site.window.score, site.window.probabilityLevel);
    const isUnknown = level === "unknown";
    return <FireglowSiteMarker key={site.id} id={site.id} name={site.name}
      latitude={site.latitude} longitude={longitude} score={site.window.score}
      probabilityLabel={site.window.probabilityLabel}
      unknownLabel={isUnknown ? fireGlowWindowLabel(site.window) : null}
      color={isUnknown ? unknownMarkerColor : levelColors[level]} isUnknown={isUnknown}
      selected={site.id === selectedId} onSelect={onSelect} />;
  })}</>;
}

const FireglowSiteMarker = memo(function FireglowSiteMarker({ id, name, latitude, longitude, score, probabilityLabel, unknownLabel, color, isUnknown, selected, onSelect }: {
  id: string; name: string; latitude: number; longitude: number;
  score: number | null; probabilityLabel: string | null; unknownLabel: string | null;
  color: string; isUnknown: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const center = useMemo<LatLngTuple>(() => [latitude, longitude], [latitude, longitude]);
  const pathOptions = useMemo(() => ({
    color: selected ? "#ffffff" : color,
    fillColor: color,
    fillOpacity: isUnknown ? 0.38 : 0.82,
    bubblingMouseEvents: false,
    dashArray: isUnknown ? "3 3" : undefined,
    weight: selected ? 3 : 1.5,
  }), [color, isUnknown, selected]);

  return (
    <CircleMarker
      center={center}
      className="topic-site-marker"
      radius={isUnknown ? 3 : 3 + (score! / 100) * 3.5}
      pathOptions={pathOptions}
      eventHandlers={{ click: () => { onSelect(id); } }}
    >
      <Popup>
        <div className="fireglow-popup">
          <strong>{name}</strong>
          <span>{probabilityLabel ?? "—"}</span>
          {isUnknown ? <span>{unknownLabel}</span> : null}
        </div>
      </Popup>
    </CircleMarker>
  );
});
