/** Synthetic acquisition predates generation; forecast date is not a source timestamp. */
export function freshCloudSeaFixture(siteIds: string[], now = Date.now()) {
  const sourceFetchedAt = new Date(now - 60_000).toISOString();
  return {
    generatedAt: new Date(now).toISOString(),
    provenance: { version: 1, sourcesBySite: Object.fromEntries(siteIds.map((id) => [id,
      (["surface", "pressure"] as const).map((dataset) => ({
        provider: "Open-Meteo", dataset, model: "gfs", sourceFetchedAt,
        providerRunAt: null, observedAt: null,
      })),
    ])) },
  };
}
