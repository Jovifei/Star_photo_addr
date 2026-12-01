import type { LatLngExpression, Map, ZoomPanOptions } from "leaflet";

type FocusMap = Pick<Map, "flyTo" | "getZoom">;
type Focus = { center: LatLngExpression; zoom: number | ((current: number) => number); options?: ZoomPanOptions };

type AutomaticFocusMap = {
  getZoom(): number;
  getCenter(): { lat: number; lng: number };
  setView(center: [number, number], zoom: number, options: { animate: boolean }): unknown;
};

export function focusSelectedLocation(map: AutomaticFocusMap, latitude: number, longitude: number) {
  const currentZoom = map.getZoom();
  const zoom = Math.max(currentZoom, 8);
  const center = map.getCenter();
  if (currentZoom === zoom && center.lat === latitude && center.lng === longitude) return;
  map.setView([latitude, longitude], zoom, { animate: true });
}

/** Preserve the latest user focus when a client-only map is still loading. */
export function createMapViewFocus() {
  let map: FocusMap | null = null;
  let pending: Focus | null = null;
  const apply = (focus: Focus) => map!.flyTo(focus.center,
    typeof focus.zoom === "function" ? focus.zoom(map!.getZoom()) : focus.zoom, focus.options);
  return {
    setMap(next: FocusMap | null) {
      map = next;
      if (map && pending) { const focus = pending; pending = null; apply(focus); }
    },
    flyTo(center: LatLngExpression, zoom: Focus["zoom"], options?: ZoomPanOptions) {
      const focus = { center, zoom, options };
      if (map) apply(focus);
      else pending = focus;
    },
  };
}
