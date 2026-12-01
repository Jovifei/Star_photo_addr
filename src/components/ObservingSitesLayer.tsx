"use client";

import L from "leaflet";
import { Marker, Tooltip, useMap, type MarkerProps } from "react-leaflet";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { useDataExpiry } from "@/hooks/useDataExpiry";
import { MAX_FORECAST_AGE_MS, observationSnapshotIssue } from "@/lib/forecastIntegrity";
import {
  OBSERVING_SITES,
  observingSiteToLocation,
  recommendationColor,
  snapshotScoreAtTime,
} from "@/lib/observingSitePresentation";
import { filterSitesByBortleLevels } from "@/lib/bortleFilters";
import { scoreDateForForecastTime } from "@/lib/nighttime";
import { siteBortleColor } from "@/components/BortleFilterBar";
import type { ObservationSnapshot } from "@/lib/types";

const MARKER_BATCH_SIZE = 16;

function markerIcon() {
  const dot = document.createElement("span");
  dot.className = "observing-site-dot";
  const icon = L.divIcon({
    className: "observing-site-marker",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: dot,
  });
  return { icon, dot };
}

interface TouchGestureTracker {
  activePointerIds: Set<number>;
  generation: number;
  subscribers: number;
  onPointerDown: (event: PointerEvent) => void;
  onPointerFinished: (event: PointerEvent) => void;
}

const touchGestureTrackers = new WeakMap<Document, TouchGestureTracker>();

function subscribeTouchGestureTracker(document: Document) {
  let tracker = touchGestureTrackers.get(document);
  if (!tracker) {
    tracker = {
      activePointerIds: new Set<number>(),
      generation: 0,
      subscribers: 0,
      onPointerDown: (event) => {
        if (event.pointerType !== "touch") return;
        tracker!.activePointerIds.add(event.pointerId);
        if (tracker!.activePointerIds.size > 1) tracker!.generation += 1;
      },
      onPointerFinished: (event) => {
        if (event.pointerType === "touch") tracker!.activePointerIds.delete(event.pointerId);
      },
    };
    touchGestureTrackers.set(document, tracker);
    document.addEventListener("pointerdown", tracker.onPointerDown, true);
    document.addEventListener("pointerup", tracker.onPointerFinished, true);
    document.addEventListener("pointercancel", tracker.onPointerFinished, true);
  }
  tracker.subscribers += 1;

  return {
    tracker,
    unsubscribe() {
      tracker!.subscribers -= 1;
      if (tracker!.subscribers > 0) return;
      document.removeEventListener("pointerdown", tracker!.onPointerDown, true);
      document.removeEventListener("pointerup", tracker!.onPointerFinished, true);
      document.removeEventListener("pointercancel", tracker!.onPointerFinished, true);
      tracker!.activePointerIds.clear();
      touchGestureTrackers.delete(document);
    },
  };
}

export function ObservingSiteMarker({ color, selected, bortle, position, ...props }: Omit<MarkerProps, "icon"> & {
  color: string; selected: boolean; bortle: number;
}) {
  // Keep the touch target even when a snapshot recolors the whole catalog.
  const { icon, dot } = useMemo(() => markerIcon(), []);
  const point = L.latLng(position);
  const stablePosition = useMemo(() => L.latLng(point.lat, point.lng, point.alt), [point.lat, point.lng, point.alt]);
  const dotRef = useRef(dot);
  useLayoutEffect(() => {
    const dot = dotRef.current;
    dot.dataset.bortle = String(bortle);
    dot.style.setProperty("--site-color", color);
    dot.style.setProperty("--site-scale", selected ? "1.28" : "1");
  }, [color, selected, bortle]);
  const markerRef = useRef<L.Marker | null>(null);
  const lastTouch = useRef<number | null>(null);
  useEffect(() => {
    const marker = markerRef.current;
    const element = marker?.getElement();
    if (!marker || !element) return;
    const touchTracker = subscribeTouchGestureTracker(element.ownerDocument);
    let start: { x: number; y: number } | null = null;
    let activePointerId: number | null = null;
    let startGestureGeneration = touchTracker.tracker.generation;
    let dragged = false;
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      if (
        !event.isPrimary ||
        activePointerId !== null ||
        touchTracker.tracker.activePointerIds.size > 1
      ) {
        activePointerId = null;
        start = null;
        dragged = false;
        lastTouch.current = Date.now();
        return;
      }
      activePointerId = event.pointerId;
      startGestureGeneration = touchTracker.tracker.generation;
      start = { x: event.clientX, y: event.clientY };
      dragged = false;
    };
    const move = (event: PointerEvent) => {
      if (start && event.pointerId === activePointerId && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) dragged = true;
    };
    const up = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || event.pointerId !== activePointerId || !start) return;
      const wasTap = !dragged && startGestureGeneration === touchTracker.tracker.generation;
      activePointerId = null;
      start = null;
      dragged = false;
      lastTouch.current = Date.now();
      if (!wasTap) return;
      // The browser can omit its synthesized click immediately after a sheet
      // touch-drag. Preserve the curated marker's exact identity on pointer-up.
      marker.fire("click", { latlng: marker.getLatLng(), originalEvent: event });
    };
    const click = (event: MouseEvent) => {
      if (event.detail > 0 && lastTouch.current !== null && Date.now() - lastTouch.current < 700) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const cancel = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || event.pointerId !== activePointerId) return;
      activePointerId = null;
      start = null;
      dragged = false;
      lastTouch.current = Date.now();
    };
    element.addEventListener("pointerdown", down);
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", up);
    element.addEventListener("pointercancel", cancel);
    element.addEventListener("click", click, true);
    return () => {
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", cancel);
      element.removeEventListener("click", click, true);
      touchTracker.unsubscribe();
    };
  }, [icon]);
  return <Marker {...props} ref={markerRef} icon={icon} position={stablePosition} />;
}

type CatalogSite = (typeof OBSERVING_SITES)[number];
const CatalogSiteMarker = memo(function CatalogSiteMarker({ site, color, selected, onSelect }: {
  site: CatalogSite; color: string; selected: boolean; onSelect: (site: CatalogSite) => void;
}) {
  return <ObservingSiteMarker position={[site.latitude, site.longitude]} color={color} selected={selected}
    bortle={site.bortle} title={site.name} eventHandlers={{ click: () => onSelect(site) }}>
    {selected && <Tooltip permanent direction="top" offset={[0, -12]} opacity={0.94}>
      <span className="observing-site-label">{site.name}</span>
    </Tooltip>}
  </ObservingSiteMarker>;
});

export default function ObservingSitesLayer() {
  const { state, selectLocation } = useStore();
  const map = useMap();
  const selectLocationRef = useRef(selectLocation);
  useLayoutEffect(() => { selectLocationRef.current = selectLocation; }, [selectLocation]);
  const selectSite = useCallback((site: CatalogSite) => {
    void selectLocationRef.current(observingSiteToLocation(site));
    map.flyTo([site.latitude, site.longitude], Math.max(7, map.getZoom()), { duration: 0.45 });
  }, [map]);
  const [snapshot, setSnapshot] = useState<ObservationSnapshot | null>(null);
  const snapshotDeadlines = useMemo(() => [snapshot?.generatedAt, snapshot?.sourceFetchedAt].flatMap((timestamp) => {
    if (typeof timestamp !== "string" || !/(Z|[+-]\d{2}:\d{2})$/i.test(timestamp)) return [];
    const instant = Date.parse(timestamp);
    return Number.isFinite(instant) ? [instant + MAX_FORECAST_AGE_MS + 1] : [];
  }), [snapshot]);
  const expiryRevision = useDataExpiry(snapshotDeadlines);
  const [snapshotStatus, setSnapshotStatus] = useState<
    "loading" | "available" | "degraded"
  >("loading");
  const [snapshotErrorKey, setSnapshotErrorKey] = useState<string | null>(null);
  const snapshotRequestId = useRef(0);
  const lastRefreshRevision = useRef(0);
  const activeForecastTime = state.catalogForecastTime ?? state.cloudState.activeForecastTime;
  const model = state.cloudState.model;
  const selectedNight = state.catalogSelectedNight ?? state.selectedNight;
  const scoreDate = scoreDateForForecastTime(activeForecastTime, selectedNight);
  const requestKey = `${activeForecastTime ?? ""}|${model}|${scoreDate}|${state.dataRefreshRevision}`;

  useEffect(() => {
    const requestId = snapshotRequestId.current + 1;
    snapshotRequestId.current = requestId;
    const controller = new AbortController();
    const forceRefresh =
      state.dataRefreshRevision > 0 &&
      state.dataRefreshRevision !== lastRefreshRevision.current;
    lastRefreshRevision.current = state.dataRefreshRevision;
    const params = new URLSearchParams({
      date: scoreDate,
      days: "1",
      model,
    });
    if (activeForecastTime) params.set("time", activeForecastTime);
    if (forceRefresh) params.set("refresh", "1");
    fetch(`/api/observing/snapshot?${params.toString()}`, {
      signal: controller.signal,
      cache: forceRefresh ? "no-store" : "default",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(payload?.error ?? "观星快照不可用");
        }
        return payload as ObservationSnapshot;
      })
      .then((payload) => {
        if (
          controller.signal.aborted ||
          requestId !== snapshotRequestId.current
        ) {
          return;
        }
        setSnapshot(payload);
        setSnapshotStatus(payload.stale ? "degraded" : "available");
        setSnapshotErrorKey(null);
      })
      .catch((error) => {
        if (
          error?.name !== "AbortError" &&
          !controller.signal.aborted &&
          requestId === snapshotRequestId.current
        ) {
          setSnapshotStatus("degraded");
          setSnapshotErrorKey(requestKey);
        }
      });
    return () => controller.abort();
  }, [
    activeForecastTime,
    model,
    requestKey,
    scoreDate,
    state.dataRefreshRevision,
  ]);

  const activeSnapshot =
    snapshot !== null &&
    snapshot.date === scoreDate &&
    snapshot.model === model &&
    (activeForecastTime
      ? snapshot.focusTime === activeForecastTime
      : !snapshot.focusTime)
      ? snapshot
      : null;

  const filteredSites = useMemo(
    () => {
      void expiryRevision;
      return filterSitesByBortleLevels(OBSERVING_SITES, state.observingBortleLevels).filter((site) => {
        const score = snapshotScoreAtTime(activeSnapshot, site.id);
        if (
          state.recommendedOnly &&
          (score?.score == null ||
            score.score < state.recommendationThreshold)
        ) {
          return false;
        }
        if (
          score?.band &&
          score.band !== "unknown" &&
          !state.visibleRecommendationBands.includes(score.band)
        ) {
          return false;
        }
        return true;
      });
    },
    [
      activeSnapshot,
      expiryRevision,
      state.observingBortleLevels,
      state.recommendedOnly,
      state.recommendationThreshold,
      state.visibleRecommendationBands,
    ],
  );
  const selectedReferenceSite = useMemo(
    () =>
      state.selectedLocation?.source === "参考点位"
        ? OBSERVING_SITES.find((site) => site.id === state.selectedLocation?.id) ?? null
        : null,
    [state.selectedLocation],
  );
  const visibleSites = useMemo(() => {
    if (
      !selectedReferenceSite ||
      filteredSites.some((site) => site.id === selectedReferenceSite.id)
    ) {
      return filteredSites;
    }
    // Keep the current catalog selection visible without changing the filter
    // result count or the browse set represented by data-observing-site-count.
    return [...filteredSites, selectedReferenceSite];
  }, [filteredSites, selectedReferenceSite]);
  const [mountedCount, setMountedCount] = useState(MARKER_BATCH_SIZE);
  useEffect(() => {
    if (mountedCount >= visibleSites.length) return;
    const frame = window.requestAnimationFrame(() => setMountedCount(count => count + MARKER_BATCH_SIZE));
    return () => window.cancelAnimationFrame(frame);
  }, [mountedCount, visibleSites.length]);

  const effectiveSnapshotStatus = activeSnapshot
    ? observationSnapshotIssue(activeSnapshot) ? "degraded" : snapshotStatus
    : snapshotErrorKey === requestKey
      ? "degraded"
      : "loading";

  useEffect(() => {
    const container = map.getContainer();
    container.dataset.observingSiteCount = String(filteredSites.length);
    container.dataset.observingSnapshotStatus = effectiveSnapshotStatus;
  }, [effectiveSnapshotStatus, filteredSites.length, map]);

  // Grid/loading updates do not change catalog markers. Keep their React work
  // separate while retaining selection, filters, source expiry and score updates.
  const markers = useMemo(() => {
    void expiryRevision;
    return visibleSites.map((site) => {
        const score = snapshotScoreAtTime(activeSnapshot, site.id);
        const band = score?.band ?? "unknown";
        const selected = state.selectedLocation?.id === site.id;
        // 选址工作区按目录参考 B1–B4 着色；今夜观测按当前时次评分着色。
        const color =
          state.mapWorkspace === "sites"
            ? siteBortleColor(site.bortle)
            : recommendationColor(band);
        return (
          <CatalogSiteMarker
            key={site.id}
            site={site}
            color={color}
            selected={selected}
            onSelect={selectSite}
          />
        );
      });
  }, [visibleSites, activeSnapshot, expiryRevision, state.selectedLocation?.id, state.mapWorkspace, selectSite]);
  const mountedMarkers = markers.slice(0, mountedCount);
  const selectedIndex = visibleSites.findIndex((site) => site.id === state.selectedLocation?.id);
  if (selectedIndex >= mountedCount) mountedMarkers.push(markers[selectedIndex]);
  return <>
    {mountedMarkers}
    {mountedCount < visibleSites.length ? <div role="status" style={{ position: "absolute", left: 8, bottom: 8, zIndex: 900, pointerEvents: "none", background: "#04101ae8", color: "#fff", padding: "3px 6px", fontSize: 12 }}>
      点位绘制中 {mountedMarkers.length}/{visibleSites.length}
    </div> : null}
  </>;
}
