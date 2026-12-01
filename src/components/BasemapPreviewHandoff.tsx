"use client";

import { useMapEvents } from "react-leaflet";

/** Discard the fixed initial view as soon as the user or a deep link moves it. */
export default function BasemapPreviewHandoff({ onComplete }: { onComplete?: () => void }) {
  useMapEvents({ movestart: () => onComplete?.(), zoomstart: () => onComplete?.() });
  return null;
}
