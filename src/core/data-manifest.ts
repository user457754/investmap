// data-manifest.json: written by the data build, read first by the app. It names the current
// content-hashed data files: the area index, the tiles, one value file per map metric series and
// period (a year, or a quarter for the quarterly series of price and rent areas), per quarterly
// table the file that assigns each postal code area to its price or rent area, and per yearly
// series its reference values (medians) and percentile files, and per two-digit postal code prefix
// the area series file of the area panel.
// At the Kunta level it names the municipality index, the municipality tiles and the value files of
// the municipality series, when the statistics release has them (see kunta-manifest.ts).
// The app validates it, since it arrives over the network.

import type { AreaIndex } from './area-index.ts';
import { LAYER_IDS, type LayerId } from './distance-layers.ts';
import {
  allSeries,
  isDwellingType,
  isMetricId,
  isMetricKind,
  isUnit,
  mapMetric,
  seriesId,
  type DwellingType,
  type Frequency,
  type MetricId,
  type MetricKind,
  type Unit,
} from './map-metrics.ts';

export const MANIFEST_VERSION = 3;

/** A year (`2025`) or a quarter (`2026Q3`). */
export const YEAR = /^\d{4}$/;
export const QUARTER = /^\d{4}Q[1-4]$/;

/** The frequency a period belongs to, from its form; undefined for anything else. */
export function periodFrequency(period: string): Frequency | undefined {
  if (YEAR.test(period)) return 'year';
  if (QUARTER.test(period)) return 'quarter';
  return undefined;
}

/** The periods with values of one series and the value file of each period. */
export interface SeriesFiles {
  /** All years or all quarters, ascending. */
  periods: string[];
  /** Period → path relative to the site root, e.g. `data/m/price_m2-flat2-2025.0123abcd.json`. */
  files: Record<string, string>;
  /** Periods Statistics Finland marks as preliminary. */
  preliminary?: string[];
  /** Quarterly series: the area-assignment file of the table, e.g. `data/z/15is.0123abcd.json`. */
  zones?: string;
  /** National and municipal medians per year, e.g. `data/r/price_m2-flat2.0123abcd.json`. */
  reference?: string;
  /** Year → each area's national percentile, e.g. `data/p/price_m2-flat2-2025.0123abcd.json`. */
  percentiles?: Record<string, string>;
}

export interface ManifestMetric {
  unit: Unit;
  kind: MetricKind;
  /** Present for metrics whose yearly figures are calculated by the data build. */
  derived?: true;
  /** Statistics Finland table id per frequency. */
  sources: Partial<Record<Frequency, string>>;
  /** Present for metrics with a dwelling type. */
  dwellingTypes?: DwellingType[];
  /** Series id → periods and files. */
  series: Record<string, SeriesFiles>;
}

export interface DefaultSelection {
  metric: MetricId;
  dwellingType: DwellingType;
  period: string;
}

export interface DataManifest extends Partial<Record<LayerId, LayerTiles>> {
  version: typeof MANIFEST_VERSION;
  /** Build date, YYYY-MM-DD. */
  generated: string;
  /** Year of the postal code area division. */
  areaVintage: number;
  /** Path of the area index, relative to the site root, e.g. `data/areas.e1278019.json`. */
  areas: string;
  /** Tile URL template relative to the site root, e.g. `t/c3a03fbb/{z}/{x}/{y}.pbf`. */
  tiles: string;
  /** The map metrics this app knows; metrics of a newer build that it does not know are dropped. */
  metrics: Partial<Record<MetricId, ManifestMetric>>;
  default: DefaultSelection;
  /** Path of the search file, loaded when search is first used, e.g. `data/search.0123abcd.json`. */
  search?: string;
  /** Path of the sources file, loaded when the "About the data" view is opened, e.g.
   * `data/sources.0123abcd.json`. */
  sources?: string;
  /** Two-digit postal code prefix → its area series file, e.g. `data/s/40.0123abcd.json`. */
  series?: Record<string, string>;
  /**
   * The Kunta level, when the statistics release has municipality series: only checked to be an
   * object here, so that start-up does not carry its parser. The Kunta level's code checks it with
   * `parseKuntaManifest` (kunta-manifest.ts) when the level is first chosen.
   */
  kunta?: object;
}

/**
 * The tiles of a distance layer (grocery shops, schools, daycares, stations, stops), under the layer's id in the
 * manifest when the build's layer release has it. The release (tag, extract time, count) is named
 * in the sources file, which only the "About the data" view loads.
 */
export interface LayerTiles {
  /** Tile URL template relative to the site root, e.g. `k/0123abcd/{z}/{x}/{y}.pbf`. */
  tiles: string;
  /**
   * The shortest distance in km the release has a band for: 0.25 for public transport and 0.5 for
   * the other layers, or longer for older releases.
   */
  minKm: number;
  /** The longest of the offered distances the release has a band for: 5 or 10 km. */
  maxKm: number;
  /** The name of the zones' tile layer, when it is not `zones`: in tiles that layers share. */
  zones?: string;
}

/** One value file: values (or null) and states, one entry per area in area index order. */
export interface ValueFile {
  v: (number | null)[];
  s: number[];
}

/** The published price or rent areas of a table and each postal code area's index among them. */
export interface ZoneFile {
  areas: { id: string; name: string }[];
  /** Per postal code area, in area index order: an index into `areas`, or -1. */
  z: number[];
}

const AREAS_PATH = /^data\/areas\.[0-9a-f]{8}\.json$/;
const TILES_PATH = /^t\/[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/;
export const VALUE_PATH =
  /^data\/m\/[a-z0-9_]+(-[a-z0-9]+)?-(\d{4}|\d{4}Q[1-4])\.[0-9a-f]{8}\.json$/;
export const REFERENCE_PATH = /^data\/r\/[a-z0-9_]+(-[a-z0-9]+)?\.[0-9a-f]{8}\.json$/;
export const PERCENTILE_PATH = /^data\/p\/[a-z0-9_]+(-[a-z0-9]+)?-\d{4}\.[0-9a-f]{8}\.json$/;
export const ZONES_PATH = /^data\/z\/[0-9a-z]{2,8}\.[0-9a-f]{8}\.json$/;
const SOURCE = /^[0-9a-z]{2,8}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

export function invalid(): never {
  throw new Error('data manifest is not valid');
}

/**
 * Parses the files of series `id`, whose periods must all be of `frequency`. A quarterly series
 * must name the assignment file of `table`; percentile files exist only for yearly series.
 */
function parseSeriesFiles(
  id: string,
  frequency: Frequency,
  table: string,
  json: unknown,
): SeriesFiles {
  if (!isObject(json) || !Array.isArray(json['periods']) || !isObject(json['files'])) invalid();
  const periods: unknown[] = json['periods'];
  const files = json['files'];
  if (periods.length === 0 || Object.keys(files).length !== periods.length) invalid();
  let previous = '';
  for (const period of periods) {
    if (typeof period !== 'string' || periodFrequency(period) !== frequency) invalid();
    if (period <= previous) invalid();
    previous = period;
    const path = files[period];
    if (typeof path !== 'string' || !VALUE_PATH.test(path)) invalid();
    if (!path.startsWith(`data/m/${id}-${period}.`)) invalid();
  }
  const out: SeriesFiles = { periods: periods as string[], files: files as Record<string, string> };
  const preliminary = json['preliminary'];
  if (preliminary !== undefined) {
    if (!Array.isArray(preliminary)) invalid();
    for (const p of preliminary) if (typeof p !== 'string' || !periods.includes(p)) invalid();
    out.preliminary = preliminary as string[];
  }
  const zones = json['zones'];
  if (frequency === 'quarter') {
    if (typeof zones !== 'string' || !ZONES_PATH.test(zones)) invalid();
    if (!zones.startsWith(`data/z/${table}.`)) invalid();
    out.zones = zones;
  } else if (zones !== undefined) {
    invalid();
  }
  const reference = json['reference'];
  if (reference !== undefined) {
    if (frequency !== 'year') invalid();
    if (typeof reference !== 'string' || !REFERENCE_PATH.test(reference)) invalid();
    if (!reference.startsWith(`data/r/${id}.`)) invalid();
    out.reference = reference;
  }
  const percentiles = json['percentiles'];
  if (percentiles !== undefined) {
    if (frequency !== 'year') invalid();
    if (!isObject(percentiles) || Object.keys(percentiles).length !== periods.length) invalid();
    for (const year of periods as string[]) {
      const path = percentiles[year];
      if (typeof path !== 'string' || !PERCENTILE_PATH.test(path)) invalid();
      if (!path.startsWith(`data/p/${id}-${year}.`)) invalid();
    }
    out.percentiles = percentiles as Record<string, string>;
  }
  return out;
}

function parseMetric(id: MetricId, json: unknown): ManifestMetric {
  const metric = mapMetric(id);
  if (!isObject(json) || !isUnit(json['unit']) || json['unit'] !== metric.unit) invalid();
  if (!isMetricKind(json['kind']) || json['kind'] !== metric.kind) invalid();
  if (json['derived'] !== (metric.derived ? true : undefined)) invalid();
  const sourcesJson = json['sources'];
  if (!isObject(sourcesJson)) invalid();
  const sources: Partial<Record<Frequency, string>> = {};
  for (const [frequency, source] of Object.entries(sourcesJson)) {
    if (frequency !== 'year' && frequency !== 'quarter') invalid();
    if (typeof source !== 'string' || !SOURCE.test(source)) invalid();
    sources[frequency] = source;
  }
  const dwellingTypes: unknown = json['dwellingTypes'];
  if (
    dwellingTypes !== undefined &&
    !(Array.isArray(dwellingTypes) && dwellingTypes.every(isDwellingType))
  ) {
    invalid();
  }
  if (!isObject(json['series'])) invalid();
  const series: Record<string, SeriesFiles> = {};
  const yearly = allSeries(metric, 'year');
  const quarterly = allSeries(metric, 'quarter');
  for (const [sid, files] of Object.entries(json['series'])) {
    const frequency = yearly.includes(sid) ? 'year' : quarterly.includes(sid) ? 'quarter' : null;
    const table = frequency && sources[frequency];
    if (!frequency || !table) invalid();
    series[sid] = parseSeriesFiles(sid, frequency, table, files);
  }
  return {
    unit: metric.unit,
    kind: metric.kind,
    ...(metric.derived ? { derived: true as const } : {}),
    sources,
    ...(dwellingTypes ? { dwellingTypes } : {}),
    series,
  };
}

export const KUNTA_TILES_PATH = /^data\/t-kunta-[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/;

/** The municipality tiles' URL template, or undefined when the site has no municipality data. */
export function kuntaTiles(manifest: DataManifest): string | undefined {
  const tiles = (manifest.kunta as { tiles?: unknown } | undefined)?.tiles;
  return typeof tiles === 'string' && KUNTA_TILES_PATH.test(tiles) ? tiles : undefined;
}

export function parseManifest(json: unknown): DataManifest {
  if (
    !isObject(json) ||
    json['version'] !== MANIFEST_VERSION ||
    typeof json['generated'] !== 'string' ||
    !DATE.test(json['generated']) ||
    typeof json['areaVintage'] !== 'number' ||
    !Number.isInteger(json['areaVintage']) ||
    typeof json['areas'] !== 'string' ||
    !AREAS_PATH.test(json['areas']) ||
    typeof json['tiles'] !== 'string' ||
    !TILES_PATH.test(json['tiles']) ||
    !isObject(json['metrics']) ||
    !isObject(json['default'])
  ) {
    invalid();
  }
  const metrics: Partial<Record<MetricId, ManifestMetric>> = {};
  for (const [id, metric] of Object.entries(json['metrics'])) {
    if (isMetricId(id)) metrics[id] = parseMetric(id, metric);
  }
  const d = json['default'];
  const metric = d['metric'];
  const dwellingType = d['dwellingType'];
  const period = d['period'];
  if (!isMetricId(metric) || !isDwellingType(dwellingType) || typeof period !== 'string') {
    invalid();
  }
  const frequency = periodFrequency(period);
  const sid = frequency && seriesId(mapMetric(metric), dwellingType, frequency);
  if (!sid || !metrics[metric]?.series[sid]?.periods.includes(period)) invalid();
  return {
    version: MANIFEST_VERSION,
    generated: json['generated'],
    areaVintage: json['areaVintage'],
    areas: json['areas'],
    tiles: json['tiles'],
    metrics,
    default: { metric, dwellingType, period },
    ...searchField(json['search']),
    ...sourcesField(json['sources']),
    ...areaSeriesField(json['series']),
    ...layerFields(json),
    ...(isObject(json['kunta']) ? { kunta: json['kunta'] } : {}),
  };
}

export function parseAreaIndex(json: unknown): AreaIndex {
  const x = json as Partial<AreaIndex> | null;
  const strings = (a: unknown): a is string[] =>
    Array.isArray(a) && a.every((s) => typeof s === 'string');
  if (
    typeof x !== 'object' ||
    x === null ||
    !Number.isInteger(x.vintage) ||
    !strings(x.codes) ||
    !strings(x.names) ||
    !strings(x.municipalities) ||
    x.names.length !== x.codes.length ||
    x.municipalities.length !== x.codes.length
  ) {
    throw new Error('area index is not valid');
  }
  return x as AreaIndex;
}

/**
 * Validates a value file for `areaCount` areas: a finite value exactly where the state is 0 (value)
 * or 1 (value of the area's price or rent area).
 */
export function parseValueFile(json: unknown, areaCount: number): ValueFile {
  const fail = () => new Error('value file is not valid');
  if (!isObject(json) || !Array.isArray(json['v']) || !Array.isArray(json['s'])) throw fail();
  const v: unknown[] = json['v'];
  const s: unknown[] = json['s'];
  if (v.length !== areaCount || s.length !== areaCount) throw fail();
  for (let i = 0; i < areaCount; i++) {
    const state = s[i];
    const value = v[i];
    if (state !== 0 && state !== 1 && state !== 2 && state !== 3) throw fail();
    const good =
      state === 0 || state === 1
        ? typeof value === 'number' && Number.isFinite(value)
        : value === null;
    if (!good) throw fail();
  }
  return { v: v as (number | null)[], s: s as number[] };
}

/** Validates an area-assignment file for `areaCount` areas. */
export function parseZoneFile(json: unknown, areaCount: number): ZoneFile {
  const fail = () => new Error('area assignment file is not valid');
  if (!isObject(json) || !Array.isArray(json['areas']) || !Array.isArray(json['z'])) throw fail();
  const areas: unknown[] = json['areas'];
  const z: unknown[] = json['z'];
  if (z.length !== areaCount) throw fail();
  for (const a of areas) {
    if (!isObject(a) || typeof a['id'] !== 'string' || typeof a['name'] !== 'string') throw fail();
  }
  for (const i of z) {
    if (typeof i !== 'number' || !Number.isInteger(i) || i < -1 || i >= areas.length) throw fail();
  }
  return { areas: areas as ZoneFile['areas'], z: z as number[] };
}

/** The series files of a selection, if the manifest has them. */
export function seriesFiles(
  manifest: DataManifest,
  selection: { metric: MetricId; dwellingType: DwellingType; period: string },
): SeriesFiles | undefined {
  const frequency = periodFrequency(selection.period);
  if (!frequency) return undefined;
  const sid = seriesId(mapMetric(selection.metric), selection.dwellingType, frequency);
  return sid === undefined ? undefined : manifest.metrics[selection.metric]?.series[sid];
}

/** The value file of a metric, dwelling type and period, if the manifest has one. */
export function valueFilePath(
  manifest: DataManifest,
  selection: { metric: MetricId; dwellingType: DwellingType; period: string },
): string | undefined {
  return seriesFiles(manifest, selection)?.files[selection.period];
}

// --- Search file -------------------------------------------------------------------------------

/** The search file: per area in area index order, the Swedish name ('' when the same as the
 * Finnish one) and the bounding box [west, south, east, north] in degrees. */
export interface SearchData {
  sv: string[];
  bbox: [number, number, number, number][];
}

export const SEARCH_PATH = /^data\/search\.[0-9a-f]{8}\.json$/;

function searchField(search: unknown): { search?: string } {
  if (search === undefined) return {};
  if (typeof search !== 'string' || !SEARCH_PATH.test(search)) invalid();
  return { search };
}

/** Validates a search file for `areaCount` areas. */
export function parseSearchData(json: unknown, areaCount: number): SearchData {
  const fail = () => new Error('search file is not valid');
  if (!isObject(json) || !Array.isArray(json['sv']) || !Array.isArray(json['bbox'])) throw fail();
  const sv: unknown[] = json['sv'];
  const bbox: unknown[] = json['bbox'];
  if (sv.length !== areaCount || bbox.length !== areaCount) throw fail();
  for (let i = 0; i < areaCount; i++) {
    const box = bbox[i];
    if (typeof sv[i] !== 'string') throw fail();
    if (!Array.isArray(box) || box.length !== 4) throw fail();
    if (!box.every((x) => typeof x === 'number' && Number.isFinite(x))) throw fail();
    const [w = 0, s = 0, e = 0, n = 0] = box as number[];
    if (w > e || s > n) throw fail();
  }
  return json as unknown as SearchData;
}

// --- Sources file ------------------------------------------------------------------------------

export const SOURCES_PATH = /^data\/sources\.[0-9a-f]{8}\.json$/;

function sourcesField(sources: unknown): { sources?: string } {
  if (sources === undefined) return {};
  if (typeof sources !== 'string' || !SOURCES_PATH.test(sources)) invalid();
  return { sources };
}

// --- Area series files -------------------------------------------------------------------------

export const AREA_SERIES_PREFIX = /^\d{2}$/;
export const AREA_SERIES_PATH = /^data\/s\/(\d{2})\.[0-9a-f]{8}\.json$/;

function areaSeriesField(series: unknown): { series?: Record<string, string> } {
  if (series === undefined) return {};
  if (!isObject(series)) invalid();
  for (const [prefix, path] of Object.entries(series)) {
    if (!AREA_SERIES_PREFIX.test(prefix) || typeof path !== 'string') invalid();
    if (AREA_SERIES_PATH.exec(path)?.[1] !== prefix) invalid();
  }
  return { series: series as Record<string, string> };
}

// --- Distance layers ---------------------------------------------------------------------------

export const LAYER_TILES_PATH = /^k\/[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/;

function layerFields(json: Record<string, unknown>): Partial<Record<LayerId, LayerTiles>> {
  const layers: Partial<Record<LayerId, LayerTiles>> = {};
  for (const id of LAYER_IDS) {
    const layer = json[id];
    if (layer === undefined) continue;
    if (!isObject(layer)) invalid();
    // Manifests from before band 0.5 have no `minKm`: their shortest band is 1 km. Those without
    // `maxKm` have bands to 5 km at least.
    const { tiles, minKm = 1, maxKm = 5, zones } = layer;
    if (typeof tiles !== 'string' || !LAYER_TILES_PATH.test(tiles)) invalid();
    if (minKm !== 0.25 && minKm !== 0.5 && minKm !== 1) invalid();
    if (maxKm !== 5 && maxKm !== 10) invalid();
    if (zones !== undefined && zones !== `${id}-zones`) invalid();
    layers[id] = { tiles, minKm, maxKm, ...(zones === undefined ? {} : { zones }) };
  }
  return layers;
}

/** The area series file of a postal code, if the manifest names one for its prefix. */
export function areaSeriesPath(manifest: DataManifest, code: string): string | undefined {
  const prefix = code.slice(0, 2);
  return AREA_SERIES_PREFIX.test(prefix) ? manifest.series?.[prefix] : undefined;
}
