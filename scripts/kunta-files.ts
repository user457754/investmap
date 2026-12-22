// Writes the Kunta level from the checked statistics bundle (with the rates added): the
// municipality index `data/kunta.<hash8>.json` ({ "vintage", "codes", "names" }, in code order),
// and one value file per municipality series and period with at least one value,
// `data/km/<series>-<period>.<hash8>.json` holding `{ "v": [...], "s": [...] }` in index order,
// with the same state codes as the postal code value files. For the area panel, one series file
// per first digit of the municipality code, `data/ks/<digit>.<hash8>.json`, holds every year of
// each yearly series and the latest quarter of each quarterly one (see src/core/kunta-series.ts).
// Returns the manifest's Kunta entry without the tiles (see kunta-tiles.ts), or undefined when the
// bundle has no municipality series.

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Bundle } from '../etl/normalise/bundle.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import type { ManifestMetric, SeriesFiles } from '../src/core/data-manifest.ts';
import type { KuntaIndex, KuntaManifest } from '../src/core/kunta-manifest.ts';
import type { KuntaSeriesFile } from '../src/core/kunta-series.ts';
import { KUNTA_METRICS, type KuntaMetric, type KuntaMetricId } from '../src/core/kunta-metrics.ts';
import {
  FREQUENCIES,
  allSeries,
  hasDwellingTypes,
  type Frequency,
} from '../src/core/map-metrics.ts';
import { valueFile } from './value-files.ts';

const PERIOD: Record<Frequency, RegExp> = { year: /^\d{4}$/, quarter: /^\d{4}Q[1-4]$/ };

function writeHashed(distDir: string, prefix: string, json: string): string {
  const hash = createHash('sha256').update(json).digest('hex').slice(0, 8);
  const path = `${prefix}.${hash}.json`;
  writeFileSync(join(distDir, path), json);
  return path;
}

export interface PublishedKunta {
  manifest: Omit<KuntaManifest, 'tiles'>;
  /** Paths of the written files, relative to `distDir`. */
  files: string[];
}

/**
 * Writes the municipality index and the value files of `metrics` into `distDir` (replacing
 * earlier ones). Fails when a metric's municipality series is missing from the bundle or a
 * period does not fit its frequency.
 */
export function writeKuntaFiles(
  bundle: Bundle,
  distDir: string,
  metrics: readonly KuntaMetric[] = KUNTA_METRICS,
): PublishedKunta | undefined {
  const dataDir = join(distDir, 'data');
  rmSync(join(dataDir, 'km'), { recursive: true, force: true });
  rmSync(join(dataDir, 'ks'), { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
  for (const name of readdirSync(dataDir)) {
    if (/^kunta\.[0-9a-f]{8}\.json$/.test(name)) rmSync(join(dataDir, name));
  }
  const municipalSeries = bundle.municipalSeries ?? [];
  if (municipalSeries.length === 0) return undefined;
  mkdirSync(join(dataDir, 'km'), { recursive: true });

  const municipalities = bundle.municipalities ?? [];
  const M = municipalities.length;
  const index: KuntaIndex = {
    vintage: bundle.vintage,
    codes: municipalities.map((m) => m.code),
    names: municipalities.map((m) => m.name),
  };
  const areas = writeHashed(distDir, 'data/kunta', JSON.stringify(index));
  const files = [areas];

  const bySeries: Record<Frequency, Map<string, SeriesData>> = {
    year: new Map(),
    quarter: new Map(),
  };
  for (const s of municipalSeries) bySeries[s.freq ?? 'year'].set(s.id, s);

  const out: Partial<Record<KuntaMetricId, ManifestMetric>> = {};
  // The panel's series: per series, its data and the periods (indices) that have a value file.
  const panel: { frequency: Frequency; data: SeriesData; periods: number[] }[] = [];
  for (const metric of metrics) {
    const series: Record<string, SeriesFiles> = {};
    for (const frequency of FREQUENCIES) {
      for (const id of allSeries(metric, frequency)) {
        const data = bySeries[frequency].get(id);
        if (!data) {
          throw new Error(
            `Kunta metric ${metric.id}: municipality series ${id} is not in the bundle`,
          );
        }
        const entry: SeriesFiles = { periods: [], files: {} };
        const written: number[] = [];
        data.periods.forEach((period, p) => {
          if (!PERIOD[frequency].test(period)) {
            throw new Error(
              `Kunta metric ${metric.id}: ${id} period "${period}" is not a ${frequency}`,
            );
          }
          const content = valueFile(data, p, M);
          if (!content) return;
          const path = writeHashed(distDir, `data/km/${id}-${period}`, JSON.stringify(content));
          files.push(path);
          written.push(p);
          entry.periods.push(period);
          entry.files[period] = path;
        });
        if (entry.periods.length === 0) continue;
        panel.push({ frequency, data, periods: written });
        const preliminary = data.preliminary?.filter((p) => entry.periods.includes(p)) ?? [];
        if (preliminary.length > 0) entry.preliminary = preliminary;
        series[id] = entry;
      }
    }
    // A statistic without any value at this level is not listed.
    if (Object.keys(series).length === 0) continue;
    out[metric.id] = {
      unit: metric.unit,
      kind: metric.kind,
      ...(metric.derived ? { derived: true as const } : {}),
      sources: { ...metric.sources },
      ...(hasDwellingTypes(metric) ? { dwellingTypes: [...metric.dwellingTypes] } : {}),
      series,
    };
  }
  const series = writeSeriesFiles(distDir, index.codes, panel);
  files.push(...Object.values(series));
  return { manifest: { areas, series, metrics: out }, files };
}

/** Value and state of municipality `a` in period `p` of a series indexed by `M` municipalities. */
function cell(data: SeriesData, p: number, a: number, M: number): [number | null, number] {
  const k = p * M + a;
  const state = data.states[k] ?? 3;
  const value = data.values[k];
  const ok = (state === 0 || state === 1) && value !== undefined && Number.isFinite(value);
  return [ok ? value : null, state];
}

/** Writes the panel's series files, one per first digit of the code; returns their paths. */
function writeSeriesFiles(
  distDir: string,
  codes: readonly string[],
  panel: readonly { frequency: Frequency; data: SeriesData; periods: number[] }[],
): Record<string, string> {
  mkdirSync(join(distDir, 'data', 'ks'), { recursive: true });
  const M = codes.length;
  const byDigit = new Map<string, number[]>();
  codes.forEach((code, a) => {
    const digit = code.slice(0, 1);
    byDigit.set(digit, [...(byDigit.get(digit) ?? []), a]);
  });
  const out: Record<string, string> = {};
  for (const [digit, members] of byDigit) {
    const file: KuntaSeriesFile = {
      areas: members.map((a) => codes[a] ?? ''),
      years: {},
      quarterly: {},
    };
    for (const { frequency, data, periods } of panel) {
      if (frequency === 'year') {
        const rows = members.map((a) => periods.map((p) => cell(data, p, a, M)));
        file.years[data.id] = {
          periods: periods.map((p) => data.periods[p] ?? ''),
          v: rows.map((r) => r.map(([v]) => v)),
          s: rows.map((r) => r.map(([, s]) => s)),
        };
      } else {
        const p = periods[periods.length - 1] ?? 0;
        const period = data.periods[p] ?? '';
        const cells = members.map((a) => cell(data, p, a, M));
        file.quarterly[data.id] = {
          period,
          preliminary: data.preliminary?.includes(period) ?? false,
          v: cells.map(([v]) => v),
          s: cells.map(([, s]) => s),
        };
      }
    }
    out[digit] = writeHashed(distDir, `data/ks/${digit}`, JSON.stringify(file));
  }
  return out;
}
