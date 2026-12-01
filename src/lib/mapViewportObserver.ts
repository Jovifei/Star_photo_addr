import type { Map as LeafletMap } from "leaflet";

/** Keep Leaflet's canvas in sync with a resizing sheet or rotated viewport.
 * Gesture handlers remain in Leaflet's default interactive mode. */
export function observeMapViewport(map: LeafletMap): () => void {
  const container = map.getContainer();
  const view = container.ownerDocument.defaultView;
  if (!view) return () => undefined;

  let frame = 0;
  const initialSize = map.getSize();
  let width = initialSize.x;
  let height = initialSize.y;
  let disposed = false;
  const resize = () => {
    if (frame || disposed) return;
    frame = view.requestAnimationFrame(() => {
      frame = 0;
      const nextWidth = container.clientWidth;
      const nextHeight = container.clientHeight;
      if (nextWidth <= 0 || nextHeight <= 0) { width = 0; height = 0; return; }
      if (nextWidth === width && nextHeight === height) return;
      width = nextWidth;
      height = nextHeight;
      map.invalidateSize({ pan: false, debounceMoveend: true });
    });
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
  observer?.observe(container);
  view.addEventListener("resize", resize);
  resize();
  return () => {
    disposed = true;
    observer?.disconnect();
    view.removeEventListener("resize", resize);
    if (frame) view.cancelAnimationFrame(frame);
  };
}
