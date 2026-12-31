"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Rectangle, useMap, useMapEvents } from "react-leaflet";
import { useStore } from "@/lib/store";
import {
  forecastDaysForRange,
  generateGridBounds,
  fetchCloudGrid,
  resolveCloudGridEpoch,
} from "@/lib/cloudGrid";
import { nightRangeKeys } from "@/lib/nighttime";
import CloudCanvasOverlay from "@/components/CloudCanvasOverlay";
import type { CloudGridSample } from "@/lib/types";

async function readNightGrid(signal: AbortSignal): Promise<CloudGridSample[]> {
  const response = await fetch("/api/observing/night-grid?model=gfs", { cache: "no-store", signal });
  const grid = await response.json();
  if (!response.ok || !grid.manualNight || !Array.isArray(grid.samples) || grid.samples.length !== 30 ||
      !grid.samples.every((point: CloudGridSample) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude))) {
    throw new Error(grid.error ?? "免费批次缺少地图采样点");
  }
  return grid.samples;
}

function describeCloudError(error: unknown): string {
  if (error instanceof TypeError && /fetch/i.test(error.message)) {
    return "本地天气接口不可达，请确认服务已启动后刷新";
  }
  if (error instanceof Error && error.message) return error.message;
  return "天气网格接口返回异常";
}

export default function CloudLayer() {
  const { state, setCloudGrid, setCloudGridLoading } = useStore();
  const {
    cloudState,
    selectedNight,
    cloudGrid,
    dataRefreshRevision,
  } = state;
  const map = useMap();
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const activeRequestSignatureRef = useRef<string | null>(null);
  const lastAttemptedRequestSignatureRef = useRef<string | null>(null);
  const gridSigRef = useRef<string | null>(null);
  const cloudGridRef = useRef(cloudGrid);
  const lastHandledRefreshRevisionRef = useRef(0);

  useEffect(() => {
    cloudGridRef.current = cloudGrid;
  }, [cloudGrid]);

  const performSampling = useCallback(
    async (forceRefresh = false) => {
      if (
        !map ||
        !selectedNight ||
        cloudState.overlayMode !== "forecast-cloud"
      ) {
        return;
      }
      const { samples, rows, cols, rect } = generateGridBounds(
        map.getBounds(),
        5,
        6,
      );
      const nights = nightRangeKeys(selectedNight, cloudState.range);
      const contextSignature = `${selectedNight}|${cloudState.range}|${cloudState.model}|${dataRefreshRevision}`;
      const boundsSignature = [
        rect.north,
        rect.south,
        rect.east,
        rect.west,
      ]
        .map((value) => value.toFixed(4))
        .join("|");
      const fixedGrid = process.env.NEXT_PUBLIC_STARPHOTO_MANUAL_NIGHT === "1" && cloudState.model === "gfs";
      const requestSignature = fixedGrid ? contextSignature : `${contextSignature}|${boundsSignature}`;

      // Keep one request per exact context/bounds pair. Mobile layout settling
      // may emit moveend/zoomend immediately after a manual refresh; retrying
      // the same failed request without `refresh=1` would hide the forced-refresh
      // warning even though the user never moved the map.
      if (activeRequestSignatureRef.current === requestSignature) return;
      if (
        !forceRefresh &&
        lastAttemptedRequestSignatureRef.current === requestSignature
      ) {
        return;
      }

      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      activeRequestSignatureRef.current = requestSignature;
      lastAttemptedRequestSignatureRef.current = requestSignature;

      const existingGrid = cloudGridRef.current;
      const preserveExisting = Boolean(
        existingGrid &&
          existingGrid.model === cloudState.model &&
          existingGrid.nightKeys[0] === selectedNight &&
          existingGrid.nightKeys.length === cloudState.range,
      );
      if (!preserveExisting) {
        cloudGridRef.current = null;
        setCloudGrid(null);
      }
      setCloudGridLoading(true);
      setError(null);

      try {
        const data = await fetchCloudGrid(
          fixedGrid ? await readNightGrid(controller.signal) : samples,
          nights,
          forecastDaysForRange(
            selectedNight,
            cloudState.range,
            new Date(),
            cloudState.model,
          ),
          cloudState.model,
          rows,
          cols,
          controller.signal,
          forceRefresh,
        );
        if (
          controller.signal.aborted ||
          activeRequestSignatureRef.current !== requestSignature
        ) {
          return;
        }
        gridSigRef.current = contextSignature;
        cloudGridRef.current = data;
        setCloudGrid(data);
      } catch (caught) {
        if (
          controller.signal.aborted ||
          activeRequestSignatureRef.current !== requestSignature
        ) {
          return;
        }
        setError(describeCloudError(caught));
        if (!preserveExisting) {
          cloudGridRef.current = null;
          setCloudGrid(null);
        }
      } finally {
        if (
          requestRef.current === controller &&
          activeRequestSignatureRef.current === requestSignature
        ) {
          requestRef.current = null;
          activeRequestSignatureRef.current = null;
          setCloudGridLoading(false);
        }
      }
    },
    [
      cloudState.model,
      cloudState.overlayMode,
      cloudState.range,
      dataRefreshRevision,
      map,
      selectedNight,
      setCloudGrid,
      setCloudGridLoading,
    ],
  );

  useEffect(() => {
    if (
      !cloudState.enabled ||
      cloudState.overlayMode !== "forecast-cloud" ||
      !map ||
      !selectedNight
    ) {
      requestRef.current?.abort();
      requestRef.current = null;
      activeRequestSignatureRef.current = null;
      lastAttemptedRequestSignatureRef.current = null;
      gridSigRef.current = null;
      setCloudGridLoading(false);
      return;
    }
    const signature = `${selectedNight}|${cloudState.range}|${cloudState.model}|${dataRefreshRevision}`;
    if (cloudGrid && gridSigRef.current === signature) return;
    const forceRefresh =
      dataRefreshRevision > 0 &&
      dataRefreshRevision !== lastHandledRefreshRevisionRef.current;
    if (forceRefresh) {
      // A recenter/layout move may have queued a non-forced request with the
      // previous refresh revision. Letting that stale timer run immediately
      // after the manual request can mask a 503 with a cache-backed success.
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      lastHandledRefreshRevisionRef.current = dataRefreshRevision;
    }
    void performSampling(forceRefresh);
  }, [
    cloudGrid,
    cloudState.enabled,
    cloudState.model,
    cloudState.overlayMode,
    cloudState.range,
    dataRefreshRevision,
    map,
    performSampling,
    selectedNight,
    setCloudGridLoading,
  ]);

  useMapEvents({
    moveend() {
      if (
        !cloudState.enabled ||
        cloudState.overlayMode !== "forecast-cloud"
      ) {
        return;
      }
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void performSampling(false);
      }, 700);
    },
    zoomend() {
      if (
        !cloudState.enabled ||
        cloudState.overlayMode !== "forecast-cloud"
      ) {
        return;
      }
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void performSampling(false);
      }, 700);
    },
  });

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      requestRef.current?.abort();
      requestRef.current = null;
      activeRequestSignatureRef.current = null;
      lastAttemptedRequestSignatureRef.current = null;
    },
    [],
  );

  if (
    !cloudState.enabled ||
    cloudState.overlayMode !== "forecast-cloud"
  ) {
    return null;
  }

  const activeGrid = cloudGrid?.model === cloudState.model ? cloudGrid : null;
  const pointForecast = state.forecast?.metadata?.model === cloudState.model ? state.forecast : null;
  const activeEpoch = activeGrid ? resolveCloudGridEpoch(
    activeGrid, cloudState.activeForecastTime, cloudState.activeForecastEpoch,
    pointForecast?.timezone ?? (state.selectedLocation ? state.selectedLocation.timezone : "Asia/Shanghai"), pointForecast,
  ) : null;
  const bounds = activeGrid
    ? ([
        [activeGrid.bounds.south, activeGrid.bounds.west],
        [activeGrid.bounds.north, activeGrid.bounds.east],
      ] as [[number, number], [number, number]])
    : null;

  return (
    <>
      {activeGrid && (
        <CloudCanvasOverlay
          gridData={activeGrid}
          timeIndex={cloudState.timeIndex}
          activeForecastTime={cloudState.activeForecastTime}
          activeForecastEpoch={activeEpoch}
          displayMode={cloudState.cloudDisplayMode}
          showPrecipitation={cloudState.precipitationEnabled}
          showWind={cloudState.windEnabled}
        />
      )}
      {bounds && (
        <Rectangle
          bounds={bounds}
          pathOptions={{
            color: "#91a4ab",
            weight: 1,
            dashArray: "6 4",
            fill: false,
            opacity: 0.5,
          }}
        />
      )}
      {error && (
        <div className="cloud-overlay-error" role="status">
          <span>
            {activeGrid
              ? `云图刷新失败，已保留上一次结果：${error}`
              : `云图加载失败：${error}`}
          </span>
          <button type="button" onClick={() => void performSampling(true)}>
            强制重试
          </button>
        </div>
      )}
    </>
  );
}
