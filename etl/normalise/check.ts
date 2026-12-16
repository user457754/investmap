// Data tests on normalised series. Used before a release is produced and by the build on the
// downloaded bundle. Returns every problem instead of stopping at the first one.

import { isPostalCode } from '../../src/core/postal-code.ts';
import { CellState } from '../px/parse-px.ts';
import type { Catalogue } from './catalogue.ts';
import type { SeriesData } from './select.ts';

/** Problems listed per series before the rest are only counted. */
const PER_SERIES = 10;
const PLAIN_YEAR = /^\d{4}$/;

/**
 * @param areas the postal codes the series are indexed by
 * @param expectedAreas the postal codes of the current geometry (`data/areas.csv`)
 */
export function checkSeries(
  series: readonly SeriesData[],
  areas: readonly string[],
  expectedAreas: readonly string[],
  catalogue: Catalogue,
): string[] {
  const problems: string[] = [];

  for (const [i, code] of areas.entries()) {
    if (!isPostalCode(code)) problems.push(`areas: "${code}" is not a five-digit postal code`);
    else if (i > 0 && !((areas[i - 1] ?? '') < code)) {
      problems.push(`areas: ${code} is out of postal code order or repeated`);
    }
  }
  if (areas.join() !== expectedAreas.join()) {
    const inData = new Set(areas);
    const inGeometry = new Set(expectedAreas);
    const extra = areas.filter((a) => !inGeometry.has(a));
    const missing = expectedAreas.filter((a) => !inData.has(a));
    problems.push(
      `areas: ${areas.length} areas, the geometry has ${expectedAreas.length}` +
        (missing.length ? `; missing ${missing.slice(0, 10).join(', ')}` : '') +
        (extra.length ? `; not in the geometry ${extra.slice(0, 10).join(', ')}` : ''),
    );
  }

  const ids = series.map((s) => s.id);
  const wanted = catalogue.series.map((s) => s.id);
  for (const id of wanted) if (!ids.includes(id)) problems.push(`${id}: catalogued series missing`);
  for (const id of ids) if (!wanted.includes(id)) problems.push(`${id}: not in the catalogue`);
  if (problems.length === 0 && ids.join() !== wanted.join()) {
    problems.push('series are not in catalogue order');
  }

  const A = areas.length;
  for (const s of series) {
    const spec = catalogue.series.find((c) => c.id === s.id);
    if (!spec) continue;
    const own: string[] = [];
    const P = s.periods.length;
    if (P === 0) own.push(`${s.id}: no periods`);
    s.periods.forEach((p, i) => {
      if (!PLAIN_YEAR.test(p)) own.push(`${s.id}: period "${p}" is not a plain year`);
      else if (i > 0 && !((s.periods[i - 1] ?? '') < p))
        own.push(`${s.id}: periods out of order at ${p}`);
    });
    if (s.values.length !== A * P || s.states.length !== A * P) {
      problems.push(`${s.id}: ${s.states.length} entries, expected ${A} areas × ${P} periods`);
      continue;
    }
    const [min, max] = spec.bounds;
    let more = 0;
    for (let k = 0; k < s.states.length; k++) {
      const state = s.states[k];
      const value = s.values[k] ?? NaN;
      let problem: string | undefined;
      if (state === CellState.ok) {
        if (!Number.isFinite(value)) problem = 'ok without a value';
        else if (value < min || value > max) problem = `value ${value} outside ${min}–${max}`;
      } else if (state === CellState.suppressed || state === CellState.missing) {
        if (!Number.isNaN(value)) problem = `value ${value} with state ${state}`;
      } else {
        problem = `invalid state ${state}`;
      }
      if (problem === undefined) continue;
      if (own.length < PER_SERIES) {
        own.push(`${s.id} ${areas[k % A]} ${s.periods[Math.floor(k / A)]}: ${problem}`);
      } else {
        more++;
      }
    }
    if (more > 0) own.push(`${s.id}: … ${more} more problems`);
    problems.push(...own);

    if (P > 0) {
      let ok = 0;
      for (let a = 0; a < A; a++) if (s.states[(P - 1) * A + a] === CellState.ok) ok++;
      const [low, high] = spec.coverage;
      if (ok < low || ok > high) {
        problems.push(
          `${s.id}: ${ok} areas with a value in ${s.periods[P - 1]}, expected ${low}–${high}`,
        );
      }
    }
  }
  return problems;
}
