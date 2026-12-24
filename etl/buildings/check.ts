// The data tests of the building figures, run before anything is written, and the summary that
// tells per municipality where the register's gaps are.
import type { Bundle } from '../normalise/bundle.ts';
import { CellState } from '../px/parse-px.ts';
import type { ByMunicipality, FigureReport } from './figures.ts';
import type { BuildingSeriesSpec } from './series.ts';

/** At least this share of the counted dwellings must be placed in a postal code area. */
export const MIN_PLACED_SHARE = 0.95;
/** The counted dwellings of the whole country must be within this range. */
export const TOTAL_DWELLINGS = [2_800_000, 3_600_000] as const;
/** Bounds problems listed per series before the rest is only counted. */
const PER_SERIES = 5;

const whole = (n: number): string => n.toLocaleString('en-GB');
const percent = (share: number): string => (100 * share).toFixed(1);

/**
 * The problems of a building bundle and its report, each naming its value: the placed share,
 * every value outside its series' bounds (by area and period), the number of areas with a value
 * in each series' latest period, and the total counted dwellings. Empty when all pass.
 */
export function checkBuildings(
  bundle: Bundle,
  specs: readonly BuildingSeriesSpec[],
  report: FigureReport,
): string[] {
  const problems: string[] = [];

  if (report.dwellings > 0) {
    const unplaced = report.unplacedDwellings / report.dwellings;
    if (1 - unplaced < MIN_PLACED_SHARE) {
      problems.push(
        `${percent(unplaced)} % of the counted dwellings are outside every postal code area; at most ${percent(1 - MIN_PLACED_SHARE)} % is allowed`,
      );
    }
  }

  const [low, high] = TOTAL_DWELLINGS;
  if (report.dwellings < low || report.dwellings > high) {
    problems.push(
      `${whole(report.dwellings)} counted dwellings; expected between ${whole(low)} and ${whole(high)}`,
    );
  }

  problems.push(...checkBuildingSeries(bundle, specs));
  return problems;
}

/**
 * The problems of the bundle's series alone, which the site build also runs: series missing or
 * not defined, values outside their bounds and coverage outside its range. Empty when all pass.
 */
export function checkBuildingSeries(
  bundle: Bundle,
  specs: readonly BuildingSeriesSpec[],
): string[] {
  const problems: string[] = [];
  const defined = new Set(specs.map((spec) => spec.id));
  for (const s of bundle.series) {
    if (!defined.has(s.id)) problems.push(`${s.id}: not a building series`);
  }
  const A = bundle.areas.length;
  for (const spec of specs) {
    const s = bundle.series.find((series) => series.id === spec.id);
    if (s === undefined) {
      problems.push(`${spec.id}: series missing from the bundle`);
      continue;
    }
    const [min, max] = spec.bounds;
    let listed = 0;
    let more = 0;
    for (let k = 0; k < s.states.length; k++) {
      if (s.states[k] !== CellState.ok) continue;
      const value = s.values[k] ?? Number.NaN;
      if (value >= min && value <= max) continue;
      if (listed < PER_SERIES) {
        const area = bundle.areas[k % A];
        const period = s.periods[Math.floor(k / A)];
        problems.push(`${s.id} ${area} ${period}: value ${value} outside ${min}–${max}`);
        listed += 1;
      } else {
        more += 1;
      }
    }
    if (more > 0) problems.push(`${s.id}: … ${more} more values out of bounds`);

    const last = s.periods.length - 1;
    if (last < 0) {
      problems.push(`${s.id}: no periods`);
      continue;
    }
    let withValue = 0;
    for (let a = 0; a < A; a++) if (s.states[last * A + a] === CellState.ok) withValue += 1;
    const [fewest, most] = spec.coverage;
    if (withValue < fewest || withValue > most) {
      problems.push(
        `${s.id}: ${withValue} areas with a value in ${s.periods[last]}, expected ${fewest}–${most}`,
      );
    }
  }
  return problems;
}

/** A municipality's count; a list keeps code order, which object keys like "445" would not. */
export interface MunicipalityCount {
  code: string;
  count: number;
}

export interface BuildingSummary {
  buildings: number;
  dwellings: number;
  /** Share of the counted dwellings placed in an area, in per cent with two decimals. */
  placedPercent: number;
  unplacedDwellings: number;
  /** In municipality code order; only municipalities with a count. */
  unplacedBuildings: MunicipalityCount[];
  unknownYearDwellings: MunicipalityCount[];
  unknownHeatingDwellings: MunicipalityCount[];
  staleStartedPermits: MunicipalityCount[];
  leftOutPermits: number;
  unplacedPermits: number;
}

const inCodeOrder = (counts: ByMunicipality): MunicipalityCount[] =>
  Object.entries(counts)
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));

/** The report as the release summary gives it, with the per-municipality counts in code order. */
export function buildingSummary(report: FigureReport): BuildingSummary {
  const placed =
    report.dwellings > 0
      ? (100 * (report.dwellings - report.unplacedDwellings)) / report.dwellings
      : 0;
  return {
    buildings: report.buildings,
    dwellings: report.dwellings,
    placedPercent: Math.round(placed * 100) / 100,
    unplacedDwellings: report.unplacedDwellings,
    unplacedBuildings: inCodeOrder(report.unplacedBuildings),
    unknownYearDwellings: inCodeOrder(report.unknownYearDwellings),
    unknownHeatingDwellings: inCodeOrder(report.unknownHeatingDwellings),
    staleStartedPermits: inCodeOrder(report.staleStartedPermits),
    leftOutPermits: report.leftOutPermits,
    unplacedPermits: report.unplacedPermits,
  };
}
