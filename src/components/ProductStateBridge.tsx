"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useStore } from "@/lib/store";
import type { CloudOverlayMode, MapViewMode } from "@/lib/types";
import { addDays, initialForecastTime } from "@/lib/nighttime";
import { validProductDate } from "@/lib/productRoutes";
import { isForecastModel } from "@/lib/forecastPolicy";

/**
 * Imports location/night/view state passed between 今夜观测、暗夜选址 and
 * 观星计划 through the URL.
 *
 * Example:
 * /?lat=30.026&lng=119.007&name=牵牛岗&view=light-pollution&panel=sites
 */
export default function ProductStateBridge() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const {
    state,
    selectLocation,
    selectNight,
    setCloud,
    setMapViewMode,
    setMapWorkspace,
    setForecastTheme,
    setDetailOpen,
  } = useStore();
  const applied = useRef<{
    raw: string;
    canonical: string;
  } | null>(null);

  useEffect(() => {
    if (pathname.startsWith("/planner") || pathname === "/fireglow" || pathname === "/cloudsea") return;
    const signature = searchParams.toString();
    const applicationKey = `${pathname}?${signature}`;
    if (
      applied.current?.raw === applicationKey ||
      applied.current?.canonical === applicationKey
    ) {
      return;
    }

    if (!signature) {
      const firstApplication = applied.current === null;
      applied.current = { raw: applicationKey, canonical: applicationKey };
      // A suspended URL bridge can hydrate after the user has chosen a layer.
      if (firstApplication && state.cloudState.overlayMode !== "forecast-cloud") return;
      setForecastTheme("star");
      if (pathname === "/") {
        setMapWorkspace("tonight");
        if (
          state.cloudState.overlayMode === "satellite-cloud" ||
          state.mapViewMode === "satellite"
        ) {
          setCloud({ overlayMode: "forecast-cloud" });
          setMapViewMode("combined");
        }
      }
      return;
    }

    const latitudeValue = searchParams.get("lat");
    const longitudeValue = searchParams.get("lng");
    const latitude = latitudeValue === null ? null : Number(latitudeValue);
    const longitude = longitudeValue === null ? null : Number(longitudeValue);
    const hasValidCoordinates =
      latitude !== null && longitude !== null &&
      Number.isFinite(latitude) && Number.isFinite(longitude) &&
      latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
    const name = searchParams.get("name")?.trim() || "观星计划点位";
    // The home map is always tonight-first. Old planner links often carried
    // a seasonal 8/12 night and must not silently move the current map back
    // to that historical event date.
    const isHome = pathname === "/";
    const versionedContext = searchParams.get("contextVersion") === "2";
    const night = isHome && !versionedContext ? null : searchParams.get("night");
    const model = searchParams.get("model");
    const forecastTime = searchParams.get("forecastTime");
    const observationTime = searchParams.get("observationTime");
    const overlay = searchParams.get("overlay") as CloudOverlayMode | null;
    const view = searchParams.get("view");
    const panel = searchParams.get("panel");
    const cleanUrl = new URL(window.location.href);
    let shouldReplaceUrl = false;

    if (isHome && !versionedContext && searchParams.has("night")) {
      cleanUrl.searchParams.delete("night");
      shouldReplaceUrl = true;
    }

    // Home is tonight-first. A copied planner URL may contain a historical
    // forecast hour and must not silently move the map away from the current
    // local window. Keep same/adjacent dates so a valid handoff around midnight
    // still works.
    const homeForecastTime = initialForecastTime();
    const homeDate = homeForecastTime.slice(0, 10);
    const forecastDate = forecastTime?.slice(0, 10);
    const acceptedHomeDates = new Set([
      homeDate,
      addDays(homeDate, -1),
      addDays(homeDate, 1),
    ]);
    // Keep coordinate-bound local dates before timezone hydration, but do not
    // resurrect years-old planner links outside the provider's forecast range.
    const coordinateDates = new Set(Array.from({ length: 16 }, (_, index) => addDays(homeDate, index - 2)));
    const acceptedHomeForecastTime =
      !isHome || !forecastTime || (versionedContext && validProductDate(forecastDate) && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(forecastTime)) || (hasValidCoordinates && coordinateDates.has(forecastDate ?? "")) || acceptedHomeDates.has(forecastDate ?? "")
        ? forecastTime
        : null;
    if (isHome && forecastTime && !acceptedHomeForecastTime) {
      cleanUrl.searchParams.delete("forecastTime");
      shouldReplaceUrl = true;
    }

    // React state updates below may render before Next's useSearchParams sees
    // history.replaceState. Remember both forms before dispatching anything so
    // neither the stale nor normalized URL can trigger a duplicate load.
    const canonicalApplicationKey = shouldReplaceUrl
      ? `${pathname}?${cleanUrl.searchParams.toString()}`
      : applicationKey;
    applied.current = {
      raw: applicationKey,
      canonical: canonicalApplicationKey,
    };

    if (shouldReplaceUrl) {
      window.history.replaceState(
        null,
        "",
        `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`,
      );
    }

    if (night && (state.nightKeys.includes(night) || (versionedContext && validProductDate(night)))) {
      selectNight(night);
    }
    const selectedModel = isForecastModel(model) ? model : undefined;
    if (selectedModel) setCloud({ model: selectedModel });
    if (
      overlay === "satellite-cloud" ||
      overlay === "forecast-cloud" ||
      overlay === "night-lights"
    ) {
      setCloud({ overlayMode: overlay });
      const mapView: MapViewMode =
        overlay === "satellite-cloud"
          ? "satellite"
          : overlay === "forecast-cloud"
            ? "combined"
            : "light-pollution";
      setMapViewMode(mapView);
    }
    if (
      view === "light-pollution" ||
      view === "combined" ||
      view === "satellite"
    ) {
      const mapView = view as MapViewMode;
      setMapViewMode(mapView);
      setCloud({
        overlayMode:
          mapView === "satellite"
            ? "satellite-cloud"
            : mapView === "combined"
              ? "forecast-cloud"
              : "night-lights",
      });
    }
    // Workspace handshake: panel=sites switches the shared map to the
    // long-term baseline lens (weather timeline/score window hidden); any
    // other navigation returns it to the tonight workspace.
    setMapWorkspace(panel === "sites" ? "sites" : "tonight");
    setForecastTheme("star");
    if (panel === "sites") {
      setDetailOpen(true);
    }
    if (acceptedHomeForecastTime || observationTime) {
      if ((!versionedContext || !night) && acceptedHomeForecastTime && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(acceptedHomeForecastTime)) {
        const hour = Number(acceptedHomeForecastTime.slice(11, 13));
        const date = acceptedHomeForecastTime.slice(0, 10);
        selectNight(hour <= 5 ? addDays(date, -1) : date);
      }
      setCloud({
        ...(acceptedHomeForecastTime ? { activeForecastTime: acceptedHomeForecastTime, activeForecastEpoch: searchParams.get("forecastEpoch") && Number.isSafeInteger(Number(searchParams.get("forecastEpoch"))) ? Number(searchParams.get("forecastEpoch")) : null } : {}),
        activeObservationTime:
          observationTime ?? state.cloudState.activeObservationTime,
      });
    }

    if (hasValidCoordinates) {
      const elevationParam = searchParams.get("elevation");
      const parsedElevation =
        elevationParam === null || elevationParam.trim() === ""
          ? null
          : Number(elevationParam);
      void selectLocation(
        {
          id: `planner-${latitude.toFixed(5)}-${longitude.toFixed(5)}`,
          name,
          latitude,
          longitude,
          elevation:
            parsedElevation !== null && Number.isFinite(parsedElevation)
              ? parsedElevation
              : null,
          source: "搜索",
        },
        selectedModel,
        Boolean(searchParams.get("name")?.trim()),
        true,
      );
    }
  }, [
    pathname,
    searchParams,
    selectLocation,
    selectNight,
    setCloud,
    setDetailOpen,
    setForecastTheme,
    setMapViewMode,
    setMapWorkspace,
    state.cloudState.activeForecastTime,
    state.cloudState.activeObservationTime,
    state.cloudState.overlayMode,
    state.mapViewMode,
    state.nightKeys,
  ]);

  return null;
}
