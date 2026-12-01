"use client";

import { useCallback, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useCandidateForecasts } from "@/hooks/useCandidateForecasts";
import { useMobilePanelViewport } from "@/hooks/useMobilePanelViewport";
import type { Map as LeafletMap } from "leaflet";
import TopBar from "@/components/TopBar";
import MapStage from "@/components/MapStage";
import HomeDataSheet from "@/components/HomeDataSheet";
import MapSearchCard from "@/components/MapSearchCard";
import MapHeadline from "@/components/MapHeadline";
import HomeContextStrip from "@/components/HomeContextStrip";
import WorkspaceShell from "@/components/workspace/WorkspaceShell";
import { useStore } from "@/lib/store";
import type { CityCandidate } from "@/lib/types";
import type { InspectorTabId } from "@/components/workspace/ContextInspector";
import type { ViewportRecommendation } from "@/lib/viewportRecommendations";
import { readProductLinkContext } from "@/lib/productRoutes";

const loadingPanel = () => <p role="status">正在载入观测工具…</p>;
const CandidateList = dynamic(() => import("@/components/CandidateList"), { loading: loadingPanel });
const ObservingMapControl = dynamic(() => import("@/components/ObservingMapControl"), { loading: loadingPanel });
const CloudControl = dynamic(() => import("@/components/CloudControl"), { loading: loadingPanel });
const BortleControl = dynamic(() => import("@/components/BortleControl"), { loading: loadingPanel });
const MapReferenceTools = dynamic(() => import("@/components/MapReferenceTools"), { loading: loadingPanel });
const ViewportRecommendationPanel = dynamic(() => import("@/components/ViewportRecommendationPanel"), { loading: loadingPanel });
const TonightEvidence = dynamic(() => import("@/components/TonightEvidence"), { loading: loadingPanel });

export default function PerseidsApp({ initialSearch }: { initialSearch: string }) {
  const { state, sampleAt, selectCatalogCandidate, removeCandidate } = useStore();
  const [initialIdentity] = useState(() => readProductLinkContext(new URLSearchParams(initialSearch)).identity);
  const [locationRestored, setLocationRestored] = useState(Boolean(state.selectedLocation));
  if (!locationRestored && state.selectedLocation) setLocationRestored(true);
  const restoringLocationName = !locationRestored && !state.selectedLocation ? initialIdentity?.name : null;
  const mobile = useMobilePanelViewport();
  // Mobile loading must not depend on a hidden desktop sidebar mounting first.
  useCandidateForecasts(mobile ? state.candidates : []);
  const mapRef = useRef<LeafletMap | null>(null);
  const [ready, setReady] = useState(false);
  const selectedLocationId = state.selectedLocation?.id ?? null;
  const [tabState, setTabState] = useState<{
    locationId: string | null;
    tab: InspectorTabId;
  }>(() => ({ locationId: selectedLocationId, tab: "summary" }));
  // Initial URL restoration may finish after the user opens a tab.
  if (tabState.locationId === null && selectedLocationId !== null) {
    setTabState({ ...tabState, locationId: selectedLocationId });
  }
  const tab = tabState.locationId === null || tabState.locationId === selectedLocationId
    ? tabState.tab
    : "summary";
  const setTab = useCallback(
    (nextTab: InspectorTabId) => {
      setTabState({ locationId: selectedLocationId, tab: nextTab });
    },
    [selectedLocationId],
  );
  const [viewportRecommendations, setViewportRecommendations] = useState<
    ViewportRecommendation[]
  >([]);

  const handleTrack = useCallback(
    (candidate: CityCandidate) => {
      void sampleAt(
        candidate.latitude,
        candidate.longitude,
        candidate.elevation ?? undefined,
        candidate.name,
      );
    },
    [sampleAt],
  );

  const evidence = <TonightEvidence onJumpToEvidence={setTab} restoringLocationName={restoringLocationName} />;
  const compactEvidence = <TonightEvidence compact restoringLocationName={restoringLocationName} />;
  const candidatePane = <CandidateList
    candidates={state.candidates}
    status={state.candidates.length ? "ok" : "empty"}
    activeId={state.selectedLocation?.id}
    onPick={(candidate) => void selectCatalogCandidate(candidate)}
    onRemove={removeCandidate}
    onTrack={handleTrack}
  />;

  return (
    <WorkspaceShell
      header={<TopBar />}
      commandBar={<MapSearchCard />}
      activeTab={tab}
      onTabChange={setTab}
      input={candidatePane}
      canvas={
        <>
          <MapHeadline />
          <HomeContextStrip />
          <MapStage
            initialSearch={initialSearch}
            mapRef={mapRef}
            ready={ready}
            onReady={() => setReady(true)}
            viewportRecommendations={viewportRecommendations}
            onRecommendationsChange={setViewportRecommendations}
            summaryPane={evidence}
          />
          <HomeDataSheet candidatePane={candidatePane} compactContent={compactEvidence}>{evidence}</HomeDataSheet>
        </>
      }
      inspectorPanes={{
        summary: evidence,
        settings: (
          <>
            <ObservingMapControl docked />
            <BortleControl />
            <CloudControl />
            <ViewportRecommendationPanel
              mapRef={mapRef}
              ready={ready}
              onRecommendationsChange={setViewportRecommendations}
            />
            <MapReferenceTools mapRef={mapRef} />
          </>
        ),
      }}
    />
  );
}
