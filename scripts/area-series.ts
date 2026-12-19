// Writes the area series files of the area panel: one file per two-digit postal code prefix,
// `data/s/<prefix>.<hash8>.json`, with everything the panel shows for the areas of that prefix.
// Opening the panel then needs one small request instead of one value file per metric.
//
// A file holds, in area index order within the prefix:
// - the chart series (yearly price per m² and sales of each dwelling type, and population): the
//   value and state of every year;
// - for every yearly map series, published or derived: the latest year's value, state and national
//   percentile, and the municipal medians of that year for the municipalities of its areas;
// - for every quarterly map series: the latest quarter's value, state and price or rent area, and
//   as context the value of each area's region (never the area's own value);
// - the first year of each series break.
//
// Everything is taken from the same series, reference values and percentiles as the value files,
// and `checkAreaSeries` compares a written file with those files before the build publishes it.

import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Bundle } from '../etl/normalise/bundle.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import type { AreaSeriesFile } from '../src/core/area-series.ts';
import {
  AREA_SERIES_PREFIX,
  type ManifestMetric,
  type ValueFile,
  type ZoneFile,
} from '../src/core/data-manifest.ts';
import { PRICE_TYPES, type MetricId } from '../src/core/map-metrics.ts';
import type { PanelFigures, Reference } from './derive.ts';

const STATE_OK = 0;
const STATE_COARSE = 1;
const STATE_MISSING = 3;

/** The yearly series drawn as charts in the panel. */
export const CHART_SERIES: readonly string[] = [
  ...PRICE_TYPES.map((d) => `price_m2-${d}`),
  ...PRICE_TYPES.map((d) => `transactions-${d}`),
  'population',
];

/**
 * The first year of each series break, by metric. Statistics Finland: "Due to changes in the data,
 * the numbers of sales are not strictly comparable starting from the last quarter of 2019" (the
 * note on the number of sales in table 13mu); 2019 is the first year that holds such counts.
 */
export const SERIES_BREAKS: Readonly<Partial<Record<MetricId, number>>> = { transactions: 2019 };

/** The prefix of a postal code: its first two digits. */
export function prefixOf(code: string): string {
  return code.slice(0, 2);
}

export interface AreaSeriesInput {
  /** The checked bundle with the derived series added; its areas are the area index. */
  bundle: Bundle;
  /** Each area's municipality code, in area order. */
  municipalityOf: readonly string[];
  /** The manifest entries of the published metrics (as written with the value files). */
  metrics: Partial<Record<MetricId, ManifestMetric>>;
  /** Reference values and percentiles of the yearly map series. */
  panel: ReadonlyMap<string, PanelFigures>;
}

function valueAt(s: SeriesData, k: number): number | null {
  const state = s.states[k] ?? STATE_MISSING;
  const value = s.values[k];
  return (state === STATE_OK || state === STATE_COARSE) &&
    value !== undefined &&
    Number.isFinite(value)
    ? value
    : null;
}

function areaSeriesBy(bundle: Bundle): Map<string, SeriesData> {
  return new Map(bundle.series.map((s) => [s.id, s]));
}

/** Builds the file content of every prefix, in prefix order. */
export function areaSeriesFiles(input: AreaSeriesInput): Map<string, AreaSeriesFile> {
  const { bundle, municipalityOf, metrics, panel } = input;
  const A = bundle.areas.length;
  const byId = areaSeriesBy(bundle);
  const groups = new Map<string, number[]>();
  bundle.areas.forEach((code, a) => {
    const prefix = prefixOf(code);
    const list = groups.get(prefix) ?? [];
    list.push(a);
    groups.set(prefix, list);
  });

  // The published series and their latest period with values.
  const yearly: { id: string; period: string }[] = [];
  const quarterly: { id: string; period: string; preliminary: boolean }[] = [];
  for (const metric of Object.values(metrics)) {
    for (const [id, files] of Object.entries(metric.series)) {
      const period = files.periods.at(-1);
      if (period === undefined) continue;
      if (files.zones) {
        quarterly.push({ id, period, preliminary: files.preliminary?.includes(period) ?? false });
      } else {
        yearly.push({ id, period });
      }
    }
  }

  const out = new Map<string, AreaSeriesFile>();
  for (const prefix of [...groups.keys()].sort()) {
    const members = groups.get(prefix) ?? [];
    const municipalities = [...new Set(members.map((a) => municipalityOf[a] ?? ''))].sort();
    const file: AreaSeriesFile = {
      areas: members.map((a) => bundle.areas[a] ?? ''),
      municipalities,
      m: members.map((a) => municipalities.indexOf(municipalityOf[a] ?? '')),
      years: {},
      latest: {},
      medians: {},
      quarterly: {},
      region: {},
      breaks: { ...SERIES_BREAKS },
    };

    for (const id of CHART_SERIES) {
      const s = byId.get(id);
      if (!s || s.by !== undefined || s.freq !== undefined) continue;
      file.years[id] = {
        periods: [...s.periods],
        v: members.map((a) => s.periods.map((_, p) => valueAt(s, p * A + a))),
        s: members.map((a) => s.periods.map((_, p) => s.states[p * A + a] ?? STATE_MISSING)),
      };
    }

    for (const { id, period } of yearly) {
      const s = byId.get(id);
      if (!s) throw new Error(`area series: ${id} is not in the bundle`);
      const p = s.periods.indexOf(period);
      const figures = panel.get(id);
      const ranks = figures?.percentiles.get(Number(period));
      file.latest[id] = {
        period,
        v: members.map((a) => valueAt(s, p * A + a)),
        s: members.map((a) => s.states[p * A + a] ?? STATE_MISSING),
        p: members.map((a) => ranks?.[a] ?? null),
      };
      if (figures) file.medians[id] = medianOf(figures.reference, period, municipalities);
    }

    for (const { id, period, preliminary } of quarterly) {
      const s = byId.get(id);
      if (!s?.zones || !s.z) throw new Error(`area series: ${id} has no price or rent areas`);
      const p = s.periods.indexOf(period);
      const zoneOf = members.map((a) => s.z?.[a] ?? -1);
      const used = [...new Set(zoneOf.filter((z) => z >= 0))].sort((x, y) => x - y);
      file.quarterly[id] = {
        period,
        preliminary,
        v: members.map((a) => valueAt(s, p * A + a)),
        s: members.map((a) => s.states[p * A + a] ?? STATE_MISSING),
        zone: zoneOf.map((z) => used.indexOf(z)),
        zones: used.map((z) => ({ id: s.zones?.[z]?.id ?? '', name: s.zones?.[z]?.name ?? '' })),
      };
      const region = byId.get(`${id}-region`);
      if (region?.by === 'zone' && region.zones && region.z) {
        const R = region.zones.length;
        const rp = region.periods.indexOf(period);
        const regionOf = members.map((a) => region.z?.[a] ?? -1);
        const usedRegions = [...new Set(regionOf.filter((r) => r >= 0))].sort((x, y) => x - y);
        file.region[id] = {
          regions: usedRegions.map((r) => ({
            id: region.zones?.[r]?.id ?? '',
            name: region.zones?.[r]?.name ?? '',
          })),
          r: regionOf.map((r) => usedRegions.indexOf(r)),
          v: usedRegions.map((r) => (rp < 0 ? null : valueAt(region, rp * R + r))),
        };
      }
    }
    out.set(prefix, file);
  }
  return out;
}

function medianOf(
  reference: Reference,
  period: string,
  municipalities: readonly string[],
): (number | null)[] {
  const y = reference.years.indexOf(Number(period));
  return municipalities.map((code) =>
    y < 0 ? null : (reference.municipalities[code]?.[y] ?? null),
  );
}

/**
 * Writes the area series files into `distDir/data/s/` (replacing earlier ones) and returns the
 * manifest's prefix → path map and the written paths.
 */
export function writeAreaSeries(
  input: AreaSeriesInput,
  distDir: string,
): { series: Record<string, string>; files: string[] } {
  const dir = join(distDir, 'data', 's');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const series: Record<string, string> = {};
  const files: string[] = [];
  for (const [prefix, content] of areaSeriesFiles(input)) {
    const json = JSON.stringify(content);
    const hash = createHash('sha256').update(json).digest('hex').slice(0, 8);
    const path = `data/s/${prefix}.${hash}.json`;
    writeFileSync(join(distDir, path), json);
    series[prefix] = path;
    files.push(path);
  }
  return { series, files };
}

// --- Data tests --------------------------------------------------------------------------------

/** Reads a published file by path; returns undefined when it does not exist. */
export type ReadFile = (path: string) => unknown;

export interface AreaSeriesCheckInput {
  /** Postal codes and their municipality codes, in area index order. */
  codes: readonly string[];
  municipalityOf: readonly string[];
  metrics: Partial<Record<MetricId, ManifestMetric>>;
  /** Prefix → path, as in the manifest. */
  series: Readonly<Record<string, string>>;
  read: ReadFile;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Checks every area series file against the area index and the value, reference, percentile and
 * area-assignment files. Returns every problem, each naming the prefix (and the series).
 */
export function checkAreaSeries(input: AreaSeriesCheckInput): string[] {
  const { codes, municipalityOf, metrics, read } = input;
  const problems: string[] = [];
  const position = new Map(codes.map((code, i) => [code, i]));
  const expected = new Map<string, string[]>();
  for (const code of codes) {
    const list = expected.get(prefixOf(code)) ?? [];
    list.push(code);
    expected.set(prefixOf(code), list);
  }
  for (const prefix of expected.keys()) {
    if (!input.series[prefix]) problems.push(`prefix ${prefix}: no area series file`);
  }

  const published = new Map<string, ManifestMetric['series'][string]>();
  for (const metric of Object.values(metrics)) {
    for (const [id, files] of Object.entries(metric.series)) published.set(id, files);
  }

  for (const [prefix, path] of Object.entries(input.series)) {
    const add = (text: string) => problems.push(`prefix ${prefix}: ${text}`);
    if (!AREA_SERIES_PREFIX.test(prefix)) {
      add('is not a two-digit prefix');
      continue;
    }
    const file = read(path) as AreaSeriesFile | undefined;
    if (!file) {
      add(`${path} does not exist`);
      continue;
    }
    const want = expected.get(prefix) ?? [];
    const missing = want.filter((c) => !file.areas.includes(c));
    const foreign = file.areas.filter((c) => prefixOf(c) !== prefix || !position.has(c));
    if (missing.length) add(`missing areas ${missing.join(', ')}`);
    if (foreign.length)
      add(`areas of another prefix or not in the area index: ${foreign.join(', ')}`);
    if (missing.length || foreign.length || file.areas.length !== want.length) continue;
    const at = file.areas.map((c) => position.get(c) ?? -1);

    for (const [i, a] of at.entries()) {
      const code = municipalityOf[a] ?? '';
      if (file.municipalities[file.m[i] ?? -1] !== code) {
        add(`${file.areas[i]}: municipality differs from the area index`);
      }
    }

    const values = (path: string | undefined): ValueFile | undefined =>
      path === undefined ? undefined : (read(path) as ValueFile | undefined);

    for (const [id, years] of Object.entries(file.years)) {
      const files = published.get(id);
      years.periods.forEach((period, p) => {
        const content = values(files?.files[period]);
        at.forEach((a, i) => {
          const v = years.v[i]?.[p] ?? null;
          const s = years.s[i]?.[p];
          if (content) {
            if (!same(v, content.v[a]) || s !== content.s[a]) {
              add(`${id} ${period} ${file.areas[i]}: differs from the value file`);
            }
          } else if (v !== null) {
            add(`${id} ${period} ${file.areas[i]}: a value in a year without a value file`);
          }
        });
      });
    }

    for (const [id, latest] of Object.entries(file.latest)) {
      const files = published.get(id);
      if (latest.period !== files?.periods.at(-1)) {
        add(`${id}: latest year ${latest.period} is not the latest value file`);
        continue;
      }
      const content = values(files.files[latest.period]);
      const ranks = files.percentiles
        ? (read(files.percentiles[latest.period] ?? '') as (number | null)[] | undefined)
        : undefined;
      const reference = files.reference
        ? (read(files.reference) as Reference | undefined)
        : undefined;
      at.forEach((a, i) => {
        if (!content || !same(latest.v[i], content.v[a]) || latest.s[i] !== content.s[a]) {
          add(`${id} ${latest.period} ${file.areas[i]}: differs from the value file`);
        }
        if (!same(latest.p[i] ?? null, ranks?.[a] ?? null)) {
          add(
            `${id} ${latest.period} ${file.areas[i]}: percentile differs from the percentile file`,
          );
        }
      });
      const y = reference?.years.indexOf(Number(latest.period)) ?? -1;
      file.municipalities.forEach((code, j) => {
        const median = y < 0 ? null : (reference?.municipalities[code]?.[y] ?? null);
        if (!same(file.medians[id]?.[j] ?? null, median)) {
          add(
            `${id} ${latest.period} municipality ${code}: median differs from the reference file`,
          );
        }
      });
    }

    for (const [id, q] of Object.entries(file.quarterly)) {
      const files = published.get(id);
      if (q.period !== files?.periods.at(-1)) {
        add(`${id}: latest quarter ${q.period} is not the latest value file`);
        continue;
      }
      const content = values(files.files[q.period]);
      const zones = files.zones ? (read(files.zones) as ZoneFile | undefined) : undefined;
      at.forEach((a, i) => {
        if (!content || !same(q.v[i], content.v[a]) || q.s[i] !== content.s[a]) {
          add(`${id} ${q.period} ${file.areas[i]}: differs from the value file`);
        }
        const zi = zones?.z[a] ?? -1;
        const name = zi < 0 ? null : (zones?.areas[zi]?.name ?? null);
        const own = q.zone[i] ?? -1;
        if (name !== (own < 0 ? null : (q.zones[own]?.name ?? null))) {
          add(`${id} ${file.areas[i]}: price or rent area differs from the assignment file`);
        }
      });
    }
  }
  return problems;
}
