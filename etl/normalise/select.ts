// Selects the catalogued series of one source table into matrices: one value and one state per
// period and per area. For postal code tables the areas are those of the current geometry, and
// areas without a source row stay `missing`. For zone tables they are the table's own area codes
// (price areas, cities, regions …), which the area assignment later maps to postal code areas.
// For municipality tables they are the municipality list, and municipalities without a source row
// stay `missing`.

import { CellState, type PxTable } from '../px/parse-px.ts';
import type { SeriesSpec, TableSpec } from './catalogue.ts';

/** A published coarse area: a price area, a city or a region. */
export interface Zone {
  id: string;
  name: string;
}

export interface SeriesData {
  id: string;
  unit: string;
  table: string;
  /** `kunta`: indexed by the municipality list instead of by postal code area. */
  level?: 'kunta';
  /** Years (`2025`) or quarters (`2026Q3`) in source order. */
  periods: string[];
  /** Absent: yearly. */
  freq?: 'quarter';
  /** Periods the source marks as preliminary; absent when none. */
  preliminary?: string[];
  /** `zone`: indexed by `zones` instead of by area (region context series). */
  by?: 'zone';
  /** The published areas of a zone series. */
  zones?: Zone[];
  /** Per postal code area: its index in `zones`, or -1. */
  z?: Int32Array;
  /** Indexed `period * width + index`, width = areas (or zones for `by: 'zone'`); NaN unless the state is ok or coarse. */
  values: Float64Array;
  /** Indexed like `values`: 0 ok, 1 coarse, 2 suppressed, 3 missing. */
  states: Uint8Array;
}

/** Number of entries per period: areas, or zones for a series indexed by zone. */
export function seriesWidth(s: SeriesData, areaCount: number): number {
  return s.by === 'zone' ? (s.zones?.length ?? 0) : areaCount;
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
  /** Variable code of the area dimension, e.g. `postinumeroalue_4_20260101` or `alue_43_20260625`. */
  areaVariable: string;
  /** Every area dimension code of the table. */
  codes: string[];
  /** The labels of `codes`. */
  labels: string[];
  /**
   * Postal tables: indexed by the current areas. Zone tables: indexed by `codes`, with the
   * table's frequency and preliminary periods set.
   */
  series: SeriesData[];
  /** Postal and municipality tables: source codes outside the current areas or municipalities. */
  unmapped: UnmappedCode[];
  /** Municipality tables with a merger map: the codes whose counts were added to another. */
  merged: { code: string; into: string }[];
  /** Periods whose label carries the preliminary marker `*`. */
  preliminary: string[];
}

const POSTAL_PREFIX = 'postinumeroalue_4_';
const AREA_PREFIX = 'alue_';
const PLAIN_YEAR = /^\d{4}$/;
const QUARTER = /^\d{4}Q[1-4]$/;
const EXCLUDED = -2;
const UNMAPPED = -1;

export function selectSeries(
  px: PxTable,
  table: TableSpec,
  specs: readonly SeriesSpec[],
  /** The postal codes of the current areas, or for a municipality table the municipality list. */
  areas: readonly string[],
): Selection {
  const fail = (message: string): never => {
    throw new Error(`${table.id}: ${message}`);
  };
  const dims = px.dims;
  const describe = (i: number): string =>
    `${dims[i]?.name} (${dims[i]?.variableCode ?? 'no variable code'})`;

  const zone = table.kind === 'zone';
  const municipal = table.kind === 'municipality';
  let postalDims: number[];
  if (municipal) {
    postalDims = dims.flatMap((d, i) => (d.variableCode === table.areaVariable ? [i] : []));
    if (postalDims.length !== 1) {
      fail(
        `expected one municipality dimension with the variable code ${table.areaVariable}, ` +
          `found ${postalDims.length} among ${dims.map((_, i) => describe(i)).join(', ')}`,
      );
    }
  } else {
    const prefix = zone ? AREA_PREFIX : POSTAL_PREFIX;
    const what = zone ? 'area' : 'postal code';
    postalDims = dims.flatMap((d, i) => (d.variableCode?.startsWith(prefix) ? [i] : []));
    if (postalDims.length !== 1) {
      fail(
        `expected one ${what} dimension with a ${prefix}… variable code, ` +
          `found ${postalDims.length} among ${dims.map((_, i) => describe(i)).join(', ')}`,
      );
    }
  }
  const timeDims = dims.flatMap((d, i) => (d.isTime ? [i] : []));
  if (timeDims.length !== 1) fail(`expected one period dimension, found ${timeDims.length}`);
  const pd = postalDims[0]!;
  const td = timeDims[0]!;
  const postal = dims[pd]!;
  if (zone && postal.variableCode !== table.classification) {
    fail(
      `area dimension ${describe(pd)} uses another classification than the catalogue's ` +
        `${table.classification}`,
    );
  }
  const periods = dims[td]!.codes;
  const periodLabels = dims[td]!.labels.map((l) => l.trim());
  const quarterly = table.freq === 'quarter';
  const preliminary: string[] = [];
  periods.forEach((p, i) => {
    const label = periodLabels[i] ?? p;
    if (quarterly) {
      if (!QUARTER.test(p)) fail(`period code "${p}" is not a quarter (YYYYQn)`);
    } else if (!PLAIN_YEAR.test(p)) {
      fail(`period code "${p}" is not a plain year`);
    }
    if (!label.includes('*')) return;
    if (quarterly && label === `${p}*`) preliminary.push(p);
    else if (!quarterly) fail(`period "${label}" is not a plain year`);
    else fail(`period label "${label}" of code "${p}" is not a preliminary marker`);
  });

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
  if (new Set(codes).size !== codes.length)
    fail(`a${zone || municipal ? 'n area' : ' postal'} code occurs twice`);
  const areaIndex = new Map(areas.map((a, i) => [a, i]));
  let target: number[];
  if (table.kind === 'zone') target = codes.map((_, i) => i);
  else if (table.kind === 'municipality') {
    target = codes.map((c) => {
      const code = table.municipalityCode.exec(c)?.[1];
      if (code === undefined) return EXCLUDED;
      const into = table.merged?.[code];
      return areaIndex.get(into ?? code) ?? UNMAPPED;
    });
  } else {
    const exclude = new Set(table.exclude);
    target = codes.map((c) => (exclude.has(c) ? EXCLUDED : (areaIndex.get(c) ?? UNMAPPED)));
  }

  // Municipality tables: a code published for several municipalities also fills the others.
  const alsoTo = codes.map((c): number[] => {
    if (table.kind !== 'municipality') return [];
    const others = table.alsoFor?.[table.municipalityCode.exec(c)?.[1] ?? ''] ?? [];
    return others.flatMap((m) => {
      const at = areaIndex.get(m);
      return at === undefined ? [] : [at];
    });
  });

  const A = zone ? codes.length : areas.length;
  const P = periods.length;
  const series: SeriesData[] = specs.map((spec) => {
    const out: SeriesData = {
      id: spec.id,
      unit: spec.unit,
      table: table.id,
      ...(municipal ? { level: 'kunta' as const } : {}),
      periods: [...periods],
      values: new Float64Array(A * P).fill(NaN),
      states: new Uint8Array(A * P).fill(CellState.missing),
    };
    if (quarterly) out.freq = 'quarter';
    if (preliminary.length > 0) out.preliminary = [...preliminary];
    return out;
  });
  const latestOkOfCode = new Map<number, number>();
  // With a merger map, two codes can fill one municipality: their cells are added up.
  const adds = table.kind === 'municipality' && table.merged !== undefined;
  const written = adds ? series.map(() => new Uint8Array(A * P)) : [];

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
        const value = state === CellState.ok ? (px.values[c] ?? NaN) : NaN;
        for (const at of [t, ...(alsoTo[codeAt] ?? [])]) {
          const k = p * A + at;
          const seen = written[s];
          if (seen !== undefined && seen[k] === 1) {
            addCell(out, k, state, value);
            continue;
          }
          if (seen !== undefined) seen[k] = 1;
          out.states[k] = state;
          out.values[k] = value;
        }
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

  const merged: Selection['merged'] = [];
  if (table.kind === 'municipality' && table.merged !== undefined) {
    for (const c of codes) {
      const code = table.municipalityCode.exec(c)?.[1];
      const into = code === undefined ? undefined : table.merged[code];
      if (code !== undefined && into !== undefined) merged.push({ code, into });
    }
  }

  return {
    table: table.id,
    areaVariable: postal.variableCode ?? '',
    codes,
    labels: postal.labels.map((l) => l.trim()),
    series: series.map((out, s) => {
      const change = specs[s]?.change;
      return change === undefined ? out : changeSeries(out, change.years, A, fail);
    }),
    unmapped,
    merged,
    preliminary,
  };
}

/** Add a cell to one already written: ok only when both are ok, else the worse state. */
function addCell(out: SeriesData, k: number, state: number, value: number): void {
  const before = out.states[k] ?? CellState.missing;
  if (before === CellState.ok && state === CellState.ok) {
    out.values[k] = (out.values[k] ?? NaN) + value;
    return;
  }
  out.states[k] = Math.max(before, state);
  out.values[k] = NaN;
}

/**
 * The change, in %, from the first period to the period `years` later, rounded to one decimal:
 * one period, the target. Ok only when both cells are ok and the base is positive; otherwise the
 * worse of the two states, and missing for a base of zero.
 */
function changeSeries(
  s: SeriesData,
  years: number,
  width: number,
  fail: (message: string) => never,
): SeriesData {
  const base = s.periods[0];
  const target = base === undefined ? undefined : String(Number(base) + years);
  const t = target === undefined ? -1 : s.periods.indexOf(target);
  if (t < 0)
    fail(`${s.id}: no period ${target ?? '(none)'}, ${years} years after the first period`);
  const values = new Float64Array(width).fill(NaN);
  const states = new Uint8Array(width).fill(CellState.missing);
  for (let a = 0; a < width; a++) {
    const bs = s.states[a] ?? CellState.missing;
    const ts = s.states[t * width + a] ?? CellState.missing;
    const b = s.values[a] ?? NaN;
    if (bs === CellState.ok && ts === CellState.ok) {
      if (b > 0) {
        states[a] = CellState.ok;
        values[a] = Math.round(((s.values[t * width + a] ?? NaN) * 1000) / b - 1000) / 10;
      }
    } else states[a] = Math.max(bs, ts);
  }
  const out: SeriesData = { ...s, periods: [target!], values, states };
  delete out.preliminary;
  return out;
}
