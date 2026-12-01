"use client";

import { useEffect, useMemo, useState } from "react";
import { forecastTrustIssue } from "@/lib/forecastIntegrity";
import { forecastExpiryDeadlines, useDataExpiry } from "@/hooks/useDataExpiry";
import type { ForecastModel, Location, LocationForecast } from "@/lib/types";
import type { evaluateNight } from "@/lib/scoring";
import type { nightAstronomyFacts } from "@/lib/nightAstronomyFacts";

type NightModules = { evaluate: typeof evaluateNight; astronomy: typeof nightAstronomyFacts };

export function useNightEvidence(
  forecast: LocationForecast | null,
  location: Location | null,
  model: ForecastModel,
  night: string,
  leadIndex = 0,
) {
  const [modules, setModules] = useState<NightModules | null>(null);
  const [failure, setFailure] = useState<{ forecast: LocationForecast; location: Location; model: ForecastModel; night: string } | null>(null);
  const deadlines = useMemo(() => forecastExpiryDeadlines([forecast]), [forecast]);
  useDataExpiry(deadlines);
  const failed = failure?.forecast === forecast && failure?.location === location && failure?.model === model && failure?.night === night;
  const eligible = Boolean(forecast && location && forecast.locationId === location.id && !forecastTrustIssue(forecast, undefined, model));

  useEffect(() => {
    if (!eligible || modules || failed || !forecast || !location) return;
    let active = true;
    void Promise.all([import("@/lib/scoring"), import("@/lib/nightAstronomyFacts")]).then(([scoring, astronomy]) => {
      if (active) setModules({ evaluate: scoring.evaluateNight, astronomy: astronomy.nightAstronomyFacts });
    }).catch(() => { if (active) setFailure({ forecast, location, model, night }); });
    return () => { active = false; };
  }, [eligible, modules, failed, forecast, location, model, night]);

  const computed = useMemo(() => {
    if (!eligible || !modules || !forecast || !location) return { evaluation: null, astronomyFacts: null, error: false };
    try {
      return { evaluation: modules.evaluate(forecast, location, night, leadIndex), astronomyFacts: modules.astronomy(forecast, location, night), error: false };
    } catch {
      return { evaluation: null, astronomyFacts: null, error: true };
    }
  }, [eligible, modules, forecast, location, night, leadIndex]);

  return { evaluation: computed.evaluation, astronomyFacts: computed.astronomyFacts, loading: eligible && !modules && !failed, error: eligible && (failed || computed.error) };
}
