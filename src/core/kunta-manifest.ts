// The Kunta level's part of data-manifest.json: the municipality index, the municipality tiles and
// the value files of the municipality series. Only the Kunta level's code, loaded when the level is
// first chosen, and the build use it, so start-up does not carry it.

import {
  invalid,
  isObject,
  periodFrequency,
  type ManifestMetric,
  type SeriesFiles,
} from './data-manifest.ts';
import { KUNTA_SERIES_PATH } from './kunta-series.ts';
import { isKuntaMetricId, kuntaMetric, type KuntaMetricId } from './kunta-metrics.ts';
import { allSeries, type DwellingType, type Frequency } from './map-metrics.ts';

/**
 * The Kunta level: the municipality index, the municipality tiles, and per statistic with a
 * municipality source its series and their periods with values. A statistic without one is not
 * listed, so it has no periods at this level.
 */
export interface KuntaManifest {
  /** Path of the municipality index, e.g. `data/kunta.0123abcd.json`. */
  areas: string;
  /** Tile URL template, e.g. `data/t-kunta-0123abcd/{z}/{x}/{y}.pbf`. */
  tiles: string;
  /** The area panel's series file per first digit of the municipality code. */
  series: Record<string, string>;
  /** Series files at `data/km/<series>-<period>.<hash8>.json`; no zones, references or percentiles. */
  metrics: Partial<Record<KuntaMetricId, ManifestMetric>>;
}

/** The municipality index: codes and Finnish names in code order. */
export interface KuntaIndex {
  vintage: number;
  codes: string[];
  names: string[];
}

export const KUNTA_AREAS_PATH = /^data\/kunta\.[0-9a-f]{8}\.json$/;
export const KUNTA_TILES_PATH = /^data\/t-kunta-[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/;
export const KUNTA_VALUE_PATH =
  /^data\/km\/[a-z0-9_]+(-[a-z0-9]+)?-(\d{4}|\d{4}Q[1-4])\.[0-9a-f]{8}\.json$/;

function parseKuntaSeries(id: string, frequency: Frequency, json: unknown): SeriesFiles {
  if (!isObject(json) || !Array.isArray(json['periods']) || !isObject(json['files'])) invalid();
  for (const key of Object.keys(json)) {
    if (key !== 'periods' && key !== 'files' && key !== 'preliminary') invalid();
  }
  const periods: unknown[] = json['periods'];
  const files = json['files'];
  if (periods.length === 0 || Object.keys(files).length !== periods.length) invalid();
  let previous = '';
  for (const period of periods) {
    if (typeof period !== 'string' || periodFrequency(period) !== frequency) invalid();
    if (period <= previous) invalid();
    previous = period;
    const path = files[period];
    if (typeof path !== 'string' || !KUNTA_VALUE_PATH.test(path)) invalid();
    if (!path.startsWith(`data/km/${id}-${period}.`)) invalid();
  }
  const out: SeriesFiles = { periods: periods as string[], files: files as Record<string, string> };
  const preliminary = json['preliminary'];
  if (preliminary !== undefined) {
    if (!Array.isArray(preliminary)) invalid();
    for (const p of preliminary) if (typeof p !== 'string' || !periods.includes(p)) invalid();
    out.preliminary = preliminary as string[];
  }
  return out;
}

function parseKuntaMetric(id: KuntaMetricId, json: unknown): ManifestMetric {
  const metric = kuntaMetric(id);
  if (!isObject(json) || json['unit'] !== metric.unit || json['kind'] !== metric.kind) invalid();
  if (json['derived'] !== (metric.derived ? true : undefined)) invalid();
  if (!isObject(json['sources']) || !isObject(json['series'])) invalid();
  const dwellingTypes: unknown = json['dwellingTypes'];
  if (
    dwellingTypes !== undefined &&
    !(
      Array.isArray(dwellingTypes) &&
      dwellingTypes.every((d) => metric.dwellingTypes.includes(d as DwellingType))
    )
  ) {
    invalid();
  }
  const series: Record<string, SeriesFiles> = {};
  const yearly = allSeries(metric, 'year');
  const quarterly = allSeries(metric, 'quarter');
  for (const [sid, files] of Object.entries(json['series'])) {
    const frequency = yearly.includes(sid) ? 'year' : quarterly.includes(sid) ? 'quarter' : null;
    if (!frequency) invalid();
    series[sid] = parseKuntaSeries(sid, frequency, files);
  }
  if (Object.keys(series).length === 0) invalid();
  return {
    unit: metric.unit,
    kind: metric.kind,
    ...(metric.derived ? { derived: true as const } : {}),
    sources: { ...metric.sources },
    ...(dwellingTypes ? { dwellingTypes: dwellingTypes as DwellingType[] } : {}),
    series,
  };
}

/** Validates the manifest's Kunta section. */
export function parseKuntaManifest(kunta: unknown): KuntaManifest {
  if (!isObject(kunta) || typeof kunta['areas'] !== 'string') invalid();
  if (!KUNTA_AREAS_PATH.test(kunta['areas']) || !isObject(kunta['metrics'])) invalid();
  const tiles = kunta['tiles'];
  if (typeof tiles !== 'string' || !KUNTA_TILES_PATH.test(tiles)) invalid();
  const series = kunta['series'];
  if (!isObject(series) || Object.keys(series).length === 0) invalid();
  for (const [digit, path] of Object.entries(series)) {
    if (!/^\d$/.test(digit) || typeof path !== 'string' || !KUNTA_SERIES_PATH.test(path)) invalid();
    if (!path.startsWith(`data/ks/${digit}.`)) invalid();
  }
  const metrics: Partial<Record<KuntaMetricId, ManifestMetric>> = {};
  // Statistics of a newer build that this app does not know are dropped, as at the postal level.
  for (const [id, metric] of Object.entries(kunta['metrics'])) {
    if (isKuntaMetricId(id)) metrics[id] = parseKuntaMetric(id, metric);
  }
  return { areas: kunta['areas'], tiles, series: series as Record<string, string>, metrics };
}

/** Validates the municipality index. */
export function parseKuntaIndex(json: unknown): KuntaIndex {
  const fail = () => new Error('municipality index is not valid');
  if (!isObject(json) || !Number.isInteger(json['vintage'])) throw fail();
  const { codes, names } = json;
  if (!Array.isArray(codes) || !Array.isArray(names) || codes.length !== names.length) throw fail();
  let previous = '';
  for (const [i, code] of (codes as unknown[]).entries()) {
    if (typeof code !== 'string' || !/^\d{3}$/.test(code) || code <= previous) throw fail();
    if (typeof names[i] !== 'string' || names[i] === '') throw fail();
    previous = code;
  }
  return { vintage: json['vintage'] as number, codes: codes as string[], names: names as string[] };
}
