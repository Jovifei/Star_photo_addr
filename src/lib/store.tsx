"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_CLOUD_STATE,
  DEFAULT_CANDIDATE_SEEDS,
  CUSTOM_CANDIDATES_STORAGE_KEY,
  FORECAST_THEME_STORAGE_KEY,
  OBSERVING_BANDS_STORAGE_KEY,
  OBSERVING_BORTLE_LEVELS_STORAGE_KEY,
  OBSERVING_BORTLE_LIMIT_STORAGE_KEY,
  OBSERVING_MAP_VIEW_STORAGE_KEY,
  OBSERVING_RECOMMENDED_ONLY_STORAGE_KEY,
  OBSERVING_THRESHOLD_STORAGE_KEY,
  SELECTED_LOCATION_STORAGE_KEY,
  MAX_SHORTLIST_SIZE,
} from "@/lib/constants";
import {
  currentNightKey,
  initialForecastTime,
  nightHourIndex,
  nightRangeKeys,
} from "@/lib/nighttime";
import { sampleBortle } from "@/lib/darksky";
import { hasDarkSkyLayer } from "@/lib/assets";
import { resolveElevation } from "@/lib/elevationLookup";
import type {
  BortleLevel,
  CityCandidate,
  CloudGridData,
  CloudState,
  DarkSkySample,
  ForecastTheme,
  Location,
  LocationForecast,
  ForecastModel,
  MapViewMode,
  MapWorkspace,
  RecommendationBand,
  SatelliteFrame,
} from "@/lib/types";
import {
  DEFAULT_BORTLE_LEVELS,
  bortleLevelsForLimit,
  normalizeBortleLevels,
} from "@/lib/bortleFilters";
import { dataAgeMs, forecastAgeMs, forecastTrustIssue, MAX_FORECAST_AGE_MS } from "@/lib/forecastIntegrity";
import { forecastExpiryDeadlines, useDataExpiry } from "@/hooks/useDataExpiry";
import { normalizeForecastDaysForModel, requestForecastResponse } from "@/lib/forecastClient";
import {
  dedupeLocationIdentities,
  sameLocationIdentity,
  stableSampleLocationId,
} from "@/lib/locationIdentity";

interface AppState {
  sample: DarkSkySample | null;
  selectedLocation: Location | null;
  /** Changes only when the user selects a different point. */
  locationSelectionRevision: number;
  forecast: LocationForecast | null;
  nightKeys: string[];
  selectedNight: string;
  /** User/URL choices survive location hydration, even if their value is unchanged. */
  pointClockSource: "auto" | "explicit";
  /** Stable selected-point page-session start for the weather rail. */
  forecastWindowStart: string;
  /** China observing-catalog clock remains independent from an overseas selected point. */
  catalogNightKeys: string[];
  catalogSelectedNight: string;
  catalogForecastWindowStart: string;
  catalogForecastTime: string | null;
  bortleEnabled: boolean;
  cloudState: CloudState;
  /** Single model used by the candidate comparison surfaces, independent of the raster model. */
  candidateForecastModel: ForecastModel;
  candidates: CityCandidate[];
  detailOpen: boolean;
  loading: boolean;
  error: string;
  /** Explicit upstream-state reporting for the selected location's forecast. */
  forecastAvailability: {
    error: string | null;
    lastSuccessAt: string | null;
    staleInUse: boolean;
    freshnessStatus?: "expired" | "unknown";
  };
  cloudGrid: CloudGridData | null;
  cloudGridLoading: boolean;
  satelliteFrames: SatelliteFrame[];
  forecastCache: Map<string, LocationForecast>;
  mapViewMode: MapViewMode;
  /** Which question the shared map answers tonight vs long-term baseline. */
  mapWorkspace: MapWorkspace;
  /** Cross-product prediction lens (star vs cloud-sea scoring). */
  forecastTheme: ForecastTheme;
  recommendationThreshold: number;
  /** Individually selected Bortle classes; default is B1-B3. */
  observingBortleLevels: BortleLevel[];
  /** Legacy contiguous limit retained for old callers and localStorage migration. */
  observingBortleLimit: 3 | 4;
  recommendedOnly: boolean;
  visibleRecommendationBands: RecommendationBand[];
  /** Monotonic token observed by every data layer after a manual refresh. */
  dataRefreshRevision: number;
}

type InitialClock = { night: string; forecastTime: string };

function createInitialState({ night: homeNight, forecastTime: homeForecastTime }: InitialClock): AppState {
  const homeNights = nightRangeKeys(homeNight, 7);
  return {
    sample: null,
    selectedLocation: null,
    locationSelectionRevision: 0,
    forecast: null,
    nightKeys: homeNights,
    selectedNight: homeNight,
    pointClockSource: "auto",
    forecastWindowStart: homeForecastTime,
    catalogNightKeys: [...homeNights],
    catalogSelectedNight: homeNight,
    catalogForecastWindowStart: homeForecastTime,
    catalogForecastTime: homeForecastTime,
    bortleEnabled: hasDarkSkyLayer(),
    cloudState: {
      ...DEFAULT_CLOUD_STATE,
      activeForecastTime: homeForecastTime,
      timeIndex: nightHourIndex(homeForecastTime),
    },
    candidateForecastModel: "best_match",
    candidates: [...DEFAULT_CANDIDATE_SEEDS],
    detailOpen: false,
    loading: false,
    error: "",
    forecastAvailability: { error: null, lastSuccessAt: null, staleInUse: false },
    cloudGrid: null,
    cloudGridLoading: false,
    satelliteFrames: [],
    forecastCache: new Map(),
    mapViewMode: "combined",
    mapWorkspace: "tonight",
    forecastTheme: "star",
    recommendationThreshold: 70,
    observingBortleLevels: [...DEFAULT_BORTLE_LEVELS],
    observingBortleLimit: 3,
    recommendedOnly: false,
    visibleRecommendationBands: [
      "priority",
      "recommended",
      "watch",
      "not-recommended",
    ],
    dataRefreshRevision: 0,
  };
}

type Action =
  | { type: "SET_SAMPLE"; sample: DarkSkySample | null }
  | { type: "SET_LOCATION"; location: Location | null; restoring?: boolean }
  | { type: "HYDRATE_LOCATION"; location: Location }
  | { type: "NORMALIZE_LOCATION"; original: Location; normalized: Location }
  | { type: "SET_FORECAST"; forecast: LocationForecast | null }
  | { type: "SELECT_NIGHT"; nightKey: string }
  | { type: "SELECT_CATALOG_NIGHT"; nightKey: string }
  | { type: "SET_CATALOG_FORECAST_TIME"; forecastTime: string | null }
  | {
      type: "SYNC_LOCATION_CLOCK";
      locationId: string;
      expectedNight: string;
      expectedForecastTime: string | null;
      timeZone: string;
      night: string;
      forecastTime: string;
    }
  | {
      type: "SYNC_INITIAL_CLOCK";
      expectedNight: string;
      expectedForecastTime: string;
      night: string;
      forecastTime: string;
    }
  | { type: "SET_BORTLE"; enabled: boolean }
  | { type: "SET_CLOUD"; partial: Partial<CloudState>; source: "auto" | "explicit" }
  | { type: "SET_CANDIDATE_FORECAST_MODEL"; model: ForecastModel }
  | { type: "SET_CANDIDATES"; candidates: CityCandidate[] }
  | { type: "NORMALIZE_CANDIDATES"; original: CityCandidate[]; normalized: CityCandidate[] }
  | { type: "ADD_CANDIDATE"; candidate: CityCandidate }
  | { type: "REMOVE_CANDIDATE"; id: string }
  | { type: "SET_DETAIL_OPEN"; open: boolean }
  | { type: "SET_LOADING"; loading: boolean }
  | { type: "SET_ERROR"; error: string }
  | { type: "SET_FORECAST_UNAVAILABLE"; error: string }
  | { type: "SET_FORECAST_SUCCESS"; fetchedAt: string | null }
  | { type: "SET_CLOUD_GRID"; data: CloudGridData | null }
  | { type: "SET_CLOUD_GRID_LOADING"; loading: boolean }
  | { type: "SET_SATELLITE_FRAMES"; frames: SatelliteFrame[] }
  | { type: "CACHE_FORECAST"; locationId: string; forecast: LocationForecast }
  | { type: "CLEAR_FORECAST_CACHE" }
  | { type: "SET_MAP_VIEW_MODE"; mode: MapViewMode }
  | { type: "SET_MAP_WORKSPACE"; workspace: MapWorkspace }
  | { type: "SET_FORECAST_THEME"; theme: ForecastTheme }
  | { type: "SET_RECOMMENDATION_THRESHOLD"; threshold: number }
  | { type: "SET_OBSERVING_BORTLE_LEVELS"; levels: BortleLevel[] }
  | { type: "SET_OBSERVING_BORTLE_LIMIT"; limit: 3 | 4 }
  | { type: "SET_RECOMMENDED_ONLY"; enabled: boolean }
  | { type: "SET_RECOMMENDATION_BANDS"; bands: RecommendationBand[] }
  | { type: "REFRESH_DATA"; revision: number };

export function forecastCacheKey(locationId: string, model: ForecastModel): string {
  return `${locationId}|${model}`;
}

export function cachedForecast(
  cache: Map<string, LocationForecast>,
  locationId: string,
  model: ForecastModel,
  location?: Pick<Location, "latitude" | "longitude">,
): LocationForecast | null {
  const value = cache.get(forecastCacheKey(locationId, model));
  if (!value || value.metadata?.model !== model) return null;
  if (location && (!Number.isFinite(value.requestedLatitude) || !Number.isFinite(value.requestedLongitude) || Math.abs(value.requestedLatitude! - location.latitude) > 1e-5 || Math.abs(value.requestedLongitude! - location.longitude) > 1e-5)) return null;
  return value;
}

function markForecastStale(forecast: LocationForecast): LocationForecast {
  return {
    ...forecast,
    metadata: forecast.metadata
      ? { ...forecast.metadata, stale: true }
      : undefined,
  };
}

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "SET_SAMPLE":
      return { ...state, sample: action.sample };
    case "SET_LOCATION":
      return { ...state, selectedLocation: action.location,
        locationSelectionRevision: state.locationSelectionRevision +
          Number(Boolean(action.location && !action.restoring && !sameLocationIdentity(state.selectedLocation, action.location))) };
    case "HYDRATE_LOCATION":
      return state.selectedLocation ? state : { ...state, selectedLocation: action.location };
    case "NORMALIZE_LOCATION": {
      const current = state.selectedLocation;
      const original = action.original;
      if (!current || current.id !== original.id || current.latitude !== original.latitude || current.longitude !== original.longitude
        || current.name !== original.name || current.province !== original.province || current.area !== original.area) return state;
      return { ...state, selectedLocation: { ...current, name: action.normalized.name, province: action.normalized.province, area: action.normalized.area } };
    }
    case "SET_FORECAST":
      return { ...state, forecast: action.forecast };
    case "SELECT_NIGHT":
      return { ...state, selectedNight: action.nightKey, pointClockSource: "explicit" };
    case "SELECT_CATALOG_NIGHT":
      return { ...state, catalogSelectedNight: action.nightKey };
    case "SET_CATALOG_FORECAST_TIME":
      return { ...state, catalogForecastTime: action.forecastTime };
    case "SYNC_LOCATION_CLOCK": {
      if (state.selectedLocation?.id !== action.locationId) return state;
      const selectedLocation = { ...state.selectedLocation, timezone: action.timeZone };
      if (
        state.pointClockSource === "explicit" ||
        state.selectedNight !== action.expectedNight ||
        state.cloudState.activeForecastTime !== action.expectedForecastTime
      ) return { ...state, selectedLocation, forecastWindowStart: action.forecastTime };
      return {
        ...state,
        selectedLocation,
        forecastWindowStart: action.forecastTime,
        nightKeys: nightRangeKeys(action.night, 7),
        selectedNight: action.night,
        cloudState: {
          ...state.cloudState,
          activeForecastTime: action.forecastTime,
          activeForecastEpoch: null,
          timeIndex: nightHourIndex(action.forecastTime),
        },
      };
    }
    case "SYNC_INITIAL_CLOCK": {
      const catalogClockIsAutomatic =
        state.catalogSelectedNight === action.expectedNight &&
        state.catalogForecastTime === action.expectedForecastTime;
      const pointClockIsAutomatic =
        state.pointClockSource === "auto" &&
        state.selectedNight === action.expectedNight &&
        state.cloudState.activeForecastTime === action.expectedForecastTime;
      const next = {
        ...state,
        forecastWindowStart: action.forecastTime,
        ...(catalogClockIsAutomatic
          ? {
              catalogNightKeys: nightRangeKeys(action.night, 7),
              catalogSelectedNight: action.night,
              catalogForecastWindowStart: action.forecastTime,
              catalogForecastTime: action.forecastTime,
            }
          : {}),
      };
      if (!pointClockIsAutomatic) return next;
      return {
        ...next,
        nightKeys: nightRangeKeys(action.night, 7),
        selectedNight: action.night,
        cloudState: {
          ...state.cloudState,
          activeForecastTime: action.forecastTime,
          activeForecastEpoch: null,
          timeIndex: nightHourIndex(action.forecastTime),
        },
      };
    }
    case "SET_BORTLE":
      return { ...state, bortleEnabled: action.enabled };
    case "SET_CLOUD": {
      const partial = { ...action.partial };
      if (partial.activeForecastTime !== undefined && partial.activeForecastEpoch === undefined) partial.activeForecastEpoch = null;
      if (action.source === "auto" && state.pointClockSource === "explicit") {
        if (partial.activeForecastTime !== state.cloudState.activeForecastTime) delete partial.timeIndex;
        delete partial.activeForecastTime;
        delete partial.activeForecastEpoch;
        if (!Object.keys(partial).length) return state;
      }
      const pointClockSource = action.source === "explicit" && partial.activeForecastTime != null
        ? "explicit" as const : state.pointClockSource;
      if (partial.model && partial.model !== state.cloudState.model) {
        return {
          ...state,
          pointClockSource,
          cloudState: { ...state.cloudState, ...partial },
          forecast: null,
          loading: false,
          error: "",
          forecastAvailability: { error: null, lastSuccessAt: null, staleInUse: false },
        };
      }
      return { ...state, pointClockSource, cloudState: { ...state.cloudState, ...partial } };
    }
    case "SET_CANDIDATE_FORECAST_MODEL":
      return state.candidateForecastModel === action.model ? state : { ...state, candidateForecastModel: action.model };
    case "SET_CANDIDATES":
      return {
        ...state,
        candidates: dedupeLocationIdentities(action.candidates).slice(0, MAX_SHORTLIST_SIZE),
      };
    case "NORMALIZE_CANDIDATES": {
      const replacements = new Map(action.original.map((candidate, index) => [candidate, action.normalized[index]]));
      return { ...state, candidates: state.candidates.map((candidate) => replacements.get(candidate) ?? candidate) };
    }
    case "ADD_CANDIDATE":
      if (
        state.candidates.some((candidate) =>
          sameLocationIdentity(candidate, action.candidate),
        )
      ) {
        return state;
      }
      return {
        ...state,
        candidates:
          state.candidates.length >= MAX_SHORTLIST_SIZE
            ? state.candidates
            : [...state.candidates, action.candidate],
      };
    case "REMOVE_CANDIDATE":
      return {
        ...state,
        candidates: state.candidates.filter((candidate) => candidate.id !== action.id),
      };
    case "SET_DETAIL_OPEN":
      return { ...state, detailOpen: action.open };
    case "SET_LOADING":
      return { ...state, loading: action.loading };
    case "SET_ERROR":
      return { ...state, error: action.error };
    case "SET_FORECAST_UNAVAILABLE":
      return {
        ...state,
        forecastAvailability: {
          error: action.error,
          lastSuccessAt: state.forecastAvailability.lastSuccessAt,
          // Previous data stays on screen during a failed manual refresh.
          staleInUse: state.forecast != null,
        },
      };
    case "SET_FORECAST_SUCCESS":
      return {
        ...state,
        forecastAvailability: {
          error: null,
          lastSuccessAt: action.fetchedAt,
          staleInUse: false,
        },
      };
    case "SET_CLOUD_GRID":
      return state.cloudGrid === action.data ? state : { ...state, cloudGrid: action.data };
    case "SET_CLOUD_GRID_LOADING":
      return state.cloudGridLoading === action.loading ? state : { ...state, cloudGridLoading: action.loading };
    case "SET_SATELLITE_FRAMES":
      return !state.satelliteFrames.length && !action.frames.length ? state : { ...state, satelliteFrames: action.frames };
    case "CACHE_FORECAST": {
      const next = new Map(state.forecastCache);
      const model = action.forecast.metadata?.model;
      if (!model) return state;
      next.set(forecastCacheKey(action.locationId, model), action.forecast);
      return { ...state, forecastCache: next };
    }
    case "CLEAR_FORECAST_CACHE":
      return { ...state, forecastCache: new Map() };
    case "SET_MAP_VIEW_MODE":
      return state.mapViewMode === action.mode ? state : { ...state, mapViewMode: action.mode };
    case "SET_MAP_WORKSPACE":
      return state.mapWorkspace === action.workspace ? state : { ...state, mapWorkspace: action.workspace };
    case "SET_FORECAST_THEME":
      return state.forecastTheme === action.theme ? state : { ...state, forecastTheme: action.theme };
    case "SET_RECOMMENDATION_THRESHOLD":
      return {
        ...state,
        recommendationThreshold: Math.min(
          90,
          Math.max(50, Math.round(action.threshold)),
        ),
      };
    case "SET_OBSERVING_BORTLE_LIMIT":
      return {
        ...state,
        observingBortleLevels: bortleLevelsForLimit(action.limit),
        observingBortleLimit: action.limit,
      };
    case "SET_OBSERVING_BORTLE_LEVELS": {
      const levels = normalizeBortleLevels(action.levels);
      return {
        ...state,
        observingBortleLevels: levels,
        observingBortleLimit: levels.includes(4) ? 4 : 3,
      };
    }
    case "SET_RECOMMENDED_ONLY":
      return { ...state, recommendedOnly: action.enabled };
    case "SET_RECOMMENDATION_BANDS":
      return { ...state, visibleRecommendationBands: action.bands };
    case "REFRESH_DATA":
      return { ...state, dataRefreshRevision: action.revision };
    default:
      return state;
  }
}

async function fetchForecastFor(
  location: Location,
  model: CloudState["model"] = DEFAULT_CLOUD_STATE.model,
  forceRefresh = false,
): Promise<LocationForecast | null> {
  const result = await requestForecastResponse(
    [location],
    model,
    normalizeForecastDaysForModel(14, model),
    forceRefresh,
  );
  const forecast = result.data.locations[0] ?? null;
  if (!forecast) throw new Error("天气响应没有返回选中地点");
  // forecastClient has verified this response slot's requested coordinates.
  // API coordinate IDs and local catalog/search IDs are different namespaces.
  return { ...forecast, locationId: location.id };
}

interface StoreContextValue {
  state: AppState;
  selectLocation: (location: Location, model?: CloudState["model"], normalizeText?: boolean, restoring?: boolean) => Promise<void>;
  sampleAt: (
    latitude: number,
    longitude: number,
    elevation?: number | null,
    name?: string,
    model?: CloudState["model"],
    forceRefresh?: boolean,
  ) => Promise<void>;
  refreshData: () => Promise<void>;
  selectNight: (nightKey: string) => void;
  selectCatalogCandidate: (candidate: CityCandidate) => Promise<void>;
  selectCatalogNight: (nightKey: string) => void;
  setCatalogForecastTime: (forecastTime: string | null) => void;
  toggleBortle: () => void;
  setCloud: (partial: Partial<CloudState>, source?: "auto" | "explicit") => void;
  setCandidateForecastModel: (model: ForecastModel) => void;
  setCandidates: (candidates: CityCandidate[]) => void;
  addCandidate: (location: Location) => void;
  removeCandidate: (id: string) => void;
  setDetailOpen: (open: boolean) => void;
  locate: (latitude: number, longitude: number) => void;
  setCloudGrid: (data: CloudGridData | null) => void;
  setCloudGridLoading: (loading: boolean) => void;
  setSatelliteFrames: (frames: SatelliteFrame[]) => void;
  cacheForecast: (locationId: string, forecast: LocationForecast) => void;
  clearForecastCache: () => void;
  setMapViewMode: (mode: MapViewMode) => void;
  setMapWorkspace: (workspace: MapWorkspace) => void;
  setForecastTheme: (theme: ForecastTheme) => void;
  setRecommendationThreshold: (threshold: number) => void;
  setObservingBortleLevels: (levels: BortleLevel[]) => void;
  setObservingBortleLimit: (limit: 3 | 4) => void;
  setRecommendedOnly: (enabled: boolean) => void;
  setRecommendationBands: (bands: RecommendationBand[]) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

/**
 * Minimum gap between two forecast requests for the SAME location. Manual
 * retries and forced refreshes bypass the HTTP cache, so without this guard a
 * fast-failing upstream (Open-Meteo 429) lets click-spam drain the quota.
 */
export const FORECAST_SAMPLE_COOLDOWN_MS = 10_000;

function needsChineseNormalization(location: { name?: string | null; province?: string | null; area?: string | null }): boolean {
  if (!location || typeof location !== "object") return false;
  return [location.name, location.province, location.area].some((value) => typeof value === "string" && /[\u3400-\u9fff\uf900-\ufaff]/.test(value));
}

export function StoreProvider({
  children,
  initialNow,
  initialClock,
}: {
  children: ReactNode;
  initialNow: string;
  initialClock?: InitialClock;
}) {
  const homeClock = useMemo(() => {
    if (initialClock) return initialClock;
    const now = new Date(initialNow);
    return { night: currentNightKey(now), forecastTime: initialForecastTime(now) };
  }, [initialNow, initialClock]);
  const [state, dispatch] = useReducer(reducer, homeClock, createInitialState);
  const [candidatesHydrated, setCandidatesHydrated] = useState(false);
  const allowEmptyCandidatePersistRef = useRef(false);
  const forecastHydrationKeyRef = useRef<string | null>(null);
  const selectedLocationIdRef = useRef<string | null>(null);
  const currentModelRef = useRef<CloudState["model"]>(DEFAULT_CLOUD_STATE.model);
  const pendingModelRef = useRef<CloudState["model"] | null>(null);
  const latestForecastRequestRef = useRef(0);
  const forecastInFlightRef = useRef(false);
  const lastForecastAttemptRef = useRef<{ key: string; at: number } | null>(null);
  const persistTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const providerMounted = useRef(false);

  useEffect(() => {
    providerMounted.current = true;
    return () => { providerMounted.current = false; };
  }, []);

  useEffect(() => {
    const now = new Date();
    const { night: expectedNight, forecastTime: expectedForecastTime } = homeClock;
    const night = currentNightKey(now);
    const forecastTime = initialForecastTime(now);
    if (night === expectedNight && forecastTime === expectedForecastTime) return;
    dispatch({
      type: "SYNC_INITIAL_CLOCK",
      expectedNight,
      expectedForecastTime,
      night,
      forecastTime,
    });
  }, [homeClock]);

  useEffect(() => {
    selectedLocationIdRef.current = state.selectedLocation?.id ?? null;
  }, [state.selectedLocation]);

  useEffect(() => {
    if (pendingModelRef.current && pendingModelRef.current !== state.cloudState.model) return;
    if (pendingModelRef.current === state.cloudState.model) pendingModelRef.current = null;
    if (currentModelRef.current === state.cloudState.model) return;
    currentModelRef.current = state.cloudState.model;
    latestForecastRequestRef.current += 1;
    forecastHydrationKeyRef.current = null;
    forecastInFlightRef.current = false;
  }, [state.cloudState.model]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SELECTED_LOCATION_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Location;
      if (
        parsed &&
        typeof parsed.latitude === "number" &&
        typeof parsed.longitude === "number" &&
        Number.isFinite(parsed.latitude) &&
        Number.isFinite(parsed.longitude) &&
        parsed.latitude >= -90 &&
        parsed.latitude <= 90 &&
        parsed.longitude >= -180 &&
        parsed.longitude <= 180 &&
        typeof parsed.id === "string" &&
        typeof parsed.name === "string"
      ) {
        const isLegacyPlaceholder =
          parsed.id === "planner-0.00000-0.00000" &&
          parsed.name === "星野决策点位" &&
          parsed.source === "搜索";
        if (isLegacyPlaceholder) {
          localStorage.removeItem(SELECTED_LOCATION_STORAGE_KEY);
        } else {
          dispatch({ type: "HYDRATE_LOCATION", location: parsed });
          if (needsChineseNormalization(parsed)) {
            void import("@/lib/chineseText").then(({ normalizeLocationTexts }) => {
              if (providerMounted.current) dispatch({ type: "NORMALIZE_LOCATION", original: parsed, normalized: normalizeLocationTexts(parsed) });
            }).catch(() => { /* Keep the original usable when the dictionary cannot load. */ });
          }
        }
      } else {
        localStorage.removeItem(SELECTED_LOCATION_STORAGE_KEY);
      }
    } catch {
      // Optional persisted state may be corrupt or unavailable.
    }
  }, []);

  useEffect(() => {
    try {
      const mode = localStorage.getItem(OBSERVING_MAP_VIEW_STORAGE_KEY);
      if (mode === "satellite" || mode === "combined") {
        dispatch({ type: "SET_MAP_VIEW_MODE", mode });
      }
      // Stargazing workspace always defaults to 'star' theme. Cloud sea has its own dedicated workspace.
      dispatch({ type: "SET_FORECAST_THEME", theme: "star" });
      const rawThreshold = localStorage.getItem(OBSERVING_THRESHOLD_STORAGE_KEY);
      if (rawThreshold !== null) {
        const threshold = Number(rawThreshold);
        if (Number.isFinite(threshold)) {
          dispatch({ type: "SET_RECOMMENDATION_THRESHOLD", threshold });
        }
      }
      const limit = Number(localStorage.getItem(OBSERVING_BORTLE_LIMIT_STORAGE_KEY));
      if (limit === 3 || limit === 4) {
        dispatch({ type: "SET_OBSERVING_BORTLE_LIMIT", limit });
      }
      const levels = localStorage.getItem(OBSERVING_BORTLE_LEVELS_STORAGE_KEY);
      if (levels) {
        const parsed = JSON.parse(levels) as unknown;
        if (Array.isArray(parsed)) {
          dispatch({
            type: "SET_OBSERVING_BORTLE_LEVELS",
            levels: normalizeBortleLevels(parsed),
          });
        }
      }
      const recommendedOnly = localStorage.getItem(OBSERVING_RECOMMENDED_ONLY_STORAGE_KEY);
      if (recommendedOnly === "true" || recommendedOnly === "false") {
        dispatch({ type: "SET_RECOMMENDED_ONLY", enabled: recommendedOnly === "true" });
      }
      const bands = localStorage.getItem(OBSERVING_BANDS_STORAGE_KEY);
      if (bands) {
        const parsed = JSON.parse(bands) as unknown;
        if (
          Array.isArray(parsed) &&
          parsed.every(
            (band) =>
              band === "priority" ||
              band === "recommended" ||
              band === "watch" ||
              band === "not-recommended",
          )
        ) {
          dispatch({ type: "SET_RECOMMENDATION_BANDS", bands: parsed as RecommendationBand[] });
        }
      }
    } catch {
      // Local preferences are optional.
    }
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_CANDIDATES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CityCandidate[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          dispatch({ type: "SET_CANDIDATES", candidates: parsed });
          if (JSON.stringify(parsed) !== JSON.stringify(DEFAULT_CANDIDATE_SEEDS) && parsed.some(needsChineseNormalization)) {
            void import("@/lib/chineseText").then(({ normalizeLocationTexts }) => {
              if (providerMounted.current) dispatch({ type: "NORMALIZE_CANDIDATES", original: parsed, normalized: parsed.map(normalizeLocationTexts) });
            }).catch(() => { /* Keep restored candidates when the dictionary cannot load. */ });
          }
        }
      }
    } catch {
      // Ignore stale/corrupt local data.
    } finally {
      setCandidatesHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (persistTimer.current) clearTimeout(persistTimer.current);
    if (!state.selectedLocation) return;
    persistTimer.current = setTimeout(() => {
      try {
        localStorage.setItem(
          SELECTED_LOCATION_STORAGE_KEY,
          JSON.stringify(state.selectedLocation),
        );
      } catch {
        // Persistence failure does not block the current session.
      }
    }, 500);
    return () => {
      if (persistTimer.current) clearTimeout(persistTimer.current);
    };
  }, [state.selectedLocation]);

  useEffect(() => {
    if (!candidatesHydrated) return;
    try {
      if (state.candidates.length === 0 && !allowEmptyCandidatePersistRef.current) {
        const raw = localStorage.getItem(CUSTOM_CANDIDATES_STORAGE_KEY);
        const stored = raw ? (JSON.parse(raw) as unknown) : [];
        if (Array.isArray(stored) && stored.length > 0) {
          // The first empty snapshot after mount must not wipe restored records.
          return;
        }
      }
      allowEmptyCandidatePersistRef.current = true;
      localStorage.setItem(
        CUSTOM_CANDIDATES_STORAGE_KEY,
        JSON.stringify(state.candidates),
      );
    } catch {
      // Current in-memory candidates remain usable.
    }
  }, [candidatesHydrated, state.candidates]);

  const syncLocationClock = useCallback((
    locationId: string,
    forecast: LocationForecast,
    expectedNight: string,
    expectedForecastTime: string | null,
  ) => {
    try {
      const now = new Date();
      const night = currentNightKey(now, forecast.timezone);
      const forecastTime = initialForecastTime(now, forecast.timezone);
      dispatch({
        type: "SYNC_LOCATION_CLOCK",
        locationId,
        expectedNight,
        expectedForecastTime,
        timeZone: forecast.timezone,
        night,
        forecastTime,
      });
    } catch {
      // Invalid provider timezone: preserve the existing point clock.
    }
  }, []);

  const selectLocation = useCallback(
    async (location: Location, model?: CloudState["model"], normalizeText = false, restoring = false) => {
      const selectedModel = model ?? state.cloudState.model;
      const expectedNight = state.selectedNight;
      const expectedForecastTime = state.cloudState.activeForecastTime ?? null;
      currentModelRef.current = selectedModel;
      pendingModelRef.current = selectedModel;
      const requestId = ++latestForecastRequestRef.current;
      selectedLocationIdRef.current = location.id;
      // This location+model pair now has an explicit request in flight. Mark it
      // so the background hydration effect does not silently retry it: such a
      // retry used to land after a 429 and hide the failure from the user.
      forecastHydrationKeyRef.current = `${location.id}|${selectedModel}`;
      const cached = cachedForecast(state.forecastCache, location.id, selectedModel, location);
      dispatch({ type: "SET_LOCATION", location, restoring });
      if (normalizeText && needsChineseNormalization(location)) {
        void import("@/lib/chineseText").then(({ normalizeLocationTexts }) => {
          if (providerMounted.current) dispatch({ type: "NORMALIZE_LOCATION", original: location, normalized: normalizeLocationTexts(location) });
        }).catch(() => { /* Keep the original usable when the dictionary cannot load. */ });
      }
      dispatch({ type: "SET_DETAIL_OPEN", open: true });
      dispatch({ type: "SET_LOADING", loading: true });
      forecastInFlightRef.current = true;
      dispatch({ type: "SET_ERROR", error: "" });
      dispatch({ type: "SET_SAMPLE", sample: null });
      if (cached) {
        dispatch({ type: "SET_FORECAST", forecast: cached });
        const cachedIssue = forecastTrustIssue(cached, Date.now(), selectedModel);
        if (cachedIssue) dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: cachedIssue });
        else syncLocationClock(location.id, cached, expectedNight, expectedForecastTime);
      } else {
        dispatch({ type: "SET_FORECAST", forecast: null });
      }
      try {
        const forecast = await fetchForecastFor(location, selectedModel);
        if (requestId !== latestForecastRequestRef.current || currentModelRef.current !== selectedModel) return;
        dispatch({ type: "SET_FORECAST", forecast });
        const issue = forecastTrustIssue(forecast, Date.now(), selectedModel);
        if (!forecast || issue) {
          dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: issue ?? "天气数据不可用" });
        } else {
          dispatch({ type: "SET_FORECAST_SUCCESS", fetchedAt: forecast.fetchedAt });
          syncLocationClock(location.id, forecast, expectedNight, expectedForecastTime);
        }
        if (forecast) {
          dispatch({ type: "CACHE_FORECAST", locationId: location.id, forecast });
        }
      } catch (error) {
        if (requestId !== latestForecastRequestRef.current || currentModelRef.current !== selectedModel) return;
        const message = error instanceof Error ? error.message : "天气请求失败";
        const fallback = cachedForecast(state.forecastCache, location.id, selectedModel, location);
        if (fallback) {
          const staleFallback = markForecastStale(fallback);
          dispatch({ type: "SET_FORECAST", forecast: staleFallback });
          dispatch({ type: "CACHE_FORECAST", locationId: location.id, forecast: staleFallback });
        }
        dispatch({ type: "SET_ERROR", error: message });
        // Surface the upstream failure (429 / timeout) in the availability
        // line instead of only in the generic error slot, which the hourly
        // panel never shows.
        dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: message });
      } finally {
        if (requestId === latestForecastRequestRef.current) {
          dispatch({ type: "SET_LOADING", loading: false });
        }
        if (requestId === latestForecastRequestRef.current) forecastInFlightRef.current = false;
      }
    },
    [state.cloudState.activeForecastTime, state.cloudState.model, state.forecastCache, state.selectedNight, syncLocationClock],
  );

  const sampleAt = useCallback(
    async (
      latitude: number,
      longitude: number,
      elevation?: number | null,
      name?: string,
      model?: CloudState["model"],
      forceRefresh = false,
    ) => {
      const selectedModel = model ?? state.cloudState.model;
      const expectedNight = state.selectedNight;
      const expectedForecastTime = state.cloudState.activeForecastTime ?? null;
      currentModelRef.current = selectedModel;
      pendingModelRef.current = selectedModel;
      const locationId = stableSampleLocationId(latitude, longitude);
      const requestStartedAt = Date.now();
      const lastAttempt = lastForecastAttemptRef.current;
      const resolvedElevation = resolveElevation(name, elevation);
      const location: Location = {
        id: locationId,
        name: name ?? "取样点",
        latitude,
        longitude,
        elevation: resolvedElevation,
        source: name ? "搜索" : "自定义",
      };

      selectedLocationIdRef.current = location.id;
      dispatch({ type: "SET_LOCATION", location });
      dispatch({ type: "SET_DETAIL_OPEN", open: true });
      // Re-requesting the same point inside the cooldown window would only
      // re-hit a rate-limited upstream, so keep the UI responsive (the panel
      // reopens, existing data stays) without issuing another request.
      if (
        !forceRefresh &&
        lastAttempt &&
        lastAttempt.key === `${locationId}|${selectedModel}` &&
        requestStartedAt - lastAttempt.at < FORECAST_SAMPLE_COOLDOWN_MS
      ) {
        return;
      }
      lastForecastAttemptRef.current = { key: `${locationId}|${selectedModel}`, at: requestStartedAt };
      // Same contract as selectLocation: an explicit request owns this
      // location+model pair, so the hydration effect must not retry it and
      // mask a 429 the user is supposed to see.
      forecastHydrationKeyRef.current = `${locationId}|${selectedModel}`;
      const cached = cachedForecast(state.forecastCache, locationId, selectedModel, location);
      const requestId = ++latestForecastRequestRef.current;
      forecastInFlightRef.current = true;
      dispatch({ type: "SET_LOADING", loading: true });
      dispatch({ type: "SET_SAMPLE", sample: null });
      if (cached) {
        dispatch({ type: "SET_FORECAST", forecast: cached });
        const cachedIssue = forecastTrustIssue(cached, Date.now(), selectedModel);
        if (cachedIssue) dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: cachedIssue });
        else syncLocationClock(location.id, cached, expectedNight, expectedForecastTime);
      } else {
        dispatch({ type: "SET_FORECAST", forecast: null });
      }
      try {
        const [sample, forecast] = await Promise.all([
          sampleBortle(latitude, longitude),
          fetchForecastFor(location, selectedModel, forceRefresh),
        ]);
        if (requestId !== latestForecastRequestRef.current || currentModelRef.current !== selectedModel) return;
        dispatch({ type: "SET_SAMPLE", sample });
        dispatch({ type: "SET_FORECAST", forecast });
        const issue = forecastTrustIssue(forecast, Date.now(), selectedModel);
        if (!forecast || issue) {
          dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: issue ?? "天气数据不可用" });
        } else {
          dispatch({ type: "SET_FORECAST_SUCCESS", fetchedAt: forecast.fetchedAt });
          syncLocationClock(location.id, forecast, expectedNight, expectedForecastTime);
        }
        if (forecast) {
          dispatch({ type: "CACHE_FORECAST", locationId: location.id, forecast });
        }
      } catch (error) {
        if (requestId !== latestForecastRequestRef.current || currentModelRef.current !== selectedModel) return;
        const message = error instanceof Error ? error.message : "取样或天气请求失败";
        const fallback = cachedForecast(state.forecastCache, locationId, selectedModel, location);
        if (fallback) {
          const staleFallback = markForecastStale(fallback);
          dispatch({ type: "SET_FORECAST", forecast: staleFallback });
          dispatch({ type: "CACHE_FORECAST", locationId, forecast: staleFallback });
        }
        dispatch({ type: "SET_ERROR", error: message });
        dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: message });
      } finally {
        if (requestId === latestForecastRequestRef.current) {
          dispatch({ type: "SET_LOADING", loading: false });
        }
        if (requestId === latestForecastRequestRef.current) forecastInFlightRef.current = false;
      }
    },
    [state.cloudState.activeForecastTime, state.cloudState.model, state.forecastCache, state.selectedNight, syncLocationClock],
  );

  const refreshData = useCallback(async () => {
    const expectedNight = state.selectedNight;
    const expectedForecastTime = state.cloudState.activeForecastTime ?? null;
    const location = state.selectedLocation;
    const requestStartedAt = Date.now();
    const lastAttempt = lastForecastAttemptRef.current;
    // A forced refresh bypasses the HTTP cache and hits the upstream directly,
    // so stacked clicks inside the cooldown window must not both go out. The
    // cooldown only gates the location-bound forecast request; the revision
    // below still fires so satellite/cloud/status layers can refresh.
    const forecastCooldown = Boolean(
      location &&
      lastAttempt &&
      lastAttempt.key === `${location.id}|${state.cloudState.model}` &&
      requestStartedAt - lastAttempt.at < FORECAST_SAMPLE_COOLDOWN_MS
    );
    // Publish the revision even without a selected location: the satellite
    // catalogue, cloud grid and data-source status are location-independent,
    // and the refresh button promises all of them ("刷新天气、卫星目录和数据源状态").
    // Previously the early return above skipped this dispatch, so the manual
    // refresh was a silent no-op for those layers.
    const revision = Date.now();
    dispatch({ type: "REFRESH_DATA", revision });
    dispatch({ type: "SET_ERROR", error: "" });
    if (!location || forecastCooldown) return;
    lastForecastAttemptRef.current = { key: `${location.id}|${state.cloudState.model}`, at: requestStartedAt };
    const requestId = ++latestForecastRequestRef.current;
    forecastInFlightRef.current = true;
    dispatch({ type: "SET_LOADING", loading: true });
    try {
      const forecast = await fetchForecastFor(
        location,
        state.cloudState.model,
        true,
      );
      if (
        requestId !== latestForecastRequestRef.current ||
        currentModelRef.current !== state.cloudState.model ||
        selectedLocationIdRef.current !== location.id
      ) {
        return;
      }
      dispatch({ type: "SET_FORECAST", forecast });
      const issue = forecastTrustIssue(forecast, Date.now(), state.cloudState.model);
      if (!forecast || issue) {
        dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: issue ?? "天气数据不可用" });
      } else {
        dispatch({ type: "SET_FORECAST_SUCCESS", fetchedAt: forecast.fetchedAt });
        syncLocationClock(location.id, forecast, expectedNight, expectedForecastTime);
      }
      if (forecast) {
        dispatch({ type: "CACHE_FORECAST", locationId: location.id, forecast });
      }
    } catch (error) {
      if (requestId !== latestForecastRequestRef.current || currentModelRef.current !== state.cloudState.model) return;
      const message = error instanceof Error ? error.message : "数据刷新失败";
      const fallback = cachedForecast(state.forecastCache, location.id, state.cloudState.model, location);
      if (fallback) {
        const staleFallback = markForecastStale(fallback);
        dispatch({ type: "SET_FORECAST", forecast: staleFallback });
        dispatch({ type: "CACHE_FORECAST", locationId: location.id, forecast: staleFallback });
      }
      dispatch({ type: "SET_ERROR", error: message });
      dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: message });
    } finally {
      if (requestId === latestForecastRequestRef.current) {
        dispatch({ type: "SET_LOADING", loading: false });
      }
      if (requestId === latestForecastRequestRef.current) forecastInFlightRef.current = false;
    }
  }, [state.cloudState.activeForecastTime, state.cloudState.model, state.forecastCache, state.selectedLocation, state.selectedNight, syncLocationClock]);

  const locate = useCallback(
    (latitude: number, longitude: number) => {
      void sampleAt(latitude, longitude);
    },
    [sampleAt],
  );
  const selectNight = useCallback((nightKey: string) => {
    dispatch({ type: "SELECT_NIGHT", nightKey });
  }, []);
  const selectCatalogNight = useCallback((nightKey: string) => {
    dispatch({ type: "SELECT_CATALOG_NIGHT", nightKey });
  }, []);
  const setCatalogForecastTime = useCallback((forecastTime: string | null) => {
    dispatch({ type: "SET_CATALOG_FORECAST_TIME", forecastTime });
  }, []);
  const toggleBortle = useCallback(() => {
    if (!hasDarkSkyLayer()) return;
    dispatch({ type: "SET_BORTLE", enabled: !state.bortleEnabled });
  }, [state.bortleEnabled]);
  const setCloud = useCallback((partial: Partial<CloudState>, source: "auto" | "explicit" = "explicit") => {
    if (partial.model) pendingModelRef.current = partial.model;
    dispatch({ type: "SET_CLOUD", partial, source });
  }, []);
  const selectCatalogCandidate = useCallback(async (candidate: CityCandidate) => {
    // A candidate click inspects the evening the user was comparing, rather
    // than silently returning to the selected point's current local night.
    selectNight(state.catalogSelectedNight);
    setCloud({ activeForecastTime: `${state.catalogSelectedNight}T20:00`, playing: false });
    await selectLocation({ ...candidate, elevation: candidate.elevation ?? null, source: "参考点位" });
  }, [selectLocation, selectNight, setCloud, state.catalogSelectedNight]);
  const setCandidateForecastModel = useCallback((model: ForecastModel) => {
    dispatch({ type: "SET_CANDIDATE_FORECAST_MODEL", model });
  }, []);
  const setCandidates = useCallback((candidates: CityCandidate[]) => {
    dispatch({ type: "SET_CANDIDATES", candidates });
  }, []);
  const addCandidate = useCallback(
    (location: Location) => {
      if (state.candidates.length >= MAX_SHORTLIST_SIZE) return;
      dispatch({
        type: "ADD_CANDIDATE",
        candidate: {
          id: location.id,
          adcode: 0,
          province: location.province ?? "",
          city: location.name,
          name: location.name,
          longitude: location.longitude,
          latitude: location.latitude,
          elevation: location.elevation ?? null,
          bortle: location.bortle ?? 0,
          kind: "自定义",
          note: location.description ?? location.area ?? "",
        },
      });
    },
    [state.candidates.length],
  );
  const removeCandidate = useCallback((id: string) => {
    dispatch({ type: "REMOVE_CANDIDATE", id });
  }, []);
  const setDetailOpen = useCallback((open: boolean) => {
    dispatch({ type: "SET_DETAIL_OPEN", open });
  }, []);
  const setCloudGrid = useCallback((data: CloudGridData | null) => {
    dispatch({ type: "SET_CLOUD_GRID", data });
  }, []);
  const setCloudGridLoading = useCallback((loading: boolean) => {
    dispatch({ type: "SET_CLOUD_GRID_LOADING", loading });
  }, []);

  useEffect(() => {
    const location = state.selectedLocation;
    const model = state.cloudState.model;
    const loadedModel = state.forecast?.metadata?.model;
    const hydrationKey = location ? `${location.id}|${model}` : null;
    if (
      !location ||
      state.loading ||
      (state.forecast && loadedModel === model && !forecastTrustIssue(state.forecast, Date.now(), model)) ||
      forecastHydrationKeyRef.current === hydrationKey
    ) {
      return;
    }
    forecastHydrationKeyRef.current = hydrationKey;
    // The hydration path only runs when no explicit selection request owns the
    // same location/model. Do not advance the shared request token here: doing
    // so could leave an explicit request's loading state stuck while both
    // calls coalesce on the same browser promise.
    // Loading is an effect dependency, so the dispatch below rerenders this
    // effect. Request identity guards own the completion; an effect cleanup
    // flag would cancel this request because of its own loading transition.
    const hydrationRequestId = latestForecastRequestRef.current;
    const expectedNight = state.selectedNight;
    const expectedForecastTime = state.cloudState.activeForecastTime ?? null;
    dispatch({ type: "SET_LOADING", loading: true });
    void fetchForecastFor(location, model)
      .then((forecast) => {
        if (
          hydrationRequestId !== latestForecastRequestRef.current ||
          currentModelRef.current !== model ||
          !forecast ||
          selectedLocationIdRef.current !== location.id
        ) {
          return;
        }
        dispatch({ type: "SET_FORECAST", forecast });
        const issue = forecastTrustIssue(forecast, Date.now(), model);
        if (issue) {
          dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: issue });
        } else {
          dispatch({ type: "SET_FORECAST_SUCCESS", fetchedAt: forecast.fetchedAt });
          syncLocationClock(location.id, forecast, expectedNight, expectedForecastTime);
        }
        dispatch({ type: "CACHE_FORECAST", locationId: location.id, forecast });
        if (currentModelRef.current === model && selectedLocationIdRef.current === location.id && hydrationRequestId === latestForecastRequestRef.current) {
          dispatch({ type: "SET_LOADING", loading: false });
        }
      })
      .catch(() => {
        if (hydrationRequestId === latestForecastRequestRef.current && forecastHydrationKeyRef.current === hydrationKey) {
          forecastHydrationKeyRef.current = null;
        }
        if (currentModelRef.current === model && selectedLocationIdRef.current === location.id && hydrationRequestId === latestForecastRequestRef.current) {
          dispatch({ type: "SET_LOADING", loading: false });
        }
      });
  }, [state.cloudState.activeForecastTime, state.cloudState.model, state.forecast, state.loading, state.selectedLocation, state.selectedNight, syncLocationClock]);

  // Quiet periodic recheck: only while a location is selected, the tab is
  // visible, and no request is already in flight. The latest-request guard
  // shared with sampleAt/refreshData drops late responses after switches.
  const selectedLocationId = state.selectedLocation?.id ?? null;
  const selectedLatitude = state.selectedLocation?.latitude;
  const selectedLongitude = state.selectedLocation?.longitude;
  const selectedElevation = state.selectedLocation?.elevation;
  const selectedName = state.selectedLocation?.name;
  useEffect(() => {
    if (!selectedLocationId) return;
    const RECHECK_INTERVAL_MS = 5 * 60_000;
    let cancelled = false;
    const recheck = () => {
      if (cancelled || document.hidden) return;
      if (forecastInFlightRef.current) return;
      const requestId = ++latestForecastRequestRef.current;
      const model = state.cloudState.model;
      forecastInFlightRef.current = true;
      const location: Location = {
        id: selectedLocationId,
        name: selectedName ?? "取样点",
        latitude: selectedLatitude ?? 0,
        longitude: selectedLongitude ?? 0,
        elevation: selectedElevation ?? null,
        source: "自定义",
      };
      void fetchForecastFor(location, model)
        .then((forecast) => {
          if (requestId === latestForecastRequestRef.current) forecastInFlightRef.current = false;
          if (
            cancelled ||
            requestId !== latestForecastRequestRef.current ||
            currentModelRef.current !== model ||
            selectedLocationIdRef.current !== selectedLocationId
          ) {
            return;
          }
          if (!forecast) return;
          dispatch({ type: "SET_FORECAST", forecast });
          const issue = forecastTrustIssue(forecast, Date.now(), model);
          if (issue) {
            dispatch({ type: "SET_FORECAST_UNAVAILABLE", error: issue });
          } else {
            dispatch({ type: "SET_FORECAST_SUCCESS", fetchedAt: forecast.fetchedAt });
          }
          dispatch({ type: "CACHE_FORECAST", locationId: selectedLocationId, forecast });
        })
        .catch(() => {
          if (requestId === latestForecastRequestRef.current) forecastInFlightRef.current = false;
          // A failed quiet recheck keeps the last availability state visible.
        });
    };
    const timer = setInterval(recheck, RECHECK_INTERVAL_MS);
    const onVisible = () => {
      if (!document.hidden) recheck();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [
    selectedElevation,
    selectedLatitude,
    selectedLocationId,
    selectedLongitude,
    selectedName,
    state.cloudState.model,
  ]);

  const setSatelliteFrames = useCallback((frames: SatelliteFrame[]) => {
    dispatch({ type: "SET_SATELLITE_FRAMES", frames });
  }, []);
  const cacheForecast = useCallback(
    (locationId: string, forecast: LocationForecast) => {
      dispatch({ type: "CACHE_FORECAST", locationId, forecast });
    },
    [],
  );
  const clearForecastCache = useCallback(() => {
    dispatch({ type: "CLEAR_FORECAST_CACHE" });
  }, []);
  const setMapViewMode = useCallback((mode: MapViewMode) => {
    dispatch({ type: "SET_MAP_VIEW_MODE", mode });
    try {
      localStorage.setItem(OBSERVING_MAP_VIEW_STORAGE_KEY, mode);
    } catch {
      // Optional preference.
    }
  }, []);
  const setMapWorkspace = useCallback((workspace: MapWorkspace) => {
    dispatch({ type: "SET_MAP_WORKSPACE", workspace });
  }, []);
  const setForecastTheme = useCallback((theme: ForecastTheme) => {
    dispatch({ type: "SET_FORECAST_THEME", theme });
    try {
      localStorage.setItem(FORECAST_THEME_STORAGE_KEY, theme);
    } catch {
      // Optional preference.
    }
  }, []);
  const setRecommendationThreshold = useCallback((threshold: number) => {
    dispatch({ type: "SET_RECOMMENDATION_THRESHOLD", threshold });
    try {
      localStorage.setItem(OBSERVING_THRESHOLD_STORAGE_KEY, String(threshold));
    } catch {
      // Optional preference.
    }
  }, []);
  const setObservingBortleLimit = useCallback((limit: 3 | 4) => {
    dispatch({ type: "SET_OBSERVING_BORTLE_LIMIT", limit });
    try {
      localStorage.setItem(OBSERVING_BORTLE_LIMIT_STORAGE_KEY, String(limit));
      localStorage.setItem(
        OBSERVING_BORTLE_LEVELS_STORAGE_KEY,
        JSON.stringify(bortleLevelsForLimit(limit)),
      );
    } catch {
      // Optional preference.
    }
  }, []);
  const setObservingBortleLevels = useCallback((levels: BortleLevel[]) => {
    const next = normalizeBortleLevels(levels);
    dispatch({ type: "SET_OBSERVING_BORTLE_LEVELS", levels: next });
    try {
      localStorage.setItem(
        OBSERVING_BORTLE_LEVELS_STORAGE_KEY,
        JSON.stringify(next),
      );
      localStorage.setItem(
        OBSERVING_BORTLE_LIMIT_STORAGE_KEY,
        String(next.includes(4) ? 4 : 3),
      );
    } catch {
      // Optional preference.
    }
  }, []);
  const setRecommendedOnly = useCallback((enabled: boolean) => {
    dispatch({ type: "SET_RECOMMENDED_ONLY", enabled });
    try {
      localStorage.setItem(OBSERVING_RECOMMENDED_ONLY_STORAGE_KEY, String(enabled));
    } catch {
      // Optional preference.
    }
  }, []);
  const setRecommendationBands = useCallback((bands: RecommendationBand[]) => {
    const next = bands.filter((band, index) => bands.indexOf(band) === index);
    dispatch({ type: "SET_RECOMMENDATION_BANDS", bands: next });
    try {
      localStorage.setItem(OBSERVING_BANDS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Optional preference.
    }
  }, []);

  const deadlines = useMemo(() => {
    const values = forecastExpiryDeadlines([state.forecast, ...state.forecastCache.values(), ...(state.cloudGrid?.forecasts ?? [])]);
    for (const timestamp of [state.cloudGrid?.fetchedAt, state.cloudGrid?.sourceFetchedAt]) {
      if (typeof timestamp !== "string" || !/(Z|[+-]\d{2}:\d{2})$/i.test(timestamp)) continue;
      const instant = Date.parse(timestamp);
      if (Number.isFinite(instant)) values.push(instant + MAX_FORECAST_AGE_MS + 1);
    }
    return values;
  }, [state.forecast, state.forecastCache, state.cloudGrid]);
  const expiryRevision = useDataExpiry(deadlines);
  const projection = useMemo(() => {
    const present = (forecast: LocationForecast) =>
      forecast.metadata?.stale || forecastAgeMs(forecast) <= MAX_FORECAST_AGE_MS
        ? forecast : markForecastStale(forecast);
    const forecast = state.forecast ? present(state.forecast) : null;
    let forecastCache = state.forecastCache;
    for (const [key, cached] of state.forecastCache) {
      const projected = present(cached);
      if (projected !== cached) {
        if (forecastCache === state.forecastCache) forecastCache = new Map(forecastCache);
        forecastCache.set(key, projected);
      }
    }
    let cloudGrid = state.cloudGrid;
    if (cloudGrid) {
      const forecasts = cloudGrid.forecasts.map(present);
      const gridExpired = dataAgeMs(cloudGrid.fetchedAt) > MAX_FORECAST_AGE_MS
        || (cloudGrid.sourceFetchedAt !== undefined && dataAgeMs(cloudGrid.sourceFetchedAt) > MAX_FORECAST_AGE_MS)
        || cloudGrid.forecasts.some((item) => forecastAgeMs(item) > MAX_FORECAST_AGE_MS);
      if ((gridExpired && !cloudGrid.stale) || forecasts.some((item, index) => item !== cloudGrid!.forecasts[index])) {
        cloudGrid = { ...cloudGrid, forecasts, stale: Boolean(cloudGrid.stale) || gridExpired };
      }
    }
    const forecastAge = state.forecast ? forecastAgeMs(state.forecast) : 0;
    const freshnessStatus = forecastAge > MAX_FORECAST_AGE_MS
      ? Number.isFinite(forecastAge) ? "expired" as const : "unknown" as const
      : undefined;
    return { revision: expiryRevision, forecast, forecastCache, cloudGrid, freshnessStatus };
  }, [state.forecast, state.forecastCache, state.cloudGrid, expiryRevision]);
  const presentationState = useMemo(() => {
    const availability = projection.freshnessStatus
      ? { ...state.forecastAvailability, freshnessStatus: projection.freshnessStatus }
      : state.forecastAvailability;
    if (projection.forecast === state.forecast && projection.forecastCache === state.forecastCache
      && projection.cloudGrid === state.cloudGrid && availability === state.forecastAvailability) return state;
    return { ...state, forecast: projection.forecast, forecastCache: projection.forecastCache, cloudGrid: projection.cloudGrid, forecastAvailability: availability };
  }, [state, projection]);

  const value = useMemo<StoreContextValue>(
    () => ({
      state: presentationState,
      selectLocation,
      sampleAt,
      refreshData,
      selectNight,
      selectCatalogCandidate,
      selectCatalogNight,
      setCatalogForecastTime,
      toggleBortle,
      setCloud,
      setCandidateForecastModel,
      setCandidates,
      addCandidate,
      removeCandidate,
      setDetailOpen,
      locate,
      setCloudGrid,
      setCloudGridLoading,
      setSatelliteFrames,
      cacheForecast,
      clearForecastCache,
      setMapViewMode,
      setMapWorkspace,
      setForecastTheme,
      setRecommendationThreshold,
      setObservingBortleLevels,
      setObservingBortleLimit,
      setRecommendedOnly,
      setRecommendationBands,
    }),
    [
      presentationState,
      selectLocation,
      sampleAt,
      refreshData,
      selectNight,
      selectCatalogCandidate,
      selectCatalogNight,
      setCatalogForecastTime,
      toggleBortle,
      setCloud,
      setCandidateForecastModel,
      setCandidates,
      addCandidate,
      removeCandidate,
      setDetailOpen,
      locate,
      setCloudGrid,
      setCloudGridLoading,
      setSatelliteFrames,
      cacheForecast,
      clearForecastCache,
      setMapViewMode,
      setMapWorkspace,
      setForecastTheme,
      setRecommendationThreshold,
      setObservingBortleLevels,
      setObservingBortleLimit,
      setRecommendedOnly,
      setRecommendationBands,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const context = useContext(StoreContext);
  if (!context) throw new Error("useStore must be used within StoreProvider");
  return context;
}
