// Writes the map's value files from the checked statistics bundle (with the derived series added):
// one file per map metric series and period (year or quarter) with at least one value,
// `data/m/<series>-<period>.<hash8>.json` holding `{ "v": [...], "s": [...] }` in area index
// order. A quarterly series gives each postal code area the value of its price or rent area; per
// table, `data/z/<table>.<hash8>.json` lists those areas and each postal code area's index among
// them (`{ "areas": [{ "id", "name" }], "z": [...] }`, -1 for an area outside all of them).
// Given the reference values and percentiles of a series, it also writes
// `data/r/<series>.<hash8>.json` and `data/p/<series>-<year>.<hash8>.json` for the area panel.
// Returns the manifest's metric entries and the default selection.

import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Bundle } from '../etl/normalise/bundle.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import type { PanelFigures } from './derive.ts';
import type {
  DefaultSelection,
  ManifestMetric,
  SeriesFiles,
  ValueFile,
  ZoneFile,
} from '../src/core/data-manifest.ts';
import {
  DEFAULT_METRIC,
  FREQUENCIES,
  MAP_METRICS,
  allSeries,
  hasDwellingTypes,
  mapMetric,
  seriesId,
  type Frequency,
  type MapMetric,
  type MetricId,
} from '../src/core/map-metrics.ts';

/** States with a value: 0 the area's own, 1 that of its price or rent area. */
const STATE_OK = 0;
const STATE_COARSE = 1;
const PERIOD: Record<Frequency, RegExp> = { year: /^\d{4}$/, quarter: /^\d{4}Q[1-4]$/ };

/**
 * True for a yearly series indexed by area. Quarterly series and series indexed by something
 * else than the areas (marked with `by`) are not yearly map data.
 */
export function isYearlyAreaSeries(series: SeriesData): boolean {
  return series.by === undefined && series.freq === undefined;
}

/** True for a quarterly series indexed by area (with each area's price or rent area). */
export function isQuarterlyAreaSeries(series: SeriesData): boolean {
  return series.by === undefined && series.freq === 'quarter';
}

/** The area-assignment file of a quarterly series. */
export function zoneFile(series: SeriesData): ZoneFile {
  if (!series.zones || !series.z) throw new Error(`${series.id} has no price or rent areas`);
  return { areas: series.zones.map(({ id, name }) => ({ id, name })), z: [...series.z] };
}

/** Fails naming the first position where the bundle's areas differ from the area index. */
export function checkAreaOrder(
  bundleAreas: readonly string[],
  indexCodes: readonly string[],
): void {
  const n = Math.max(bundleAreas.length, indexCodes.length);
  for (let i = 0; i < n; i++) {
    if (bundleAreas[i] !== indexCodes[i]) {
      throw new Error(
        `statistics bundle areas differ from the area index at position ${i}: ` +
          `bundle ${bundleAreas[i] ?? 'none'}, area index ${indexCodes[i] ?? 'none'}`,
      );
    }
  }
}

/** The value file of one period of a series, or null when no area has a value. */
export function valueFile(series: SeriesData, period: number, areaCount: number): ValueFile | null {
  const v: (number | null)[] = [];
  const s: number[] = [];
  let any = false;
  for (let a = 0; a < areaCount; a++) {
    const k = period * areaCount + a;
    const state = series.states[k] ?? 3;
    const value = series.values[k];
    const ok =
      (state === STATE_OK || state === STATE_COARSE) &&
      value !== undefined &&
      Number.isFinite(value);
    s.push(state);
    v.push(ok ? value : null);
    if (ok) any = true;
  }
  return any ? { v, s } : null;
}

/** Writes `json` under `distDir` as `<prefix>.<hash8>.json` and returns its path. */
function writeHashed(distDir: string, prefix: string, json: string): string {
  const hash = createHash('sha256').update(json).digest('hex').slice(0, 8);
  const path = `${prefix}.${hash}.json`;
  writeFileSync(join(distDir, path), json);
  return path;
}

export interface PublishedValues {
  metrics: Partial<Record<MetricId, ManifestMetric>>;
  default: DefaultSelection;
  /** Paths of the written files, relative to `distDir`. */
  files: string[];
}

/**
 * Writes the value files of `metrics` into `distDir/data/m/` (replacing earlier ones), the
 * area-assignment file of each quarterly table into `data/z/`, and the reference and percentile
 * files of the series in `panel` into `data/r/` and `data/p/`, and returns the manifest entries.
 * Fails when a metric's series is missing from the bundle, the bundle's areas are not the area
 * index in the same order, a series' panel figures cover other years than its value files, or two
 * quarterly series of one table assign the areas differently.
 */
export function writeValueFiles(
  bundle: Bundle,
  indexCodes: readonly string[],
  distDir: string,
  metrics: readonly MapMetric[] = MAP_METRICS,
  panel: ReadonlyMap<string, PanelFigures> = new Map(),
): PublishedValues {
  checkAreaOrder(bundle.areas, indexCodes);
  const A = bundle.areas.length;
  const bySeries: Record<Frequency, Map<string, SeriesData>> = {
    year: new Map(),
    quarter: new Map(),
  };
  for (const s of bundle.series) {
    if (isYearlyAreaSeries(s)) bySeries.year.set(s.id, s);
    else if (isQuarterlyAreaSeries(s)) bySeries.quarter.set(s.id, s);
  }

  for (const sub of ['m', 'r', 'p', 'z']) {
    const dir = join(distDir, 'data', sub);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }

  const files: string[] = [];
  // Per table: the assignment file's content and path, written once.
  const zones = new Map<string, { json: string; path: string; series: string }>();
  const zonesOf = (data: SeriesData): string => {
    const json = JSON.stringify(zoneFile(data));
    const known = zones.get(data.table);
    if (known) {
      if (known.json !== json) {
        throw new Error(
          `${data.id} assigns the areas differently from ${known.series} of table ${data.table}`,
        );
      }
      return known.path;
    }
    const path = writeHashed(distDir, `data/z/${data.table}`, json);
    files.push(path);
    zones.set(data.table, { json, path, series: data.id });
    return path;
  };

  const out: Partial<Record<MetricId, ManifestMetric>> = {};
  for (const metric of metrics) {
    const series: Record<string, SeriesFiles> = {};
    for (const frequency of FREQUENCIES) {
      for (const id of allSeries(metric, frequency)) {
        const data = bySeries[frequency].get(id);
        if (!data) throw new Error(`map metric ${metric.id}: series ${id} is not in the bundle`);
        const entry: SeriesFiles = { periods: [], files: {} };
        data.periods.forEach((period, p) => {
          if (!PERIOD[frequency].test(period)) {
            throw new Error(
              `map metric ${metric.id}: ${id} period "${period}" is not a ${frequency}`,
            );
          }
          const content = valueFile(data, p, A);
          if (!content) return;
          const path = writeHashed(distDir, `data/m/${id}-${period}`, JSON.stringify(content));
          files.push(path);
          entry.periods.push(period);
          entry.files[period] = path;
        });
        if (entry.periods.length === 0) continue;
        const preliminary = data.preliminary?.filter((p) => entry.periods.includes(p)) ?? [];
        if (preliminary.length > 0) entry.preliminary = preliminary;
        if (frequency === 'quarter') entry.zones = zonesOf(data);
        const figures = frequency === 'year' ? panel.get(id) : undefined;
        if (figures) {
          if (figures.reference.years.join() !== entry.periods.join()) {
            throw new Error(
              `map metric ${metric.id}: ${id} reference years differ from its values`,
            );
          }
          entry.reference = writeHashed(distDir, `data/r/${id}`, JSON.stringify(figures.reference));
          files.push(entry.reference);
          entry.percentiles = {};
          for (const year of entry.periods) {
            const ranks = figures.percentiles.get(Number(year)) ?? [];
            const path = writeHashed(distDir, `data/p/${id}-${year}`, JSON.stringify(ranks));
            files.push(path);
            entry.percentiles[year] = path;
          }
        }
        series[id] = entry;
      }
    }
    out[metric.id] = {
      unit: metric.unit,
      kind: metric.kind,
      ...(metric.derived ? { derived: true as const } : {}),
      sources: { ...metric.sources },
      ...(hasDwellingTypes(metric) ? { dwellingTypes: [...metric.dwellingTypes] } : {}),
      series,
    };
  }

  const { metric, dwellingType } = DEFAULT_METRIC;
  const defaultSeries = seriesId(mapMetric(metric), dwellingType, 'year') ?? '';
  const period = out[metric]?.series[defaultSeries]?.periods.at(-1);
  if (period === undefined) throw new Error(`the default map metric ${metric} has no values`);
  return { metrics: out, default: { metric, dwellingType, period }, files };
}
