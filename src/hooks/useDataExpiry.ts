"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_FORECAST_AGE_MS } from "@/lib/forecastIntegrity";
import type { LocationForecast } from "@/lib/types";

/** Absolute instants after which each supplied weather timestamp is expired. */
export function forecastExpiryDeadlines(forecasts: Iterable<LocationForecast | null | undefined>): number[] {
  const deadlines: number[] = [];
  for (const forecast of forecasts) {
    if (!forecast) continue;
    for (const timestamp of [forecast.fetchedAt, forecast.metadata?.fetchedAt, forecast.metadata?.sourceFetchedAt]) {
      if (typeof timestamp !== "string" || !/(Z|[+-]\d{2}:\d{2})$/i.test(timestamp)) continue;
      const instant = Date.parse(timestamp);
      if (Number.isFinite(instant)) deadlines.push(instant + MAX_FORECAST_AGE_MS + 1);
    }
  }
  return deadlines;
}

/** Re-evaluate retained evidence at its source deadlines and on page resume. */
export function useDataExpiry(deadlines: readonly number[]): number {
  const [revision, setRevision] = useState(0);
  const [initialTime] = useState(Date.now);
  const consumed = useRef(new Set(deadlines.filter((deadline) => Number.isFinite(deadline) && deadline <= initialTime)));
  useEffect(() => {
    let timer: number | undefined;
    const activeDeadlines = new Set(deadlines.filter(Number.isFinite));
    for (const deadline of consumed.current) if (!activeDeadlines.has(deadline)) consumed.current.delete(deadline);
    const schedule = (forceRevision = false) => {
      if (timer !== undefined) window.clearTimeout(timer);
      const now = Date.now();
      let next = Infinity;
      let expired = false;
      for (const deadline of activeDeadlines) {
        if (deadline > now) {
          consumed.current.delete(deadline);
          next = Math.min(next, deadline);
        } else if (!consumed.current.has(deadline)) {
          consumed.current.add(deadline);
          expired = true;
        }
      }
      if (expired || forceRevision) setRevision((value) => value + 1);
      if (Number.isFinite(next)) timer = window.setTimeout(() => schedule(), Math.min(next - now, 2_147_483_647));
    };
    const resume = () => {
      if (document.visibilityState === "visible") schedule(true);
    };
    schedule();
    document.addEventListener("visibilitychange", resume);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [deadlines]);
  return revision;
}
