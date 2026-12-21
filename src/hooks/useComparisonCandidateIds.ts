"use client";

import { useContext, useMemo, useSyncExternalStore } from "react";
import { CUSTOM_CANDIDATES_STORAGE_KEY, DEFAULT_CANDIDATE_SEEDS } from "@/lib/constants";
import { StoreContext } from "@/lib/storeContext";

const defaultIds = new Set(DEFAULT_CANDIDATE_SEEDS.map(({ id }) => id));

function subscribeToCandidates(notify: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === CUSTOM_CANDIDATES_STORAGE_KEY || event.key === null) notify();
  }
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

function storedCandidates() {
  try {
    return localStorage.getItem(CUSTOM_CANDIDATES_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function useComparisonCandidateIds(): ReadonlySet<string> {
  const candidates = useContext(StoreContext)?.state.candidates;
  // A direct topic visit reads its shortlist without loading the observing session.
  const saved = useSyncExternalStore(subscribeToCandidates, storedCandidates, () => null);

  return useMemo(() => {
    if (candidates) return new Set(candidates.map(({ id }) => id));
    if (!saved) return defaultIds;
    try {
      const list: unknown = JSON.parse(saved);
      if (!Array.isArray(list)) return defaultIds;
      const ids = list.flatMap((entry) => entry && typeof entry.id === "string" ? [entry.id] : []);
      return ids.length ? new Set(ids) : defaultIds;
    } catch {
      return defaultIds;
    }
  }, [candidates, saved]);
}
