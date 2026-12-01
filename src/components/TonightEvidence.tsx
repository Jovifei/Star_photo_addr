"use client";

import "./deferred-panels.css";

import { useMemo } from "react";
import dynamic from "next/dynamic";
import ObservationDetails from "@/components/ObservationDetails";
import DecisionSummary from "@/components/workspace/DecisionSummary";
import ForecastAvailability from "@/components/workspace/ForecastAvailability";
import { useStore } from "@/lib/store";
import { nightAstronomyFacts } from "@/lib/nightAstronomyFacts";
import { evaluateNight } from "@/lib/scoring";
import { sameLocationIdentity } from "@/lib/locationIdentity";
import type { InspectorTabId } from "@/components/workspace/ContextInspector";

const LocationDetailCharts = dynamic(() => import("@/components/LocationDetailCharts"));
const HourlyForecastMatrix = dynamic(() => import("@/components/HourlyForecastMatrix"));
const StarWindowTable = dynamic(() => import("@/components/StarWindowTable"));

export default function TonightEvidence({
  onJumpToEvidence,
  compact = false,
  restoringLocationName,
}: {
  onJumpToEvidence?: (tab: InspectorTabId) => void;
  compact?: boolean;
  restoringLocationName?: string | null;
}) {
  const { state, addCandidate, removeCandidate, setCloud } = useStore();
  const leadIndex = Math.max(0, state.nightKeys.indexOf(state.selectedNight));
  const evaluation = useMemo(() => {
    if (
      !state.forecast ||
      state.forecast.metadata?.model !== state.cloudState.model ||
      !state.selectedLocation
    ) return null;
    return evaluateNight(
      state.forecast,
      state.selectedLocation,
      state.selectedNight,
      leadIndex,
    );
  }, [state.cloudState.model, state.forecast, state.selectedLocation, state.selectedNight, leadIndex]);

  const astronomyFacts = useMemo(() => nightAstronomyFacts(state.forecast?.metadata?.model === state.cloudState.model ? state.forecast : null, state.selectedLocation, state.selectedNight), [state.forecast, state.cloudState.model, state.selectedLocation, state.selectedNight]);

  const isCandidate = state.selectedLocation
    ? state.candidates.some((candidate) =>
        sameLocationIdentity(candidate, state.selectedLocation),
    )
    : false;

  const observationDetails = state.selectedLocation ? (
    <ObservationDetails
      sample={state.sample}
      evaluation={evaluation}
      astronomyFacts={astronomyFacts}
      location={state.selectedLocation}
      isCandidate={isCandidate}
      onAddCandidate={() => addCandidate(state.selectedLocation!)}
      onRemoveCandidate={() => {
        const match = state.candidates.find((c) =>
          sameLocationIdentity(c, state.selectedLocation),
        );
        if (match) removeCandidate(match.id);
      }}
    />
  ) : null;

  if (compact) return <><DecisionSummary evaluation={evaluation} restoringLocationName={restoringLocationName} /><ForecastAvailability />{observationDetails}</>;

  return (
    <>
      <DecisionSummary evaluation={evaluation} onJumpToEvidence={onJumpToEvidence} restoringLocationName={restoringLocationName} />
      <ForecastAvailability />
      {observationDetails}
      {evaluation && evaluation.hours && evaluation.hours.length > 0 && state.selectedLocation ? (
        <LocationDetailCharts
          evaluation={evaluation}
          location={state.selectedLocation}
          nightKey={state.selectedNight}
          activeHour={state.cloudState.activeForecastTime}
          activeEpoch={state.cloudState.activeForecastEpoch}
          onSelectHour={(time, epochSeconds) => setCloud({ activeForecastTime: time, activeForecastEpoch: epochSeconds ?? null })}
          model={state.cloudState.model}
        />
      ) : null}
      {evaluation?.hours && evaluation.hours.length > 0 ? (
        <div className="panel-section" style={{ marginTop: 12 }}>
          <HourlyForecastMatrix
            nightKey={state.selectedNight}
            hours={evaluation.hours}
            selectedTime={state.cloudState.activeForecastTime}
            selectedEpoch={state.cloudState.activeForecastEpoch}
            onSelectTime={(time, epochSeconds) =>
              setCloud({ activeForecastTime: time, activeForecastEpoch: epochSeconds })
            }
            title="逐小时气象与云量详情"
          />
        </div>
      ) : null}
      <StarWindowTable />
    </>
  );
}

