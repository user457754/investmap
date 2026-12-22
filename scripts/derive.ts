// Derived figures, calculated by the data build from the checked statistics bundle:
// - change % from the year before (price per m² by dwelling type, population);
// - shares in % of Paavo counts of the same area and year (tenure, household types, dwellings in
//   blocks of flats, four broad age groups);
// - for every map series, published or derived: the national and municipal medians per year
//   (reference values) and each area's national percentile;
// - at the municipality level, rates per 1,000 residents: a count of the municipality divided by
//   its population at the end of the same year, times 1,000 (net migration, reported crimes).
//
// A derived value has a value only when every input has one. Otherwise its state is suppressed if
// any input is suppressed, else missing; a zero denominator or a zero previous-year value also
// gives missing. A rate follows its own rule: missing if either input is missing, else suppressed.
// Nothing is interpolated or carried over. All functions are pure.

import type { Bundle } from '../etl/normalise/bundle.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import { PRICE_TYPES, allSeries, type MapMetric } from '../src/core/map-metrics.ts';
import { median, percentileRanks } from '../src/core/stats.ts';

const OK = 0;
const SUPPRESSED = 2;
const MISSING = 3;
/** Problems listed per series before the rest are counted. */
const PROBLEMS_PER_SERIES = 10;

export interface ChangeDefinition {
  id: string;
  kind: 'change';
  table: string;
  /** The series whose change from the year before is calculated. */
  of: string;
  bounds: readonly [number, number];
}

export interface ShareDefinition {
  id: string;
  kind: 'share';
  table: string;
  /** Summed for the numerator. */
  numerator: readonly string[];
  denominator: string;
  bounds: readonly [number, number];
}

export type DerivedDefinition = ChangeDefinition | ShareDefinition;

const CHANGE_BOUNDS = [-100, 1000] as const;
const SHARE_BOUNDS = [0, 100] as const;

const change = (id: string, table: string, of: string): ChangeDefinition => ({
  id,
  kind: 'change',
  table,
  of,
  bounds: CHANGE_BOUNDS,
});

const share = (
  id: string,
  table: string,
  numerator: readonly string[],
  denominator: string,
): ShareDefinition => ({ id, kind: 'share', table, numerator, denominator, bounds: SHARE_BOUNDS });

const ages = (...bands: string[]) => bands.map((b) => `age_${b}`);

/** Broad age groups; they follow the published band edges, so no band is split. */
export const AGE_GROUPS = {
  age_0_15_share: ages('0_2', '3_6', '7_12', '13_15'),
  age_16_24_share: ages('16_17', '18_19', '20_24'),
  age_25_64_share: ages('25_29', '30_34', '35_39', '40_44', '45_49', '50_54', '55_59', '60_64'),
  age_65_plus_share: ages('65_69', '70_74', '75_79', '80_84', '85_plus'),
} as const;

const households = (id: string, numerator: string) => share(id, '12f2', [numerator], 'households');

/** The derived series. Their ids are the series ids of the derived map metrics. */
export const DERIVED: readonly DerivedDefinition[] = [
  ...PRICE_TYPES.map((d) => change(`price_change-${d}`, '13mu', `price_m2-${d}`)),
  change('population_change', '12ey', 'population'),
  ...Object.entries(AGE_GROUPS).map(([id, bands]) => share(id, '12ey', bands, 'population')),
  households('households_single_share', 'households_single'),
  households('households_children_share', 'households_children'),
  households('households_adults_share', 'households_adults'),
  households('households_pensioners_share', 'households_pensioners'),
  households('households_owner_share', 'households_owner'),
  households('households_rented_share', 'households_rented'),
  share('dwellings_blocks_share', '12f4', ['dwellings_blocks'], 'dwellings'),
];

export function inputsOf(def: DerivedDefinition): string[] {
  return def.kind === 'change' ? [def.of] : [...def.numerator, def.denominator];
}

/** Rounds to one decimal; never returns -0. */
export function round1(x: number): number {
  return Math.round(x * 10) / 10 + 0;
}

/** State of a result from the states of its inputs, when not every input has a value. */
function combinedState(states: readonly number[]): number {
  return states.includes(SUPPRESSED) ? SUPPRESSED : MISSING;
}

/** Yearly area-indexed series of the bundle by id. */
function yearlySeries(bundle: Bundle): Map<string, SeriesData> {
  const out = new Map<string, SeriesData>();
  for (const s of bundle.series) if (s.freq === undefined && s.by === undefined) out.set(s.id, s);
  return out;
}

function input(series: Map<string, SeriesData>, def: DerivedDefinition, id: string): SeriesData {
  const s = series.get(id);
  if (!s) throw new Error(`derived series ${def.id}: input ${id} is not in the statistics bundle`);
  return s;
}

function emptySeries(def: DerivedDefinition, periods: readonly string[], A: number): SeriesData {
  return {
    id: def.id,
    unit: '%',
    table: def.table,
    periods: [...periods],
    values: new Float64Array(periods.length * A).fill(Number.NaN),
    states: new Uint8Array(periods.length * A).fill(MISSING),
  };
}

function deriveChange(def: ChangeDefinition, of: SeriesData, A: number): SeriesData {
  const out = emptySeries(def, of.periods, A);
  of.periods.forEach((period, p) => {
    const prev = of.periods.indexOf(String(Number(period) - 1));
    if (prev < 0) return; // no year before: every area stays missing
    for (let a = 0; a < A; a++) {
      const k = p * A + a;
      const j = prev * A + a;
      const states = [of.states[k] ?? MISSING, of.states[j] ?? MISSING];
      const value = of.values[k] ?? Number.NaN;
      const before = of.values[j] ?? Number.NaN;
      if (states.some((s) => s !== OK)) {
        out.states[k] = combinedState(states);
      } else if (before !== 0 && Number.isFinite(value) && Number.isFinite(before)) {
        out.values[k] = round1((value / before - 1) * 100);
        out.states[k] = OK;
      }
    }
  });
  return out;
}

function deriveShare(
  def: ShareDefinition,
  numerator: readonly SeriesData[],
  denominator: SeriesData,
  A: number,
): SeriesData {
  const out = emptySeries(def, denominator.periods, A);
  denominator.periods.forEach((period, p) => {
    const at = numerator.map((s) => s.periods.indexOf(period));
    if (at.some((i) => i < 0)) return; // a numerator lacks the year: every area stays missing
    for (let a = 0; a < A; a++) {
      const k = p * A + a;
      const states = [
        denominator.states[k] ?? MISSING,
        ...numerator.map((s, n) => s.states[(at[n] ?? 0) * A + a] ?? MISSING),
      ];
      if (states.some((s) => s !== OK)) {
        out.states[k] = combinedState(states);
        continue;
      }
      const total = denominator.values[k] ?? Number.NaN;
      let sum = 0;
      numerator.forEach((s, n) => (sum += s.values[(at[n] ?? 0) * A + a] ?? Number.NaN));
      if (total !== 0 && Number.isFinite(total) && Number.isFinite(sum)) {
        out.values[k] = round1((sum / total) * 100);
        out.states[k] = OK;
      }
    }
  });
  return out;
}

/** Calculates the derived series from the bundle's yearly series. Fails when an input is absent. */
export function deriveSeries(
  bundle: Bundle,
  definitions: readonly DerivedDefinition[] = DERIVED,
): SeriesData[] {
  const series = yearlySeries(bundle);
  const A = bundle.areas.length;
  return definitions.map((def) =>
    def.kind === 'change'
      ? deriveChange(def, input(series, def, def.of), A)
      : deriveShare(
          def,
          def.numerator.map((id) => input(series, def, id)),
          input(series, def, def.denominator),
          A,
        ),
  );
}

// --- Rates per 1,000 residents (municipality level) ---------------------------------------------

export interface RateDefinition {
  id: string;
  kind: 'rate';
  table: string;
  /** The municipality series counted per 1,000 residents. */
  count: string;
  /** The municipality population series of the same years. */
  population: string;
  bounds: readonly [number, number];
}

/** The unit of a rate: per 1,000 residents. */
export const PER_1000 = 'per_1000';

/** The municipality-level rates. Their ids are the series ids of the rate statistics. */
export const RATES: readonly RateDefinition[] = [
  {
    id: 'net_migration_rate',
    kind: 'rate',
    table: '142h',
    count: 'net_migration',
    population: 'population',
    bounds: [-1000, 1000],
  },
  {
    id: 'crime_rate',
    kind: 'rate',
    table: '13ex',
    count: 'crimes',
    population: 'population',
    // Above 1,000 is possible in a small municipality: Luhanka (about 700 residents) had 1,144.9
    // in 1997, as one case can count as many offences.
    bounds: [0, 5000],
  },
];

/**
 * The rate of one municipality and year: `count / population × 1,000`, rounded to one decimal.
 * Without a value for both, or with a population of 0, the rate has none: missing if either input
 * is missing, else suppressed.
 */
export function rateOf(
  count: number,
  countState: number,
  population: number,
  populationState: number,
): { value: number; state: number } {
  if (countState === OK && populationState === OK) {
    return population !== 0 && Number.isFinite(count) && Number.isFinite(population)
      ? { value: round1((count / population) * 1000), state: OK }
      : { value: Number.NaN, state: MISSING };
  }
  const state = countState === MISSING || populationState === MISSING ? MISSING : SUPPRESSED;
  return { value: Number.NaN, state };
}

function municipalInput(series: readonly SeriesData[], def: RateDefinition, id: string) {
  const s = series.find((x) => x.id === id && x.freq === undefined);
  if (!s) throw new Error(`rate ${def.id}: input ${id} is not a municipality series of the bundle`);
  return s;
}

/**
 * Calculates the rates from the bundle's municipality series, for the years both inputs have.
 * Fails when an input is absent.
 */
export function deriveRates(
  bundle: Bundle,
  definitions: readonly RateDefinition[] = RATES,
): SeriesData[] {
  const series = bundle.municipalSeries ?? [];
  const M = (bundle.municipalities ?? []).length;
  return definitions.map((def) => {
    const count = municipalInput(series, def, def.count);
    const population = municipalInput(series, def, def.population);
    const periods = count.periods.filter((p) => population.periods.includes(p));
    const out: SeriesData = {
      id: def.id,
      level: 'kunta',
      unit: PER_1000,
      table: def.table,
      periods,
      values: new Float64Array(periods.length * M).fill(Number.NaN),
      states: new Uint8Array(periods.length * M).fill(MISSING),
    };
    periods.forEach((period, p) => {
      const c = count.periods.indexOf(period);
      const q = population.periods.indexOf(period);
      for (let m = 0; m < M; m++) {
        const { value, state } = rateOf(
          count.values[c * M + m] ?? Number.NaN,
          count.states[c * M + m] ?? MISSING,
          population.values[q * M + m] ?? Number.NaN,
          population.states[q * M + m] ?? MISSING,
        );
        out.values[p * M + m] = value;
        out.states[p * M + m] = state;
      }
    });
    return out;
  });
}

/** Checks the rates: finite values within their bounds, naming the series, year and municipality. */
export function checkRates(
  rates: readonly SeriesData[],
  municipalities: readonly string[],
  definitions: readonly RateDefinition[] = RATES,
): string[] {
  const M = municipalities.length;
  const problems: string[] = [];
  for (const s of rates) {
    const def = definitions.find((d) => d.id === s.id);
    if (!def) {
      problems.push(`${s.id} is not a rate`);
      continue;
    }
    const [low, high] = def.bounds;
    const own: string[] = [];
    s.periods.forEach((period, p) => {
      for (let m = 0; m < M; m++) {
        if (s.states[p * M + m] !== OK) continue;
        const value = s.values[p * M + m] ?? Number.NaN;
        const where = `${s.id} ${period} ${municipalities[m]}`;
        if (!Number.isFinite(value)) own.push(`${where}: value is not a finite number`);
        else if (value < low || value > high)
          own.push(`${where}: ${value} is outside ${low}–${high}`);
      }
    });
    problems.push(...own.slice(0, PROBLEMS_PER_SERIES));
    if (own.length > PROBLEMS_PER_SERIES) {
      problems.push(`${s.id}: … ${own.length - PROBLEMS_PER_SERIES} more problems`);
    }
  }
  return problems;
}

// --- Reference values and percentiles ----------------------------------------------------------

/** Medians of one series per year: national, and per municipality (null with < 3 areas). */
export interface Reference {
  years: number[];
  national: (number | null)[];
  municipalities: Record<string, (number | null)[]>;
}

export interface PanelFigures {
  reference: Reference;
  /** Year → percentile of each area in area order, null without a value. */
  percentiles: Map<number, (number | null)[]>;
}

/** Fewest areas with a value for a municipal median. */
export const MIN_MUNICIPAL_AREAS = 3;

/** The ok values of one period, in area order (NaN elsewhere), and their states. */
function periodValues(s: SeriesData, p: number, A: number): { v: (number | null)[]; ok: number[] } {
  const v: (number | null)[] = [];
  const ok: number[] = [];
  for (let a = 0; a < A; a++) {
    const value = s.values[p * A + a] ?? Number.NaN;
    const good = s.states[p * A + a] === OK && Number.isFinite(value);
    v.push(good ? value : null);
    if (good) ok.push(a);
  }
  return { v, ok };
}

/**
 * Reference values and percentiles of one series for every year in which at least one area has a
 * value (the years that get a value file). Medians of a series whose values are all whole numbers
 * are rounded to whole numbers, others to one decimal. `municipalityOf` is each area's
 * municipality code in area order; `municipalities` lists every municipality of the areas.
 */
export function panelFigures(
  series: SeriesData,
  municipalityOf: readonly string[],
  municipalities: readonly string[],
): PanelFigures {
  const A = municipalityOf.length;
  const periods = series.periods.map((period, p) => ({
    year: Number(period),
    ...periodValues(series, p, A),
  }));
  const used = periods.filter((p) => p.ok.length > 0);
  const whole = used.every((p) => p.ok.every((a) => Number.isInteger(p.v[a])));
  const round = (m: number | null) => (m === null ? null : whole ? Math.round(m) : round1(m));

  const reference: Reference = { years: [], national: [], municipalities: {} };
  for (const code of municipalities) reference.municipalities[code] = [];
  const percentiles = new Map<number, (number | null)[]>();
  const states = new Uint8Array(A);
  for (const { year, v, ok } of used) {
    reference.years.push(year);
    reference.national.push(round(median(ok.map((a) => v[a] as number))));
    const byMunicipality = new Map<string, number[]>();
    for (const a of ok) {
      const code = municipalityOf[a] ?? '';
      const list = byMunicipality.get(code) ?? [];
      list.push(v[a] as number);
      byMunicipality.set(code, list);
    }
    for (const code of municipalities) {
      const values = byMunicipality.get(code) ?? [];
      reference.municipalities[code]?.push(
        values.length >= MIN_MUNICIPAL_AREAS ? round(median(values)) : null,
      );
    }
    states.fill(MISSING);
    for (const a of ok) states[a] = OK;
    percentiles.set(year, percentileRanks(v, states));
  }
  return { reference, percentiles };
}

// --- Data tests --------------------------------------------------------------------------------

export interface DerivedCheckInput {
  /** The derived series, as calculated. */
  derived: readonly SeriesData[];
  definitions?: readonly DerivedDefinition[];
  /** Every map series (published and derived) by id, and its reference values and percentiles. */
  series: ReadonlyMap<string, SeriesData>;
  panel: ReadonlyMap<string, PanelFigures>;
  /** Postal codes and their municipality codes, in area order, from data/areas.csv. */
  codes: readonly string[];
  municipalityOf: readonly string[];
}

/**
 * Checks the derived figures. Returns every problem, naming the series, the year and the postal
 * code; at most ten per series are listed and the rest are counted.
 */
export function checkDerived(input: DerivedCheckInput): string[] {
  const definitions = input.definitions ?? DERIVED;
  const { codes, municipalityOf } = input;
  const A = codes.length;
  const known = new Set(municipalityOf);
  const problems: string[] = [];
  const perSeries = new Map<string, string[]>();
  const add = (series: string, text: string) => {
    const list = perSeries.get(series) ?? [];
    list.push(`${series} ${text}`);
    perSeries.set(series, list);
  };

  for (const s of input.derived) {
    const def = definitions.find((d) => d.id === s.id);
    if (!def) {
      add(s.id, 'is not a derived series');
      continue;
    }
    const [low, high] = def.bounds;
    s.periods.forEach((period, p) => {
      for (let a = 0; a < A; a++) {
        if (s.states[p * A + a] !== OK) continue;
        const value = s.values[p * A + a] ?? Number.NaN;
        if (!Number.isFinite(value))
          add(s.id, `${period} ${codes[a]}: value is not a finite number`);
        else if (value < low || value > high) {
          add(s.id, `${period} ${codes[a]}: ${value} is outside ${low}–${high}`);
        }
      }
    });
  }

  for (const [id, figures] of input.panel) {
    const s = input.series.get(id);
    if (!s) {
      add(id, 'has reference values but no series');
      continue;
    }
    const { reference } = figures;
    for (const code of Object.keys(reference.municipalities)) {
      if (!known.has(code)) add(id, `municipality ${code} is not in data/areas.csv`);
    }
    reference.years.forEach((year, y) => {
      const p = s.periods.indexOf(String(year));
      const okValues = (a: number) =>
        s.states[p * A + a] === OK ? (s.values[p * A + a] ?? Number.NaN) : null;
      const inRange = (m: number | null | undefined, values: number[], where: string) => {
        if (m === null || m === undefined) return;
        if (!Number.isFinite(m) || values.length === 0) {
          add(id, `${year} ${where}: median ${m} without values`);
        } else if (m < Math.min(...values) || m > Math.max(...values)) {
          add(id, `${year} ${where}: median ${m} is outside its values`);
        }
      };
      const all: number[] = [];
      const byMunicipality = new Map<string, number[]>();
      for (let a = 0; a < A; a++) {
        const v = okValues(a);
        if (v === null) continue;
        all.push(v);
        const code = municipalityOf[a] ?? '';
        byMunicipality.set(code, [...(byMunicipality.get(code) ?? []), v]);
      }
      inRange(reference.national[y], all, 'national');
      for (const [code, medians] of Object.entries(reference.municipalities)) {
        inRange(medians[y], byMunicipality.get(code) ?? [], `municipality ${code}`);
      }
      const ranks = figures.percentiles.get(year) ?? [];
      ranks.forEach((rank, a) => {
        if (rank === null) return;
        if (okValues(a) === null)
          add(id, `${year} ${codes[a]}: percentile for an area without a value`);
        else if (!(rank >= 0 && rank <= 100))
          add(id, `${year} ${codes[a]}: percentile ${rank} is outside 0–100`);
      });
    });
  }

  for (const list of perSeries.values()) {
    problems.push(...list.slice(0, PROBLEMS_PER_SERIES));
    if (list.length > PROBLEMS_PER_SERIES) {
      const series = list[0]?.split(' ')[0] ?? '';
      problems.push(`${series}: … ${list.length - PROBLEMS_PER_SERIES} more problems`);
    }
  }
  return problems;
}

// --- Everything the map build needs ------------------------------------------------------------

export interface MapFigures {
  /** The checked bundle with the derived series and the rates added. */
  bundle: Bundle;
  /** Reference values and percentiles of every series of `metrics`. */
  panel: Map<string, PanelFigures>;
}

/**
 * Derives the series of the derived metrics among `metrics`, computes reference values and
 * percentiles for every yearly series of `metrics`, and runs the derived data tests. Fails listing every
 * problem; nothing is returned for writing until every check passes.
 */
export function deriveForMap(
  bundle: Bundle,
  metrics: readonly MapMetric[],
  codes: readonly string[],
  municipalityOf: readonly string[],
): MapFigures {
  const wanted = new Set(metrics.filter((m) => m.derived).flatMap((m) => allSeries(m, 'year')));
  const definitions = DERIVED.filter((d) => wanted.has(d.id));
  const derived = deriveSeries(bundle, definitions);
  // The rates exist once the bundle has municipality series.
  const rates = (bundle.municipalSeries ?? []).length > 0 ? deriveRates(bundle) : [];
  const full: Bundle = {
    ...bundle,
    series: [...bundle.series, ...derived],
    municipalSeries: [...(bundle.municipalSeries ?? []), ...rates],
  };
  const series = yearlySeries(full);
  const municipalities = [...new Set(municipalityOf)].sort();
  const panel = new Map<string, PanelFigures>();
  for (const id of metrics.flatMap((m) => allSeries(m, 'year'))) {
    const s = series.get(id);
    if (!s) throw new Error(`map series ${id} is not in the statistics bundle`);
    panel.set(id, panelFigures(s, municipalityOf, municipalities));
  }
  const problems = [
    ...checkDerived({ derived, definitions, series, panel, codes, municipalityOf }),
    ...checkRates(
      rates,
      (bundle.municipalities ?? []).map((m) => m.code),
    ),
  ];
  if (problems.length > 0) {
    throw new Error(
      `derived figures fail ${problems.length} data tests:\n- ${problems.join('\n- ')}`,
    );
  }
  return { bundle: full, panel };
}
