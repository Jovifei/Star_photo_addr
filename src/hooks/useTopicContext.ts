"use client";
import type { CloudState } from "@/lib/types";
import { useEffect, useMemo, useState } from "react";
import { buildProductHref, readProductLinkContext } from "@/lib/productRoutes";
import { locationIdentity, resolveLocationTransfer, type IdentityPoint, type LocationSourceScope } from "@/lib/locationIdentity";

/** URL selections preserve coordinates even outside the catalogue. */
export function useTopicContext<T extends IdentityPoint>(catalogue: readonly T[], scope: LocationSourceScope, baseDate: string, initialSearch: string) {
  const [incoming] = useState(() => readProductLinkContext(new URLSearchParams(initialSearch)));
  const transfer = useMemo(
    () => incoming.identity ? resolveLocationTransfer(incoming.identity, catalogue, scope) : null,
    [catalogue, incoming.identity, scope],
  );
  const [dateChosen, setDateChosen] = useState(false);
  const requestedDate = incoming.night ?? incoming.forecastTime?.slice(0, 10);
  const offset = requestedDate ? Math.round((Date.parse(requestedDate + "T12:00:00Z") - Date.parse(baseDate + "T12:00:00Z")) / 86400000) : 0;
  const outsideRange = !!requestedDate && (offset < 0 || offset > 2 || !Number.isFinite(offset));
  return { incoming, transfer, acceptDate: () => setDateChosen(true), preservedDate: outsideRange && !dateChosen ? requestedDate : undefined, initialRange: offset >= 0 && offset <= 2 ? offset as 0 | 1 | 2 : 0,
    dateNotice: outsideRange && !dateChosen
      ? "所选日期超出本入口三日预报范围；当前显示今日；跨入口保留原日期，选择本入口日期后才替换。" : null };
}
/** Catalogue entries carry the point height as `altitude` (cloudsea/observing). */
function catalogueElevation(site: IdentityPoint): number | null {
  const raw = (site as { altitude?: unknown }).altitude ?? (site as { elevation?: unknown }).elevation;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

export function usePublishTopicContext<T extends IdentityPoint>(
  path: "/fireglow" | "/cloudsea", catalogue: readonly T[], scope: LocationSourceScope,
  selectedId: string | null, point: { latitude: number; longitude: number } | null,
  date: string, phase: "morning" | "evening", incoming: ReturnType<typeof readProductLinkContext>, preservedDate?: string, model?: CloudState["model"],
) {
  useEffect(() => {
    const site = catalogue.find(item => item.id === selectedId);
    const sameIncomingPoint = point && incoming.identity &&
      point.latitude === incoming.identity.latitude && point.longitude === incoming.identity.longitude;
    const identity = site ? locationIdentity(site, scope)
      : sameIncomingPoint ? incoming.identity
      : point ? locationIdentity({ ...point, name: "所选坐标" }, "coordinate") : null;
    // Elevation travels outside the identity (coordinates + name + scope), so
    // it must be re-attached explicitly or the published URL drops ?elevation=
    // and cross-workspace jumps home fall back to sea-level geometry (the
    // reading side was fixed in PR #68; this is the writing side). Prefer the
    // catalogue altitude of the selected site; an unchanged coordinate point
    // keeps the elevation it arrived with. Unknown stays unknown, never zero.
    const pointElevation = point && incoming.location
      && point.latitude === incoming.location.latitude && point.longitude === incoming.location.longitude
      ? incoming.location.elevation ?? null : null;
    const elevation = (site ? catalogueElevation(site) : null) ?? pointElevation;
    const location = identity
      ? { latitude: identity.latitude, longitude: identity.longitude, name: identity.name, elevation }
      : null;
    const contextDate = preservedDate ?? date;
    const href = buildProductHref(path, { identity, location, model: model ?? incoming.model, night: contextDate, phase, contextVersion: 2,
      forecastTime: contextDate + (phase === "morning" ? "T05:00" : "T20:00") });
    if (window.location.pathname + window.location.search !== href) window.history.replaceState(null, "", href);
  }, [path, catalogue, scope, selectedId, point, date, phase, incoming, preservedDate, model]);
}
