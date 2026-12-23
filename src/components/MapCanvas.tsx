"use client";

import { useEffect, useRef, useState } from "react";
import MapViewportObserver from "@/components/MapViewportObserver";
import { focusSelectedLocation } from "@/lib/mapViewFocus";
import { describeSamplePoint } from "@/lib/locationPresentation";
import MapTileStatus from "@/components/MapTileStatus";
import BasemapPreviewHandoff from "@/components/BasemapPreviewHandoff";
import {
  CircleMarker,
  MapContainer,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import type { CircleMarker as LeafletCircleMarker, Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import { useStore } from "@/lib/store";
import {
  BASEMAP_ATTRIBUTION,
  BASEMAP_SUBDOMAINS,
  BASEMAP_TILE_CLASS_NAME,
  BASEMAP_TILE_URL,
} from "@/lib/constants";
import { OBSERVING_SITES } from "@/lib/observingSitePresentation";
import WorldAtlasOverlay from "@/components/WorldAtlasOverlay";
import BoundaryLayers from "@/components/BoundaryLayers";
import CloudLayer from "@/components/CloudLayer";
import SatelliteLayer from "@/components/SatelliteLayer";
import ChineseLabelLayer from "@/components/ChineseLabelLayer";
import ObservingViirsLayer from "@/components/ObservingViirsLayer";
import ObservingSitesLayer from "@/components/ObservingSitesLayer";
import { useMapBlankTap } from "@/hooks/useMapBlankTap";

function ClickHandler({
  onSample,
}: {
  onSample: (latitude: number, longitude: number, name: string) => void;
}) {
  useMapBlankTap(
    (latitude, longitude) => onSample(latitude, longitude, describeSamplePoint(latitude, longitude)),
    ".observing-site-marker, .viewport-rank-marker, .selected-sample-marker, .leaflet-control, .leaflet-popup, .leaflet-tooltip",
  );
  return null;
}

function SampleMarker({ catalogLayerMounted }: { catalogLayerMounted: boolean }) {
  const { state } = useStore();
  const markerRef = useRef<LeafletCircleMarker | null>(null);
  const location = state.selectedLocation;
  useEffect(() => {
    const element = markerRef.current?.getElement();
    if (!element) return;
    element.classList.add("selected-sample-marker");
    return () => element.classList.remove("selected-sample-marker");
  }, [location]);
  if (!location) return null;
  const catalogSelectionOwnedByObservingLayer =
    catalogLayerMounted &&
    location.source === "参考点位" &&
    OBSERVING_SITES.some((site) => site.id === location.id);
  if (catalogSelectionOwnedByObservingLayer) return null;
  return (
    <CircleMarker
      ref={markerRef}
      center={[location.latitude, location.longitude]}
      radius={8}
      pathOptions={{
        className: "selected-sample-marker",
        color: "#79cfe2",
        fillColor: "#79cfe2",
        fillOpacity: 0.65,
        weight: 2,
      }}
    >
      <Tooltip direction="top">{location.name}</Tooltip>
    </CircleMarker>
  );
}

/**
 * Pans the map to `state.selectedLocation` whenever it changes.
 *
 * Must be rendered as a child of `MapContainer` so that `useMap()` resolves.
 * Never zooms out: the target zoom is `max(currentZoom, 8)`.
 */
function RecenterOnSelected({ enabled = true }: { enabled?: boolean }) {
  const map = useMap();
  const { state } = useStore();
  const lat = state.selectedLocation?.latitude;
  const lon = state.selectedLocation?.longitude;

  useEffect(() => {
    if (!enabled || lat == null || lon == null) return;
    focusSelectedLocation(map, lat, lon);
  }, [enabled, lat, lon, map]);

  return null;
}

/** Layer toggle configuration for MapCanvas. */
export interface MapCanvasLayers {
  /** VIIRS dark-sky tile layer. Default: true. */
  viirs?: boolean;
  /** Cloud coverage layer. Default: true. */
  cloud?: boolean;
  /** Administrative boundary GeoJSON layers. Default: true. */
  boundaries?: boolean;
  /** Recommendation markers layer. Default: false. */
  recommendations?: boolean;
}

export interface MapCanvasProps {
  mapRef: React.RefObject<LeafletMap | null>;
  onReady?: () => void;
  onBasemapReady?: () => void;
  onSample: (latitude: number, longitude: number, name: string) => void;
  center: [number, number];
  zoom: number;
  /** Layer visibility toggles. Unspecified layers default to their documented default. */
  layers?: MapCanvasLayers;
  /** 选中地点变化时是否自动重定位。默认 true。 */
  recenterOnSelect?: boolean;
  /** Optional children rendered inside the MapContainer (e.g. recommendation markers). */
  children?: React.ReactNode;
}

/**
 * Reusable Leaflet map canvas.
 *
 * v2 changes:
 *   - Basemap is configured centrally; the zero-config fallback is OSM with a dark client filter.
 *   - `ChineseLabelLayer` (Tianditu cia_w) overlaid for Chinese annotations.
 *   - `layers` props allow callers to toggle VIIRS / cloud / boundary / recommendation
 *     layers independently. The `/viirs` recommendation page uses this to show only
 *     the basemap + Chinese labels + recommendation markers.
 *   - `children` prop allows injecting page-specific markers (e.g. ViewportRecommendationMarkers).
 *   - `recenterOnSelect` auto-pans the map to the store's selected location. The
 *     `/viirs` page opts out so a previously selected location does not hijack
 *     the nationwide overview on mount.
 */
export default function MapCanvas({
  mapRef,
  onReady,
  onBasemapReady,
  onSample,
  center,
  zoom,
  layers,
  recenterOnSelect = true,
  children,
}: MapCanvasProps) {
  const showViirs = layers?.viirs ?? true;
  const showCloud = layers?.cloud ?? true;
  const showBoundaries = layers?.boundaries ?? true;
  const [layerPhase, setLayerPhase] = useState(0);
  useEffect(() => {
    if (layerPhase === 2) {
      onReady?.();
      return;
    }
    // Let the base map commit before mounting the weather and reference layers.
    const frame = window.requestAnimationFrame(() => setLayerPhase(layerPhase + 1));
    return () => window.cancelAnimationFrame(frame);
  }, [layerPhase, onReady]);
  const mountWeatherLayers = layerPhase >= 1;
  const mountReferenceLayers = layerPhase === 2;

  return (
    <MapContainer
      ref={mapRef}
      center={center}
      zoom={zoom}
      minZoom={2}
      maxZoom={12}
      zoomControl
      dragging
      touchZoom
      doubleClickZoom
      scrollWheelZoom
      worldCopyJump={false}
      // Keep the view within one world so cloud sampling longitudes stay valid
      // (the grid clamps too, but this prevents panning into empty oceans).
      maxBounds={[
        [-85, -180],
        [85, 180],
      ]}
      maxBoundsViscosity={1.0}
      className="map-canvas"
    >
      {/* z-index 1: dark basemap without labels */}
      <TileLayer
        url={BASEMAP_TILE_URL}
        subdomains={BASEMAP_SUBDOMAINS}
        attribution={BASEMAP_ATTRIBUTION}
        className={BASEMAP_TILE_CLASS_NAME}
        maxZoom={19}
        eventHandlers={{ load: () => onBasemapReady?.(), tileerror: () => onBasemapReady?.() }}
      />
      <BasemapPreviewHandoff onComplete={onBasemapReady} />
      {/* z-index 10: Chinese annotation labels (Tianditu cia_w) */}
      {mountReferenceLayers && <ChineseLabelLayer />}
      {mountReferenceLayers && <WorldAtlasOverlay />}
      {mountWeatherLayers && showViirs && <ObservingViirsLayer />}
      {mountReferenceLayers && showBoundaries && <BoundaryLayers />}
      {mountWeatherLayers && showCloud && <CloudLayer />}
      {mountWeatherLayers && showCloud && <SatelliteLayer />}
      {mountReferenceLayers && showCloud && <ObservingSitesLayer />}
      <ClickHandler onSample={onSample} />
      <SampleMarker catalogLayerMounted={showCloud && mountReferenceLayers} />
      <MapViewportObserver />
      <MapTileStatus />
      <RecenterOnSelected enabled={recenterOnSelect} />
      {mountReferenceLayers && children}
    </MapContainer>
  );
}
