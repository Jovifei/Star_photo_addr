export function normalizeOmPressurePercentage(field, value, encoding) {
  if (!/^(cloud_cover|relative_humidity)_\d+hPa$/.test(field) ||
      !Number.isFinite(value) || value <= 100 || !Array.isArray(encoding)) return value;

  const [compression, scale, offset] = encoding;
  if (compression !== "pfor_delta_2d_int16" || typeof scale !== "number" ||
      !(scale > 0 && scale <= 1) || offset !== 0) return value;

  // OM rounds the scaled Float32 to an integer, then decodes back to Float32.
  const upperCode = Math.round(Math.fround(100 * scale));
  return value === Math.fround(upperCode / scale) ? 100 : value;
}

export function normalizeOmNativeElevation(grid) {
  // Open-Meteo represents its GFS sea grid with the -999 marker and numeric elevation 0.
  return (grid.providerModel === "ncep_gfs013" || grid.providerModel === "ncep_gfs025") &&
    grid.elevation === -999 ? 0 : grid.elevation;
}
