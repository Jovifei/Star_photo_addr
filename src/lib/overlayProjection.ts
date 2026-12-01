/** Latitude of a south-to-north raster row's pixel center in Leaflet EPSG:3857. */
export function overlayRowLatitude(south: number, north: number, row: number, height: number): number {
  const project = (latitude: number) => Math.asinh(Math.tan(Math.max(-85.0511287798, Math.min(85.0511287798, latitude)) * Math.PI / 180));
  const southY = project(south);
  const northY = project(north);
  const y = southY + (northY - southY) * ((row + 0.5) / height);
  return Math.atan(Math.sinh(y)) * 180 / Math.PI;
}
