// Turns a zone table's series (indexed by the table's own areas) into the series the bundle
// holds:
//
// - an area-indexed zone series: each postal code area gets its assigned area's value with the
//   state `coarse`, or that area's `suppressed`/`missing` state; areas without an assigned area
//   are `missing`;
// - its region context twin `<id>-region`: indexed by region, with each area's region in `z`.
//   Region values never become an area's value.

import { CellState } from '../px/parse-px.ts';
import type { Assignment } from './assign.ts';
import type { SeriesData } from './select.ts';

/**
 * @param source a series selected from a zone table, indexed by the table's codes
 * @param codeCount the number of the table's area codes (the width of `source`)
 */
export function expandZoneSeries(
  source: SeriesData,
  codeCount: number,
  assignment: Assignment,
): { area: SeriesData; region: SeriesData } {
  const A = assignment.z.length;
  const P = source.periods.length;
  const meta = (): Pick<SeriesData, 'freq' | 'preliminary'> => {
    const m: Pick<SeriesData, 'freq' | 'preliminary'> = {};
    if (source.freq) m.freq = source.freq;
    if (source.preliminary) m.preliminary = [...source.preliminary];
    return m;
  };

  const values = new Float64Array(A * P).fill(NaN);
  const states = new Uint8Array(A * P).fill(CellState.missing);
  for (let p = 0; p < P; p++) {
    for (let a = 0; a < A; a++) {
      const zi = assignment.z[a] ?? -1;
      if (zi < 0) continue;
      const k = p * codeCount + (assignment.zoneSource[zi] ?? 0);
      const state = source.states[k] ?? CellState.missing;
      if (state === CellState.ok) {
        states[p * A + a] = CellState.coarse;
        values[p * A + a] = source.values[k] ?? NaN;
      } else {
        states[p * A + a] = state;
      }
    }
  }
  const area: SeriesData = {
    id: source.id,
    unit: source.unit,
    table: source.table,
    periods: [...source.periods],
    ...meta(),
    zones: assignment.zones.map((z) => ({ ...z })),
    z: Int32Array.from(assignment.z),
    values,
    states,
  };

  const R = assignment.regions.length;
  const rValues = new Float64Array(R * P).fill(NaN);
  const rStates = new Uint8Array(R * P).fill(CellState.missing);
  for (let p = 0; p < P; p++) {
    for (let r = 0; r < R; r++) {
      const k = p * codeCount + (assignment.regionSource[r] ?? 0);
      const state = source.states[k] ?? CellState.missing;
      rStates[p * R + r] = state;
      if (state === CellState.ok) rValues[p * R + r] = source.values[k] ?? NaN;
    }
  }
  const region: SeriesData = {
    id: `${source.id}-region`,
    unit: source.unit,
    table: source.table,
    periods: [...source.periods],
    ...meta(),
    by: 'zone',
    zones: assignment.regions.map((z) => ({ ...z })),
    z: Int32Array.from(assignment.regionOf),
    values: rValues,
    states: rStates,
  };
  return { area, region };
}
