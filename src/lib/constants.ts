// Shared constants for the Perseids clone.
//
// IMPORTANT: this module must NOT contain any third-party API domain or key.
// All network endpoints live server-side in `forecast.ts` / `geocode.ts` and are
// only ever reached from the `/api/*` route handlers.

import type { CityCandidate, CloudState } from "./types";
import { DEFAULT_FORECAST_MODEL } from "./forecastPolicy";

export const MAX_SHORTLIST_SIZE = 20;

/** Default benchmark candidates for initial visit / reset. */
export const DEFAULT_CANDIDATE_SEEDS: CityCandidate[] = [
  {
    id: "taizijian",
    adcode: 330185,
    province: "浙江",
    city: "杭州",
    name: "太子尖",
    latitude: 30.175219,
    longitude: 118.897919,
    elevation: 1557,
    bortle: 2,
    kind: "mountain",
    note: "华东经典观星圣地·海拔1557m",
  },
  {
    id: "qianniugang",
    adcode: 330185,
    province: "浙江",
    city: "杭州",
    name: "牵牛岗",
    latitude: 30.025903,
    longitude: 119.007399,
    elevation: 1490,
    bortle: 2,
    kind: "mountain",
    note: "大明山顶极佳视线·海拔1490m",
  },
  {
    id: "tianhuangping",
    adcode: 330523,
    province: "浙江",
    city: "湖州",
    name: "天荒坪",
    latitude: 30.4694,
    longitude: 119.5978,
    elevation: 958,
    bortle: 3,
    kind: "mountain",
    note: "江南天池·天文台站点",
  },
  {
    id: "niubeishan",
    adcode: 511824,
    province: "四川",
    city: "雅安",
    name: "牛背山",
    latitude: 29.761,
    longitude: 102.617,
    elevation: 3660,
    bortle: 1,
    kind: "mountain",
    note: "360度全景星空与云海胜地",
  },
  {
    id: "huangshan-guangmingding",
    adcode: 341003,
    province: "安徽",
    city: "黄山",
    name: "黄山光明顶",
    latitude: 30.13,
    longitude: 118.16,
    elevation: 1860,
    bortle: 2,
    kind: "mountain",
    note: "黄山五海云海与日出机位",
  },
  {
    id: "emeishan-jinding",
    adcode: 511181,
    province: "四川",
    city: "乐山",
    name: "峨眉山金顶",
    latitude: 29.525,
    longitude: 103.337,
    elevation: 3079,
    bortle: 3,
    kind: "mountain",
    note: "云海、日出与佛光候选点",
  },
  {
    id: "dongshan-island",
    adcode: 350626,
    province: "福建",
    city: "漳州",
    name: "东山岛",
    latitude: 23.676,
    longitude: 117.414,
    elevation: 16,
    bortle: 4,
    kind: "coast",
    note: "金銮湾镜面沙滩与南门湾晚霞",
  },
  {
    id: "xiapu-dongbi",
    adcode: 350921,
    province: "福建",
    city: "宁德",
    name: "霞浦东壁",
    latitude: 26.926,
    longitude: 120.215,
    elevation: 20,
    bortle: 4,
    kind: "coast",
    note: "滩涂潮汐与东壁日落光影",
  },
  {
    id: "yuanyang-bada",
    adcode: 532528,
    province: "云南",
    city: "红河",
    name: "元阳坝达",
    latitude: 23.093,
    longitude: 102.78,
    elevation: 2000,
    bortle: 3,
    kind: "mountain",
    note: "哈尼梯田云海、日出与晚霞",
  },
  {
    id: "jingmai-wengji",
    adcode: 530828,
    province: "云南",
    city: "普洱",
    name: "景迈山翁基",
    latitude: 22.184,
    longitude: 100.008,
    elevation: 1400,
    bortle: 3,
    kind: "village",
    note: "古茶林村寨晚霞、云海与星空",
  },
  {
    id: "zhujiajian-daqingshan-maotiao",
    adcode: 330903,
    province: "浙江",
    city: "舟山",
    name: "朱家尖大青山猫跳",
    latitude: 29.84823,
    longitude: 122.393101,
    elevation: 48,
    bortle: 4,
    kind: "coast",
    note: "猫跳平台海上银河与晚霞候选点",
  },
  {
    id: "ka-gaotiankeng",
    adcode: 330824,
    province: "浙江",
    city: "衢州",
    name: "开化高田坑村",
    latitude: 29.32,
    longitude: 118.23,
    elevation: 680,
    bortle: 2,
    kind: "dark-sky",
    note: "长虹乡暗夜公园与银河观测点",
  },
  {
    id: "dongbaishan-taibaifeng",
    adcode: 330681,
    province: "浙江",
    city: "绍兴",
    name: "东白山太白峰",
    latitude: 29.48072,
    longitude: 120.44,
    elevation: 1195,
    bortle: 4,
    kind: "mountain",
    note: "会稽山脉主峰·银河与云海候选",
  },
  {
    id: "dongzhi-starry-city",
    adcode: 341721,
    province: "安徽",
    city: "池州",
    name: "东至星空之城",
    latitude: 30.08,
    longitude: 117.08,
    elevation: 115,
    bortle: 4,
    kind: "observatory",
    note: "大青山天文气象研学基地",
  },
  {
    id: "minhou-dahu-888",
    adcode: 350121,
    province: "福建",
    city: "福州",
    name: "闽侯大湖888观景台",
    latitude: 26.182,
    longitude: 119.022,
    elevation: 888,
    bortle: 4,
    kind: "mountain",
    note: "雪峰山城银河、云海与萤火虫候选",
  },
  {
    id: "yanshan-gexiancun",
    adcode: 361124,
    province: "江西",
    city: "上饶",
    name: "铅山葛仙村摘星楼",
    latitude: 28.093503,
    longitude: 117.692986,
    elevation: 450,
    bortle: 4,
    kind: "village",
    note: "葛仙村星辰广场与天镜台候选",
  },
  {
    id: "baoxing-dawagengzha",
    adcode: 511827,
    province: "四川",
    city: "雅安",
    name: "宝兴达瓦更扎",
    latitude: 30.76269,
    longitude: 102.67773,
    elevation: 3866,
    bortle: 3,
    kind: "mountain",
    note: "高山星空、云海与雪山观景台",
  },
];

/** Peak of the 2026 Perseids, used by the headline countdown. */
export const METEOR_PEAK_ISO = "2026-08-13T12:00:00Z";

/** The 11 observation nights (evening-date keys), 2026-08-07 … 2026-08-17. */
export const METEOR_SHOWER_NIGHTS: string[] = [
  "2026-08-07",
  "2026-08-08",
  "2026-08-09",
  "2026-08-10",
  "2026-08-11",
  "2026-08-12",
  "2026-08-13",
  "2026-08-14",
  "2026-08-15",
  "2026-08-16",
  "2026-08-17",
];

/** Local night window: 20:00 → next-day 05:00 (faithful to perseids, not 18–06). */
export const NIGHT_START = 20;
export const NIGHT_END = 5;

/** VIIRS value encoding (vnp46a4-2024.json): 0=nodata, 1..255 => 14 + (v-1)/254*8. */
export const MPSAS_MIN = 14;
export const MPSAS_MAX = 22;

/** Output bounds of the China VIIRS enhancement layer. */
export const CHINA_BOUNDS = {
  west: 72,
  south: 3,
  east: 136,
  north: 55,
};

/** Local asset bases (served from /public). */
export const VIIRS_VISUAL_BASE = "/images/perseids/data/vnp46a4/2024";
export const VIIRS_VALUE_BASE = "/images/perseids/data/vnp46a4/2024-values";
export const VIIRS_SAMPLE_BASE = "/images/perseids/tiles-sample";
export const WORLD_ATLAS_IMAGE = "/images/perseids/data/world-atlas-2015.webp";
export const CITY_CANDIDATES_URL = "/images/perseids/data/cities.json";
export const VIIRS_META_URL = "/images/perseids/data/vnp46a4-2024.json";

/**
 * Configurable raster basemap. The former anonymous CARTO endpoint now paints
 * an "API KEY REQUIRED" watermark over every map. Until a controlled vector
 * basemap is introduced, the safe zero-config fallback is the standard OSM
 * raster with a client-side dark treatment and mandatory attribution.
 *
 * Production operators can override both values at build time. Do not point a
 * public deployment at a tile service unless its usage policy permits it.
 */
const configuredBasemapUrl =
  process.env.NEXT_PUBLIC_BASEMAP_TILE_URL?.trim() ?? "";
const configuredBasemapAttribution =
  process.env.NEXT_PUBLIC_BASEMAP_ATTRIBUTION?.trim() ?? "";

export const BASEMAP_USES_DEFAULT_OSM = configuredBasemapUrl.length === 0;
export const BASEMAP_TILE_URL =
  configuredBasemapUrl || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const BASEMAP_ATTRIBUTION =
  configuredBasemapAttribution ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>';
/**
 * Keep a non-empty subdomain value even when the URL has no `{s}` token.
 * React-Leaflet forwards explicit `undefined` and overwrites Leaflet's default;
 * Firefox/WebKit then throw while reading `options.subdomains.length`.
 * Leaflet simply ignores this option when the URL does not contain `{s}`.
 */
export const BASEMAP_SUBDOMAINS = "abcd";
export const BASEMAP_TILE_CLASS_NAME = BASEMAP_USES_DEFAULT_OSM
  ? "base-map-tile base-map-tile--darkened"
  : "base-map-tile";

/**
 * Tianditu cia_w (imagery annotation) tile URL template.
 * `{s}` is the subdomain (0-7), `{z}/{x}/{y}` are tile coords.
 * The `tk` token is injected at runtime from `NEXT_PUBLIC_TIANDITU_TOKEN`.
 * `cia_w` uses light-coloured text designed for dark/satellite basemaps.
 */
export const TIANDITU_CIA_W_URL =
  "https://t{s}.tianditu.gov.cn/cia_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=cia&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=" +
  (process.env.NEXT_PUBLIC_TIANDITU_TOKEN ?? "");

export const TIANDITU_ATTRIBUTION =
  '&copy; <a href="https://www.tianditu.gov.cn">天地图</a>';

/** Cache keys (deliberately NOT the old `star-weather-*` keys). */
export const FORECAST_CACHE_KEY = "perseids-forecast-v1";
export const LOCATIONS_CACHE_KEY = "perseids-locations-v1";
export const FORECAST_CACHE_MAX_AGE_MS = 60 * 60 * 1000;

/** localStorage key for persisted selected location (v2, versioned). */
export const SELECTED_LOCATION_STORAGE_KEY = "perseids-selected-location-v2";
export const CUSTOM_CANDIDATES_STORAGE_KEY = "perseids-custom-candidates-v1";
export const OBSERVING_MAP_VIEW_STORAGE_KEY = "jovi-observing-map-view-v1";
export const OBSERVING_THRESHOLD_STORAGE_KEY = "jovi-observing-threshold-v1";
export const OBSERVING_BORTLE_LIMIT_STORAGE_KEY = "jovi-observing-bortle-limit-v1";
export const OBSERVING_BORTLE_LEVELS_STORAGE_KEY = "jovi-observing-bortle-levels-v1";
export const OBSERVING_RECOMMENDED_ONLY_STORAGE_KEY = "jovi-observing-recommended-only-v1";
export const OBSERVING_BANDS_STORAGE_KEY = "jovi-observing-recommendation-bands-v1";
export const FORECAST_THEME_STORAGE_KEY = "jovi-forecast-theme-v1";

/** Default interactive cloud state (single forecast channel + timeline).
 *  Cloud is ON by default: on load the map samples the current viewport and
 *  renders the coverage overlay immediately — no "select a location first" gate. */
export const DEFAULT_CLOUD_STATE: CloudState = {
  enabled: true,
  model: DEFAULT_FORECAST_MODEL,
  activeForecastTime: null,
  activeObservationTime: null,
  overlayMode: "forecast-cloud",
  cloudDisplayMode: "total",
  highEnabled: false,
  midEnabled: false,
  lowEnabled: false,
  timeIndex: 0,
  playing: false,
  windEnabled: true,
  precipitationEnabled: true,
  range: 7,
};

/** Cloud-coverage colour stops for Canvas IDW rendering (value 0-100 → colour). */
export const CLOUD_COLOR_STOPS: Array<{ value: number; color: string }> = [
  { value: 0, color: "rgba(0,0,0,0)" },
  { value: 20, color: "#79cfe2" },
  { value: 50, color: "#d4b273" },
  { value: 80, color: "#fc5a49" },
  { value: 100, color: "#cb7768" },
];
