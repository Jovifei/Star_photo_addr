export interface MapViewportBounds {
  south: number;
  north: number;
  west: number;
  east: number;
}

/** Keep nearby markers mounted and place wrapped longitudes in the visible world copy. */
export function mapViewportSites<T extends { id: string; latitude: number; longitude: number }>(
  sites: T[], bounds: MapViewportBounds, selectedId: string | null, padding = 0.2,
): Array<{ site: T; longitude: number }> {
  const east = bounds.east < bounds.west
    ? bounds.east + 360 * Math.ceil((bounds.west - bounds.east) / 360)
    : bounds.east;
  const latPadding = (bounds.north - bounds.south) * padding;
  const lngPadding = (east - bounds.west) * padding;
  const west = bounds.west - lngPadding;
  const paddedEast = east + lngPadding;
  const center = (bounds.west + east) / 2;

  return sites.flatMap((site) => {
    const longitude = site.longitude + 360 * Math.round((center - site.longitude) / 360);
    return site.id === selectedId || (
      site.latitude >= bounds.south - latPadding && site.latitude <= bounds.north + latPadding &&
      longitude >= west && longitude <= paddedEast
    ) ? [{ site, longitude }] : [];
  });
}
