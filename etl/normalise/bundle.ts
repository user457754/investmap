// The statistics bundle: every series in one JSON document, published gzipped as a release asset.
//
// { "format": 1, "vintage": 2026, "areas": ["00100", …],
//   "series": [ { "id", "unit", "table", "periods": ["2009", …],
//                 "v": [[4817, null, …], …],   one array per period, in area order
//                 "s": [[0, 3, …], …] } ] }    0 ok, 2 suppressed, 3 missing
//
// The content is serialised deterministically, so its SHA-256 tells whether the data changed.

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { CellState } from '../px/parse-px.ts';
import type { SeriesData } from './select.ts';

export const BUNDLE_FORMAT = 1;

export interface Bundle {
  vintage: number;
  areas: string[];
  series: SeriesData[];
}

export interface EncodedBundle {
  content: Buffer;
  gz: Buffer;
  /** SHA-256 of the uncompressed content: equal content, equal data. */
  contentSha256: string;
  /** SHA-256 of the gzipped file, which is what is downloaded. */
  sha256: string;
  /** SHA-256 of each series' JSON, in series order. */
  seriesSha256: string[];
}

export function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function seriesJson(s: SeriesData, areaCount: number): string {
  const v: (number | null)[][] = [];
  const st: number[][] = [];
  s.periods.forEach((_, p) => {
    const values: (number | null)[] = [];
    const states: number[] = [];
    for (let a = 0; a < areaCount; a++) {
      const k = p * areaCount + a;
      const state = s.states[k] ?? CellState.missing;
      states.push(state);
      values.push(state === CellState.ok ? (s.values[k] ?? null) : null);
    }
    v.push(values);
    st.push(states);
  });
  return JSON.stringify({ id: s.id, unit: s.unit, table: s.table, periods: s.periods, v, s: st });
}

export function encodeBundle(bundle: Bundle): EncodedBundle {
  const parts = bundle.series.map((s) => seriesJson(s, bundle.areas.length));
  const head = JSON.stringify({
    format: BUNDLE_FORMAT,
    vintage: bundle.vintage,
    areas: bundle.areas,
  });
  const content = Buffer.from(`${head.slice(0, -1)},"series":[${parts.join(',')}]}`, 'utf8');
  const gz = gzipSync(content, { level: 9 });
  return {
    content,
    gz,
    contentSha256: sha256(content),
    sha256: sha256(gz),
    seriesSha256: parts.map((p) => sha256(p)),
  };
}

/** Parse bundle content strictly. Every problem names the series and position. */
export function parseBundle(text: string): Bundle {
  const fail = (message: string): never => {
    throw new Error(`statistics bundle: ${message}`);
  };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return fail(`not JSON: ${(error as Error).message}`);
  }
  const doc = json as Record<string, unknown>;
  if (doc.format !== BUNDLE_FORMAT) fail(`format ${String(doc.format)}, expected ${BUNDLE_FORMAT}`);
  if (!Number.isInteger(doc.vintage)) fail('vintage is not an integer');
  const areas = doc.areas;
  if (!Array.isArray(areas) || !areas.every((a) => typeof a === 'string')) {
    fail('areas is not a list of strings');
  }
  if (!Array.isArray(doc.series)) fail('series is not a list');
  const A = (areas as string[]).length;

  const series = (doc.series as unknown[]).map((raw, i): SeriesData => {
    const s = raw as Record<string, unknown>;
    const id = typeof s.id === 'string' ? s.id : fail(`series ${i}: no id`);
    const where = `series ${id}`;
    if (typeof s.unit !== 'string' || typeof s.table !== 'string')
      fail(`${where}: no unit or table`);
    const periods = s.periods;
    if (!Array.isArray(periods) || !periods.every((p) => typeof p === 'string')) {
      fail(`${where}: periods is not a list of strings`);
    }
    const P = (periods as string[]).length;
    const v = s.v;
    const st = s.s;
    if (!Array.isArray(v) || v.length !== P) fail(`${where}: v has no array per period`);
    if (!Array.isArray(st) || st.length !== P) fail(`${where}: s has no array per period`);
    const values = new Float64Array(A * P).fill(NaN);
    const states = new Uint8Array(A * P);
    for (let p = 0; p < P; p++) {
      const vp = (v as unknown[])[p];
      const sp = (st as unknown[])[p];
      if (!Array.isArray(vp) || vp.length !== A)
        fail(`${where}: v[${p}] does not have ${A} entries`);
      if (!Array.isArray(sp) || sp.length !== A)
        fail(`${where}: s[${p}] does not have ${A} entries`);
      for (let a = 0; a < A; a++) {
        const value: unknown = (vp as unknown[])[a];
        const state: unknown = (sp as unknown[])[a];
        const at = `${where} ${(areas as string[])[a]} ${(periods as string[])[p]}`;
        if (state === CellState.ok) {
          if (typeof value !== 'number') fail(`${at}: state 0 without a number`);
          values[p * A + a] = value as number;
        } else if (state === CellState.suppressed || state === CellState.missing) {
          if (value !== null) fail(`${at}: a value with state ${state}`);
        } else {
          fail(`${at}: invalid state ${JSON.stringify(state)}`);
        }
        states[p * A + a] = state as number;
      }
    }
    return {
      id,
      unit: s.unit as string,
      table: s.table as string,
      periods: periods as string[],
      values,
      states,
    };
  });

  return { vintage: doc.vintage as number, areas: areas as string[], series };
}
