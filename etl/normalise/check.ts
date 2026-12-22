// Data tests on normalised series. Used before a release is produced and by the build on the
// downloaded bundle. Returns every problem instead of stopping at the first one.

import { isPostalCode } from '../../src/core/postal-code.ts';
import { CellState } from '../px/parse-px.ts';
import { seriesLevel, type Catalogue, type SeriesSpec } from './catalogue.ts';
import { seriesWidth, type SeriesData } from './select.ts';

/** Problems listed per series before the rest are only counted. */
const PER_SERIES = 10;
const PLAIN_YEAR = /^\d{4}$/;
const QUARTER = /^\d{4}Q[1-4]$/;
const MUNICIPALITY_CODE = /^\d{3}$/;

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

  const specs = catalogue.series.filter((s) => seriesLevel(s) === 'pno');
  problems.push(...checkLevel(series, specs, areas, 'areas'));
  return problems;
}

/**
 * Data tests on the `kunta` level series.
 *
 * @param municipalities the municipality codes the series are indexed by
 * @param expected the municipality codes of the current geometry
 */
export function checkMunicipalSeries(
  series: readonly SeriesData[],
  municipalities: readonly string[],
  expected: readonly string[],
  catalogue: Catalogue,
): string[] {
  const problems: string[] = [];
  for (const [i, code] of municipalities.entries()) {
    if (!MUNICIPALITY_CODE.test(code)) {
      problems.push(`municipalities: "${code}" is not a three-digit municipality code`);
    } else if (i > 0 && !((municipalities[i - 1] ?? '') < code)) {
      problems.push(`municipalities: ${code} is out of code order or repeated`);
    }
  }
  if (municipalities.join() !== expected.join()) {
    const inData = new Set(municipalities);
    const inGeometry = new Set(expected);
    const extra = municipalities.filter((m) => !inGeometry.has(m));
    const missing = expected.filter((m) => !inData.has(m));
    problems.push(
      `municipalities: ${municipalities.length} municipalities, the geometry has ${expected.length}` +
        (missing.length ? `; missing ${missing.slice(0, 10).join(', ')}` : '') +
        (extra.length ? `; not in the geometry ${extra.slice(0, 10).join(', ')}` : ''),
    );
  }
  for (const s of series) {
    if (s.level !== 'kunta') problems.push(`${s.id}: not a municipality series`);
    if (s.zones !== undefined || s.by !== undefined)
      problems.push(`${s.id}: a municipality series has zones`);
  }
  const specs = catalogue.series.filter((s) => seriesLevel(s) === 'kunta');
  problems.push(
    ...checkLevel(series, specs, municipalities, 'municipalities').map((p) => `kunta ${p}`),
  );
  return problems;
}

/** The checks of one level's series against that level's catalogue entries. */
function checkLevel(
  series: readonly SeriesData[],
  specs: readonly SeriesSpec[],
  areas: readonly string[],
  indexWhat: string,
): string[] {
  const problems: string[] = [];
  const ids = series.map((s) => s.id);
  const wanted = specs.map((s) => s.id);
  for (const id of wanted) if (!ids.includes(id)) problems.push(`${id}: catalogued series missing`);
  for (const id of ids) if (!wanted.includes(id)) problems.push(`${id}: not in the catalogue`);
  if (problems.length === 0 && ids.join() !== wanted.join()) {
    problems.push('series are not in catalogue order');
  }

  const A = areas.length;
  for (const s of series) {
    const spec = specs.find((c) => c.id === s.id);
    if (!spec) continue;
    const own: string[] = [];
    const P = s.periods.length;
    const quarterly = s.freq === 'quarter';
    const pattern = quarterly ? QUARTER : PLAIN_YEAR;
    if (P === 0) own.push(`${s.id}: no periods`);
    s.periods.forEach((p, i) => {
      if (!pattern.test(p)) {
        own.push(`${s.id}: period "${p}" is not ${quarterly ? 'a quarter' : 'a plain year'}`);
      } else if (i > 0 && !((s.periods[i - 1] ?? '') < p)) {
        own.push(`${s.id}: periods out of order at ${p}`);
      }
    });
    if ((spec.by === 'zone') !== (s.by === 'zone')) {
      problems.push(`${s.id}: ${spec.by === 'zone' ? 'not ' : ''}indexed by zone`);
      continue;
    }
    if (s.by === 'zone' && !s.zones) {
      problems.push(`${s.id}: indexed by zone without zones`);
      continue;
    }
    if (s.zones && s.z?.length !== A) {
      problems.push(`${s.id}: z has ${s.z?.length ?? 0} entries, expected ${A}`);
      continue;
    }
    const W = seriesWidth(s, A);
    const nameOf = s.by === 'zone' ? (i: number) => s.zones?.[i]?.id : (i: number) => areas[i];
    if (s.values.length !== W * P || s.states.length !== W * P) {
      const what = s.by === 'zone' ? 'zones' : indexWhat;
      problems.push(`${s.id}: ${s.states.length} entries, expected ${W} ${what} × ${P} periods`);
      continue;
    }
    // Area-indexed zone series carry coarse values only; everything else ok values only.
    const valueState: number = s.zones && s.by === undefined ? CellState.coarse : CellState.ok;
    const [min, max] = spec.bounds;
    let more = 0;
    for (let k = 0; k < s.states.length; k++) {
      const state = s.states[k];
      const value = s.values[k] ?? NaN;
      let problem: string | undefined;
      if (state === CellState.ok || state === CellState.coarse) {
        if (state !== valueState) {
          problem =
            state === CellState.coarse
              ? 'state coarse outside an area-indexed zone series'
              : 'state ok in a zone series';
        } else if (!Number.isFinite(value)) problem = `state ${state} without a value`;
        else if (value < min || value > max) problem = `value ${value} outside ${min}–${max}`;
      } else if (state === CellState.suppressed || state === CellState.missing) {
        if (!Number.isNaN(value)) problem = `value ${value} with state ${state}`;
      } else {
        problem = `invalid state ${state}`;
      }
      if (problem === undefined) continue;
      if (own.length < PER_SERIES) {
        own.push(`${s.id} ${nameOf(k % W)} ${s.periods[Math.floor(k / W)]}: ${problem}`);
      } else {
        more++;
      }
    }
    if (more > 0) own.push(`${s.id}: … ${more} more problems`);
    problems.push(...own);

    if (P > 0) {
      let withValue = 0;
      for (let i = 0; i < W; i++) {
        const state = s.states[(P - 1) * W + i];
        if (state === CellState.ok || state === CellState.coarse) withValue++;
      }
      const [low, high] = spec.coverage;
      if (withValue < low || withValue > high) {
        const what = s.by === 'zone' ? 'regions' : indexWhat;
        problems.push(
          `${s.id}: ${withValue} ${what} with a value in ${s.periods[P - 1]}, expected ${low}–${high}`,
        );
      }
    }
  }
  return problems;
}
