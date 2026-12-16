// Writes the map's value files from the checked statistics bundle (with the derived series added):
// one file per map metric series and year with at least one value,
// `data/m/<series>-<year>.<hash8>.json` holding `{ "v": [...], "s": [...] }` in area index order.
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
} from '../src/core/data-manifest.ts';
import {
  DEFAULT_METRIC,
  DWELLING_TYPES,
  MAP_METRICS,
  allSeries,
  hasDwellingTypes,
  mapMetric,
  seriesId,
  type MapMetric,
  type MetricId,
} from '../src/core/map-metrics.ts';

const STATE_OK = 0;
const PLAIN_YEAR = /^\d{4}$/;

/**
 * True for a yearly series indexed by area. Quarterly series and series indexed by something
 * else than the areas (marked with `by`) are not map data.
 */
export function isYearlyAreaSeries(series: SeriesData): boolean {
  return series.by === undefined && series.freq === undefined;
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
    const ok = state === STATE_OK && value !== undefined && Number.isFinite(value);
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
 * Writes the value files of `metrics` into `distDir/data/m/` (replacing earlier ones), and the
 * reference and percentile files of the series in `panel` into `data/r/` and `data/p/`, and
 * returns the manifest entries. Fails when a metric's series is missing from the bundle, the
 * bundle's areas are not the area index in the same order, or a series' panel figures cover other
 * years than its value files.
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
  const yearly = new Map<string, SeriesData>();
  for (const s of bundle.series) if (isYearlyAreaSeries(s)) yearly.set(s.id, s);

  for (const sub of ['m', 'r', 'p']) {
    const dir = join(distDir, 'data', sub);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }

  const files: string[] = [];
  const out: Partial<Record<MetricId, ManifestMetric>> = {};
  for (const metric of metrics) {
    const series: Record<string, SeriesFiles> = {};
    for (const id of allSeries(metric)) {
      const data = yearly.get(id);
      if (!data) throw new Error(`map metric ${metric.id}: series ${id} is not in the bundle`);
      const entry: SeriesFiles = { years: [], files: {} };
      data.periods.forEach((period, p) => {
        if (!PLAIN_YEAR.test(period)) {
          throw new Error(`map metric ${metric.id}: ${id} period "${period}" is not a year`);
        }
        const content = valueFile(data, p, A);
        if (!content) return;
        const path = writeHashed(distDir, `data/m/${id}-${period}`, JSON.stringify(content));
        files.push(path);
        entry.years.push(Number(period));
        entry.files[period] = path;
      });
      const figures = panel.get(id);
      if (figures && entry.years.length > 0) {
        if (figures.reference.years.join() !== entry.years.join()) {
          throw new Error(`map metric ${metric.id}: ${id} reference years differ from its values`);
        }
        entry.reference = writeHashed(distDir, `data/r/${id}`, JSON.stringify(figures.reference));
        files.push(entry.reference);
        entry.percentiles = {};
        for (const year of entry.years) {
          const ranks = figures.percentiles.get(year) ?? [];
          const path = writeHashed(distDir, `data/p/${id}-${year}`, JSON.stringify(ranks));
          files.push(path);
          entry.percentiles[String(year)] = path;
        }
      }
      if (entry.years.length > 0) series[id] = entry;
    }
    out[metric.id] = {
      unit: metric.unit,
      kind: metric.kind,
      ...(metric.derived ? { derived: true as const } : {}),
      source: metric.source,
      ...(hasDwellingTypes(metric) ? { dwellingTypes: [...DWELLING_TYPES] } : {}),
      series,
    };
  }

  const { metric, dwellingType } = DEFAULT_METRIC;
  const defaultYears = out[metric]?.series[seriesId(mapMetric(metric), dwellingType)]?.years ?? [];
  const year = defaultYears.at(-1);
  if (year === undefined) throw new Error(`the default map metric ${metric} has no values`);
  return { metrics: out, default: { metric, dwellingType, year }, files };
}
