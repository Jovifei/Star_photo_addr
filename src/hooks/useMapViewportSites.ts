import { useEffect, useMemo, useState } from "react";
import { useMap } from "react-leaflet";
import { mapViewportSites } from "@/lib/mapViewportSites";

export function useMapViewportSites<T extends { id: string; latitude: number; longitude: number }>(
  sites: T[], selectedId: string | null,
) {
  const map = useMap();
  const [bounds, setBounds] = useState(() => map.getBounds());

  useEffect(() => {
    const update = () => setBounds(map.getBounds());
    map.on("move zoom resize", update);
    update();
    return () => { map.off("move zoom resize", update); };
  }, [map]);

  return useMemo(() => mapViewportSites(sites, {
    south: bounds.getSouth(), north: bounds.getNorth(),
    west: bounds.getWest(), east: bounds.getEast(),
  }, selectedId), [bounds, sites, selectedId]);
}
