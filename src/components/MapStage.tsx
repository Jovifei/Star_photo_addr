"use client";

import dynamic from "next/dynamic";
import { useState, type ReactNode, type RefObject } from "react";
import BasemapPreview from "@/components/BasemapPreview";
import type { Map as LeafletMap } from "leaflet";
import { useStore } from "@/lib/store";
import type { ViewportRecommendation } from "@/lib/viewportRecommendations";
import MapSetup from "@/components/MapSetup";
import { useMobilePanelViewport } from "@/hooks/useMobilePanelViewport";
import { useClientReady } from "@/hooks/useClientReady";
import { isForecastModel } from "@/lib/forecastPolicy";
import { readProductLinkContext } from "@/lib/productRoutes";

const CloudTimeline = dynamic(() => import("@/components/CloudTimeline"));
const MapCanvas = dynamic(() => import("@/components/MapCanvas"), {
  ssr: false,
  loading: () => <div className="map-canvas" />,
});
const ViewportRecommendationMarkers = dynamic(
  () => import("@/components/ViewportRecommendationMarkers"),
  { ssr: false },
);
const ResponsiveMapControls = dynamic(
  () => import("@/components/ResponsiveMapControls"),
  { ssr: false },
);

export default function MapStage({
  initialSearch,
  mapRef,
  ready,
  onReady,
  viewportRecommendations,
  onRecommendationsChange,
  summaryPane = null,
  viewportOverlay = null,
}: {
  initialSearch: string;
  mapRef: RefObject<LeafletMap | null>;
  ready: boolean;
  onReady: () => void;
  viewportRecommendations: ViewportRecommendation[];
  onRecommendationsChange: (items: ViewportRecommendation[]) => void;
  summaryPane?: ReactNode;
  /** Workspace-owned floating control pinned over the map (e.g. B1–B4 filter). */
  viewportOverlay?: ReactNode;
}) {
  const mobile = useMobilePanelViewport();
  const { state, sampleAt } = useStore();
  const clientReady = useClientReady();
  const [mapAllowed, setMapAllowed] = useState(false);
  if (clientReady && !mapAllowed) {
    const requested = new URLSearchParams(window.location.search).get("model");
    if (!isForecastModel(requested) || state.cloudState.model === requested) setMapAllowed(true);
  }
  const [basemapReady, setBasemapReady] = useState(false);
  const [initialMapView] = useState(() => {
    const point = readProductLinkContext(new URLSearchParams(initialSearch)).identity;
    return point ? { latitude: point.latitude, longitude: point.longitude, zoom: 8 }
      : { latitude: 35.5, longitude: 104.5, zoom: 4 };
  });
  const [initialWorkspace] = useState<"sites" | "tonight">(() => new URLSearchParams(initialSearch).get("panel") === "sites" ? "sites" : "tonight");
  const [initialTimelineSelection] = useState(() => {
    const params = new URLSearchParams(initialSearch);
    const view = params.get("view");
    const nightLights = view === "light-pollution" ||
      (view !== "combined" && view !== "satellite" && params.get("overlay") === "night-lights");
    return initialMapView.zoom === 8 && !nightLights;
  });

  return (
    <section className="map-stage">
      <div className="map-viewport">
        {mapAllowed ? <MapCanvas
          mapRef={mapRef}
          onReady={onReady}
          onBasemapReady={() => setBasemapReady(true)}
          onSample={(latitude, longitude, name) =>
            void sampleAt(
              latitude,
              longitude,
              undefined,
              name,
            )
          }
          center={[initialMapView.latitude, initialMapView.longitude]}
          zoom={initialMapView.zoom}
          layers={{
            viirs: true,
            cloud: true,
            boundaries: true,
            recommendations: false,
          }}
        >
          <ViewportRecommendationMarkers
            recommendations={viewportRecommendations}
          />
        </MapCanvas> : <div className="map-canvas" />}
        <BasemapPreview {...initialMapView} ready={basemapReady} />
        {viewportOverlay}
        <ResponsiveMapControls
          variant="canvas"
          mapRef={mapRef}
          ready={ready}
          onRecommendationsChange={onRecommendationsChange}
          summaryPane={summaryPane}
        />
        <MapSetup hidden={ready} />
      </div>
      {/* The desktop rail owns mobile time synchronization after hydration, but has no mobile first-paint UI. */}
      {(!mobile || clientReady) && <CloudTimeline hidden={mobile} initiallySelected={initialTimelineSelection} initialWorkspace={initialWorkspace} />}
    </section>
  );
}
