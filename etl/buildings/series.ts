// The building figures as series of the statistics bundle: one definition per series (id, unit,
// bounds, coverage), and the bundle itself with the areas in `data/areas.csv` order and source
// table `ryhti`. Stock and supply series have one period, the year of the package date; the yearly
// completions run from 2010 to the last full year.
import { CellState } from '../px/parse-px.ts';
import { type Bundle, encodeBundle, type EncodedBundle, parseBundle } from '../normalise/bundle.ts';
import type { SeriesData } from '../normalise/select.ts';
import { type AreaFigures, FIRST_COMPLETION_YEAR } from './figures.ts';

export const BUILDING_TABLE = 'ryhti';

export interface BuildingSeriesSpec {
  id: string;
  unit: 'year' | '%' | 'dwellings';
  /** Allowed range of values. */
  bounds: readonly [number, number];
  /** Allowed number of areas with a value in the latest period. */
  coverage: readonly [number, number];
  /** `snapshot`: one period, the package year; `yearly`: 2010 to the last full year. */
  periods: 'snapshot' | 'yearly';
  /** The value of an area's figures in `year`, or null when missing. */
  value: (figures: AreaFigures, year: number) => number | null;
}

/** The most dwellings one area may have in a count series. */
const MAX_COUNT = 20_000;
const SHARE = [0, 100] as const;
const COUNT = [0, MAX_COUNT] as const;

// Coverage: the areas with a value in the latest period, measured on the package of 23 December
// 2026 and allowed to fall about 3 % (some 90 areas) below that before the run fails. 3,004 of the
// 3,018 areas have dwellings; 2,985 of them have enough dwellings with a known year for the median
// and the shares; 2,967 have enough with a known heating source.
const ALL_AREAS = 3018;
/** Series with a value wherever an area has dwellings (measured 3,004). */
const DWELLING_COVERAGE = [2920, ALL_AREAS] as const;
/** Series that need enough dwellings with a known completion year (measured 2,985). */
const YEAR_COVERAGE = [2900, ALL_AREAS] as const;
/** The district heating share, which needs enough dwellings with a known heating source (measured 2,967). */
const HEATING_COVERAGE = [2880, ALL_AREAS] as const;

/** Areas with dwellings, so the series has a value there; else missing. */
const withStock = (f: AreaFigures, v: number): number | null => (f.dwellings > 0 ? v : null);

export function buildingSeries(snapshotYear: number): readonly BuildingSeriesSpec[] {
  return [
    {
      id: 'building_year_median',
      unit: 'year',
      bounds: [1800, snapshotYear],
      coverage: YEAR_COVERAGE,
      periods: 'snapshot',
      value: (f) => f.yearMedian,
    },
    {
      id: 'dwellings_built_2000_share',
      unit: '%',
      bounds: SHARE,
      coverage: YEAR_COVERAGE,
      periods: 'snapshot',
      value: (f) => f.built2000Share,
    },
    {
      id: 'dwellings_built_pre1970_share',
      unit: '%',
      bounds: SHARE,
      coverage: YEAR_COVERAGE,
      periods: 'snapshot',
      value: (f) => f.builtPre1970Share,
    },
    {
      id: 'district_heating_share',
      unit: '%',
      bounds: SHARE,
      coverage: HEATING_COVERAGE,
      periods: 'snapshot',
      value: (f) => f.districtHeatingShare,
    },
    {
      id: 'dwellings_completed',
      unit: 'dwellings',
      bounds: COUNT,
      coverage: DWELLING_COVERAGE,
      periods: 'yearly',
      value: (f, year) => f.completed[year] ?? null,
    },
    {
      id: 'dwellings_under_construction',
      unit: 'dwellings',
      bounds: COUNT,
      coverage: DWELLING_COVERAGE,
      periods: 'snapshot',
      value: (f) => withStock(f, f.underConstruction),
    },
    {
      id: 'dwellings_permitted',
      unit: 'dwellings',
      bounds: COUNT,
      coverage: DWELLING_COVERAGE,
      periods: 'snapshot',
      value: (f) => withStock(f, f.permitted),
    },
    {
      id: 'supply_share',
      unit: '%',
      // Coming supply can exceed the current stock in an area being built from scratch.
      bounds: [0, 10_000],
      coverage: YEAR_COVERAGE,
      periods: 'snapshot',
      value: (f) => f.supplyShare,
    },
  ];
}

/** The periods of a series: the package year, or 2010 to the year before it. */
export function seriesPeriods(spec: BuildingSeriesSpec, snapshotYear: number): number[] {
  if (spec.periods === 'snapshot') return [snapshotYear];
  const years: number[] = [];
  for (let year = FIRST_COMPLETION_YEAR; year < snapshotYear; year++) years.push(year);
  return years;
}

/**
 * The building series over `areas` (in `data/areas.csv` order). An area without figures is
 * missing in every series. Fails on figures for an area outside `areas`.
 */
export function buildingBundle(
  figures: ReadonlyMap<string, AreaFigures>,
  areas: readonly string[],
  vintage: number,
  packageDate: string,
): Bundle {
  const known = new Set(areas);
  const outside = [...figures.keys()].filter((code) => !known.has(code));
  if (outside.length > 0) {
    throw new Error(`figures for areas outside data/areas.csv: ${outside.slice(0, 10).join(', ')}`);
  }
  const snapshotYear = Number(packageDate.slice(0, 4));
  const series: SeriesData[] = buildingSeries(snapshotYear).map((spec) => {
    const years = seriesPeriods(spec, snapshotYear);
    const values = new Float64Array(years.length * areas.length).fill(Number.NaN);
    const states = new Uint8Array(years.length * areas.length).fill(CellState.missing);
    years.forEach((year, p) => {
      areas.forEach((code, a) => {
        const area = figures.get(code);
        const value = area === undefined ? null : spec.value(area, year);
        if (value === null) return;
        values[p * areas.length + a] = value;
        states[p * areas.length + a] = CellState.ok;
      });
    });
    return {
      id: spec.id,
      unit: spec.unit,
      table: BUILDING_TABLE,
      periods: years.map(String),
      values,
      states,
    };
  });
  return { vintage, areas: [...areas], series };
}

/** Encodes the bundle and parses it back, so a bundle that readers would refuse is never written. */
export function encodeBuildingBundle(bundle: Bundle): EncodedBundle {
  const encoded = encodeBundle(bundle);
  parseBundle(encoded.content.toString('utf8'));
  return encoded;
}
