// data-manifest.json: written by the data build, read first by the app. It names the current
// content-hashed data files: the area index, the tiles, one value file per map metric series and
// year, and per series its reference values (medians) and percentile files for the area panel.
// The app validates it, since it arrives over the network.

import type { AreaIndex } from './area-index.ts';
import {
  allSeries,
  isDwellingType,
  isMetricId,
  isMetricKind,
  isUnit,
  mapMetric,
  seriesId,
  type DwellingType,
  type MetricId,
  type MetricKind,
  type Unit,
} from './map-metrics.ts';

export const MANIFEST_VERSION = 2;

/** The years with values of one series and the value file of each year. */
export interface SeriesFiles {
  /** Ascending. */
  years: number[];
  /** Year → path relative to the site root, e.g. `data/m/price_m2-flat2-2025.0123abcd.json`. */
  files: Record<string, string>;
  /** National and municipal medians per year, e.g. `data/r/price_m2-flat2.0123abcd.json`. */
  reference?: string;
  /** Year → each area's national percentile, e.g. `data/p/price_m2-flat2-2025.0123abcd.json`. */
  percentiles?: Record<string, string>;
}

export interface ManifestMetric {
  unit: Unit;
  kind: MetricKind;
  /** Present for metrics calculated by the data build. */
  derived?: true;
  /** Statistics Finland table id. */
  source: string;
  /** Present for metrics with a dwelling type. */
  dwellingTypes?: DwellingType[];
  /** Series id → years and files. */
  series: Record<string, SeriesFiles>;
}

export interface DefaultSelection {
  metric: MetricId;
  dwellingType: DwellingType;
  year: number;
}

export interface DataManifest {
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
}

/** One value file: values (or null) and states, one entry per area in area index order. */
export interface ValueFile {
  v: (number | null)[];
  s: number[];
}

const AREAS_PATH = /^data\/areas\.[0-9a-f]{8}\.json$/;
const TILES_PATH = /^t\/[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/;
export const VALUE_PATH = /^data\/m\/[a-z0-9_]+(-[a-z0-9]+)?-\d{4}\.[0-9a-f]{8}\.json$/;
export const REFERENCE_PATH = /^data\/r\/[a-z0-9_]+(-[a-z0-9]+)?\.[0-9a-f]{8}\.json$/;
export const PERCENTILE_PATH = /^data\/p\/[a-z0-9_]+(-[a-z0-9]+)?-\d{4}\.[0-9a-f]{8}\.json$/;
const SOURCE = /^[0-9a-z]{2,8}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

function invalid(): never {
  throw new Error('data manifest is not valid');
}

function parseSeriesFiles(id: string, json: unknown): SeriesFiles {
  if (!isObject(json) || !Array.isArray(json['years']) || !isObject(json['files'])) invalid();
  const years: unknown[] = json['years'];
  const files = json['files'];
  if (years.length === 0 || Object.keys(files).length !== years.length) invalid();
  let previous = -Infinity;
  for (const year of years) {
    if (typeof year !== 'number' || !Number.isInteger(year) || year <= previous) invalid();
    previous = year;
    const path = files[String(year)];
    if (typeof path !== 'string' || !VALUE_PATH.test(path)) invalid();
    if (!path.startsWith(`data/m/${id}-${year}.`)) invalid();
  }
  const out: SeriesFiles = { years: years as number[], files: files as Record<string, string> };
  const reference = json['reference'];
  if (reference !== undefined) {
    if (typeof reference !== 'string' || !REFERENCE_PATH.test(reference)) invalid();
    if (!reference.startsWith(`data/r/${id}.`)) invalid();
    out.reference = reference;
  }
  const percentiles = json['percentiles'];
  if (percentiles !== undefined) {
    if (!isObject(percentiles) || Object.keys(percentiles).length !== years.length) invalid();
    for (const year of years as number[]) {
      const path = percentiles[String(year)];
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
  const source = json['source'];
  if (typeof source !== 'string' || !SOURCE.test(source)) invalid();
  const dwellingTypes: unknown = json['dwellingTypes'];
  if (
    dwellingTypes !== undefined &&
    !(Array.isArray(dwellingTypes) && dwellingTypes.every(isDwellingType))
  ) {
    invalid();
  }
  if (!isObject(json['series'])) invalid();
  const series: Record<string, SeriesFiles> = {};
  const known = allSeries(metric);
  for (const [sid, files] of Object.entries(json['series'])) {
    if (!known.includes(sid)) invalid();
    series[sid] = parseSeriesFiles(sid, files);
  }
  return {
    unit: metric.unit,
    kind: metric.kind,
    ...(metric.derived ? { derived: true as const } : {}),
    source,
    ...(dwellingTypes ? { dwellingTypes } : {}),
    series,
  };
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
  const year = d['year'];
  if (!isMetricId(metric) || !isDwellingType(dwellingType) || typeof year !== 'number') invalid();
  const sid = seriesId(mapMetric(metric), dwellingType);
  if (!metrics[metric]?.series[sid]?.years.includes(year)) invalid();
  return {
    version: MANIFEST_VERSION,
    generated: json['generated'],
    areaVintage: json['areaVintage'],
    areas: json['areas'],
    tiles: json['tiles'],
    metrics,
    default: { metric, dwellingType, year },
    ...searchField(json['search']),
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

/** Validates a value file for `areaCount` areas: a finite value exactly where the state is 0. */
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
    const good = state === 0 ? typeof value === 'number' && Number.isFinite(value) : value === null;
    if (!good) throw fail();
  }
  return { v: v as (number | null)[], s: s as number[] };
}

/** The value file of a metric, dwelling type and year, if the manifest has one. */
export function valueFilePath(
  manifest: DataManifest,
  metric: MetricId,
  dwellingType: DwellingType,
  year: number,
): string | undefined {
  const sid = seriesId(mapMetric(metric), dwellingType);
  return manifest.metrics[metric]?.series[sid]?.files[String(year)];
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
