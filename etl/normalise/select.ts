// Selects the catalogued series of one source table into matrices: one value and one state per
// area of the current geometry and per period. Areas without a source row stay `missing`.

import { CellState, type PxTable } from '../px/parse-px.ts';
import type { SeriesSpec, TableSpec } from './catalogue.ts';

export interface SeriesData {
  id: string;
  unit: string;
  table: string;
  /** Plain years in source order. */
  periods: string[];
  /** Indexed `period * areas + area`; NaN unless the state is ok. */
  values: Float64Array;
  /** Indexed like `values`: 0 ok, 2 suppressed, 3 missing. */
  states: Uint8Array;
}

/** A source postal code that is neither a current area nor an excluded code. */
export interface UnmappedCode {
  code: string;
  /** The latest period in which any selected cell of the code is ok. */
  latestOk?: string;
  /** True when it is ok in the table's latest period. */
  okInLatest: boolean;
}

export interface Selection {
  table: string;
  /** Variable code of the postal code dimension, e.g. `postinumeroalue_4_20260101`. */
  postalVariable: string;
  /** Every postal dimension code of the table. */
  codes: string[];
  series: SeriesData[];
  unmapped: UnmappedCode[];
}

const POSTAL_PREFIX = 'postinumeroalue_4_';
const PLAIN_YEAR = /^\d{4}$/;
const EXCLUDED = -2;
const UNMAPPED = -1;

export function selectSeries(
  px: PxTable,
  table: TableSpec,
  specs: readonly SeriesSpec[],
  areas: readonly string[],
): Selection {
  const fail = (message: string): never => {
    throw new Error(`${table.id}: ${message}`);
  };
  const dims = px.dims;
  const describe = (i: number): string =>
    `${dims[i]?.name} (${dims[i]?.variableCode ?? 'no variable code'})`;

  const postalDims = dims.flatMap((d, i) => (d.variableCode?.startsWith(POSTAL_PREFIX) ? [i] : []));
  if (postalDims.length !== 1) {
    fail(
      `expected one postal code dimension with a ${POSTAL_PREFIX}… variable code, ` +
        `found ${postalDims.length} among ${dims.map((_, i) => describe(i)).join(', ')}`,
    );
  }
  const timeDims = dims.flatMap((d, i) => (d.isTime ? [i] : []));
  if (timeDims.length !== 1) fail(`expected one period dimension, found ${timeDims.length}`);
  const pd = postalDims[0]!;
  const td = timeDims[0]!;
  const postal = dims[pd]!;
  const periods = dims[td]!.codes;
  const badPeriod = periods.find((p) => !PLAIN_YEAR.test(p));
  if (badPeriod !== undefined) fail(`period code "${badPeriod}" is not a plain year`);

  // Every other dimension is fixed by each series' `select`; their code indexes form a combination.
  const others = dims.map((_, i) => i).filter((i) => i !== pd && i !== td);
  const sizes = dims.map((d) => d.codes.length);
  const comboCount = others.reduce((n, i) => n * (sizes[i] ?? 1), 1);
  const seriesOfCombo = new Int32Array(comboCount).fill(-1);
  const known = new Set(others.map((i) => dims[i]?.variableCode ?? dims[i]?.name));
  specs.forEach((spec, s) => {
    for (const key of Object.keys(spec.select)) {
      if (!known.has(key)) fail(`${spec.id}: no dimension with variable code ${key}`);
    }
    let combo = 0;
    for (const i of others) {
      const dim = dims[i]!;
      const key = dim.variableCode ?? dim.name;
      const code = spec.select[key];
      if (code === undefined)
        fail(`${spec.id}: dimension ${describe(i)} is not fixed by the catalogue`);
      const at = dim.codes.indexOf(code!);
      if (at < 0) fail(`${spec.id}: dimension ${describe(i)} has no code ${code}`);
      combo = combo * dim.codes.length + at;
    }
    const other = seriesOfCombo[combo] ?? -1;
    if (other >= 0) fail(`${spec.id} and ${specs[other]?.id} select the same cells`);
    seriesOfCombo[combo] = s;
  });

  const codes = postal.codes;
  if (new Set(codes).size !== codes.length) fail('a postal code occurs twice');
  const areaIndex = new Map(areas.map((a, i) => [a, i]));
  const exclude = new Set(table.exclude);
  const target = codes.map((c) => (exclude.has(c) ? EXCLUDED : (areaIndex.get(c) ?? UNMAPPED)));

  const A = areas.length;
  const P = periods.length;
  const series: SeriesData[] = specs.map((spec) => ({
    id: spec.id,
    unit: spec.unit,
    table: table.id,
    periods: [...periods],
    values: new Float64Array(A * P).fill(NaN),
    states: new Uint8Array(A * P).fill(CellState.missing),
  }));
  const latestOkOfCode = new Map<number, number>();

  // One pass over the cells in data order (the last dimension changes fastest).
  const index = dims.map(() => 0);
  const n = px.states.length;
  for (let c = 0; c < n; c++) {
    let combo = 0;
    for (const i of others) combo = combo * (sizes[i] ?? 1) + (index[i] ?? 0);
    const s = seriesOfCombo[combo] ?? -1;
    if (s >= 0) {
      const codeAt = index[pd] ?? 0;
      const t = target[codeAt] ?? UNMAPPED;
      const p = index[td] ?? 0;
      const state = px.states[c] ?? CellState.missing;
      if (t >= 0) {
        const out = series[s]!;
        const k = p * A + t;
        out.states[k] = state;
        out.values[k] = state === CellState.ok ? (px.values[c] ?? NaN) : NaN;
      } else if (t === UNMAPPED && state === CellState.ok) {
        if (p > (latestOkOfCode.get(codeAt) ?? -1)) latestOkOfCode.set(codeAt, p);
      }
    }
    for (let k = dims.length - 1; k >= 0; k--) {
      const next = (index[k] ?? 0) + 1;
      if (next < (sizes[k] ?? 0)) {
        index[k] = next;
        break;
      }
      index[k] = 0;
    }
  }

  const unmapped: UnmappedCode[] = [];
  codes.forEach((code, i) => {
    if (target[i] !== UNMAPPED) return;
    const latest = latestOkOfCode.get(i);
    const entry: UnmappedCode = { code, okInLatest: latest === P - 1 };
    if (latest !== undefined) entry.latestOk = periods[latest];
    unmapped.push(entry);
  });

  return { table: table.id, postalVariable: postal.variableCode ?? '', codes, series, unmapped };
}
