// The statistics bundle: every series in one JSON document, published gzipped as a release asset.
//
// { "format": 3, "vintage": 2026, "areas": ["00100", …],
//   "municipalities": [{ "code": "005", "name": "Alajärvi" }, …],
//   "series": [ { "id", "unit", "table", "periods": ["2009", …],
//                 "v": [[4817, null, …], …],   one array per period, in area order
//                 "s": [[0, 3, …], …] },       0 ok, 1 coarse, 2 suppressed, 3 missing
//               { …, "freq": "quarter", "preliminary": ["2026Q3"],   optional keys, in this order
//                 "by": "zone", "zones": [{ "id", "name" }, …], "z": [0, -1, …], "v", "s" },
//               { "id", "level": "kunta", "unit", …, "v", "s" } ] }   in municipality order
//
// Rules for readers:
// - format 1, 2 or 3; a format 1 bundle is a format 2 bundle without the optional keys, and a
//   format 2 bundle is a format 3 bundle without municipalities and municipality series;
// - municipalities: in code order; a series with level `kunta` has one entry per municipality,
//   never zones or coarse states, and comes after the postal code series. The same id may occur
//   once per level;
// - freq: absent means yearly (periods `YYYY`); `quarter` means periods `YYYYQn`;
// - preliminary: a subset of periods, absent when none; it never changes a state;
// - zones and z: present together; z has one entry per area: an index into zones, or -1;
// - by: absent means indexed by area; `zone` means indexed by zones (region context series,
//   never a postal code's value);
// - state 1 (coarse) appears only in area-indexed series with zones, and replaces 0 there;
// - a value is non-null exactly when its state is 0 or 1.
//
// Yearly series serialise exactly as in format 1. The content is serialised deterministically, so
// its SHA-256 tells whether the data changed.

import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { CellState } from '../px/parse-px.ts';
import type { Municipality } from './municipalities.ts';
import { seriesWidth, type SeriesData, type Zone } from './select.ts';

export const BUNDLE_FORMAT = 3;
/** Formats this reader accepts. */
export const BUNDLE_FORMATS: readonly number[] = [1, 2, 3];

export interface Bundle {
  vintage: number;
  areas: string[];
  /** The postal code level series. */
  series: SeriesData[];
  /** The municipality list; absent or empty before format 3. */
  municipalities?: Municipality[];
  /** The `kunta` level series, indexed by `municipalities`. */
  municipalSeries?: SeriesData[];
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
  const width = seriesWidth(s, areaCount);
  const v: (number | null)[][] = [];
  const st: number[][] = [];
  s.periods.forEach((_, p) => {
    const values: (number | null)[] = [];
    const states: number[] = [];
    for (let a = 0; a < width; a++) {
      const k = p * width + a;
      const state = s.states[k] ?? CellState.missing;
      states.push(state);
      const hasValue = state === CellState.ok || state === CellState.coarse;
      values.push(hasValue ? (s.values[k] ?? null) : null);
    }
    v.push(values);
    st.push(states);
  });
  // Key order is fixed; absent keys are omitted, so a yearly series is the same as in format 1.
  const doc: Record<string, unknown> = { id: s.id };
  if (s.level !== undefined) doc.level = s.level;
  Object.assign(doc, {
    unit: s.unit,
    table: s.table,
    periods: s.periods,
  });
  if (s.freq !== undefined) doc.freq = s.freq;
  if (s.preliminary !== undefined) doc.preliminary = s.preliminary;
  if (s.by !== undefined) doc.by = s.by;
  if (s.zones !== undefined) doc.zones = s.zones.map((z) => ({ id: z.id, name: z.name }));
  if (s.z !== undefined) doc.z = [...s.z];
  doc.v = v;
  doc.s = st;
  return JSON.stringify(doc);
}

export function encodeBundle(bundle: Bundle): EncodedBundle {
  const municipalities = bundle.municipalities ?? [];
  const parts = [
    ...bundle.series.map((s) => seriesJson(s, bundle.areas.length)),
    ...(bundle.municipalSeries ?? []).map((s) => seriesJson(s, municipalities.length)),
  ];
  const head = JSON.stringify({
    format: BUNDLE_FORMAT,
    vintage: bundle.vintage,
    areas: bundle.areas,
    municipalities: municipalities.map((m) => ({ code: m.code, name: m.name })),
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

const SERIES_KEYS = new Set([
  'id',
  'level',
  'unit',
  'table',
  'periods',
  'freq',
  'preliminary',
  'by',
  'zones',
  'z',
  'v',
  's',
]);
const OPTIONAL_KEYS = ['freq', 'preliminary', 'by', 'zones', 'z'];
const YEAR = /^\d{4}$/;
const QUARTER = /^\d{4}Q[1-4]$/;

const MUNICIPALITY_CODE = /^\d{3}$/;

/** Parse bundle content of format 1, 2 or 3 strictly. Every problem names the series and position. */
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
  const format = doc.format;
  if (typeof format !== 'number' || !BUNDLE_FORMATS.includes(format)) {
    fail(`format ${String(format)}, expected one of ${BUNDLE_FORMATS.join(', ')}`);
  }
  if (!Number.isInteger(doc.vintage)) fail('vintage is not an integer');
  const areas = doc.areas;
  if (!Array.isArray(areas) || !areas.every((a) => typeof a === 'string')) {
    fail('areas is not a list of strings');
  }
  let municipalities: Municipality[] = [];
  if (format === 3) {
    const list = doc.municipalities;
    if (
      !Array.isArray(list) ||
      !(list as unknown[]).every(
        (m) =>
          typeof m === 'object' &&
          m !== null &&
          Object.keys(m).join() === 'code,name' &&
          typeof (m as Municipality).code === 'string' &&
          MUNICIPALITY_CODE.test((m as Municipality).code) &&
          typeof (m as Municipality).name === 'string',
      )
    ) {
      fail('municipalities is not a list of { code, name } with three-digit codes');
    }
    municipalities = (list as Municipality[]).map((m) => ({ code: m.code, name: m.name }));
    municipalities.forEach((m, i) => {
      if (i > 0 && !((municipalities[i - 1]?.code ?? '') < m.code)) {
        fail(`municipalities: ${m.code} is out of code order or repeated`);
      }
    });
  } else if (doc.municipalities !== undefined) {
    fail(`municipalities in format ${String(format)}`);
  }
  if (!Array.isArray(doc.series)) fail('series is not a list');
  const A = (areas as string[]).length;
  const M = municipalities.length;
  const seen = new Set<string>();
  let municipal = false;

  const series = (doc.series as unknown[]).map((raw, i): SeriesData => {
    const s = raw as Record<string, unknown>;
    const id = typeof s.id === 'string' ? s.id : fail(`series ${i}: no id`);
    if (s.level !== undefined && s.level !== 'kunta') {
      fail(`series ${id}: level ${JSON.stringify(s.level)} is not kunta`);
    }
    const kunta = s.level === 'kunta';
    const where = `series ${id}${kunta ? ' (kunta)' : ''}`;
    for (const key of Object.keys(s)) {
      if (!SERIES_KEYS.has(key)) fail(`${where}: unknown key ${key}`);
      if (format === 1 && OPTIONAL_KEYS.includes(key)) fail(`${where}: key ${key} in format 1`);
    }
    if (kunta && format !== 3) fail(`${where}: level in format ${String(format)}`);
    if (kunta) municipal = true;
    else if (municipal) fail(`${where}: a postal code series after the municipality series`);
    const key = `${kunta ? 'kunta' : 'pno'} ${id}`;
    if (seen.has(key)) fail(`${where}: occurs twice`);
    seen.add(key);
    if (kunta && (s.by !== undefined || s.zones !== undefined || s.z !== undefined)) {
      fail(`${where}: a municipality series has no zones`);
    }
    if (typeof s.unit !== 'string' || typeof s.table !== 'string')
      fail(`${where}: no unit or table`);
    const periods = s.periods;
    if (!Array.isArray(periods) || !periods.every((p) => typeof p === 'string')) {
      fail(`${where}: periods is not a list of strings`);
    }
    const out: SeriesData = {
      id,
      unit: s.unit as string,
      table: s.table as string,
      ...(kunta ? { level: 'kunta' as const } : {}),
      periods: periods as string[],
      values: new Float64Array(0),
      states: new Uint8Array(0),
    };

    if (s.freq !== undefined && s.freq !== 'year' && s.freq !== 'quarter') {
      fail(`${where}: freq ${JSON.stringify(s.freq)} is not year or quarter`);
    }
    const pattern = s.freq === 'quarter' ? QUARTER : YEAR;
    const badPeriod = out.periods.find((p) => !pattern.test(p));
    if (badPeriod !== undefined) fail(`${where}: period "${badPeriod}" does not fit its frequency`);
    if (s.freq === 'quarter') out.freq = 'quarter';

    if (s.preliminary !== undefined) {
      const pre = s.preliminary;
      if (
        !Array.isArray(pre) ||
        !pre.every((p) => typeof p === 'string' && out.periods.includes(p))
      ) {
        fail(`${where}: preliminary is not a list of its periods`);
      }
      out.preliminary = pre as string[];
    }

    if ((s.zones === undefined) !== (s.z === undefined))
      fail(`${where}: zones and z come together`);
    if (s.zones !== undefined) {
      const zones = s.zones;
      if (
        !Array.isArray(zones) ||
        !(zones as unknown[]).every(
          (z) =>
            typeof z === 'object' &&
            z !== null &&
            Object.keys(z).join() === 'id,name' &&
            typeof (z as Zone).id === 'string' &&
            typeof (z as Zone).name === 'string',
        )
      ) {
        fail(`${where}: zones is not a list of { id, name }`);
      }
      out.zones = (zones as Zone[]).map((z) => ({ id: z.id, name: z.name }));
      const z = s.z;
      if (!Array.isArray(z) || z.length !== A) fail(`${where}: z does not have ${A} entries`);
      const n = out.zones.length;
      if (
        !(z as unknown[]).every(
          (x) => Number.isInteger(x) && (x as number) >= -1 && (x as number) < n,
        )
      ) {
        fail(`${where}: z has an entry that is neither -1 nor a zone index`);
      }
      out.z = Int32Array.from(z as number[]);
    }

    if (s.by !== undefined) {
      if (s.by !== 'zone') fail(`${where}: by ${JSON.stringify(s.by)} is not zone`);
      if (out.zones === undefined) fail(`${where}: by zone without zones`);
      out.by = 'zone';
    }

    const W = kunta ? M : seriesWidth(out, A);
    const indexName = kunta
      ? (k: number) => municipalities[k]?.code
      : out.by === 'zone'
        ? (k: number) => out.zones?.[k]?.id
        : (k: number) => (areas as string[])[k];
    const coarseAllowed = out.zones !== undefined && out.by === undefined;
    const P = out.periods.length;
    const v = s.v;
    const st = s.s;
    if (!Array.isArray(v) || v.length !== P) fail(`${where}: v has no array per period`);
    if (!Array.isArray(st) || st.length !== P) fail(`${where}: s has no array per period`);
    const values = new Float64Array(W * P).fill(NaN);
    const states = new Uint8Array(W * P);
    for (let p = 0; p < P; p++) {
      const vp = (v as unknown[])[p];
      const sp = (st as unknown[])[p];
      if (!Array.isArray(vp) || vp.length !== W)
        fail(`${where}: v[${p}] does not have ${W} entries`);
      if (!Array.isArray(sp) || sp.length !== W)
        fail(`${where}: s[${p}] does not have ${W} entries`);
      for (let a = 0; a < W; a++) {
        const value: unknown = (vp as unknown[])[a];
        const state: unknown = (sp as unknown[])[a];
        const at = `${where} ${indexName(a)} ${out.periods[p]}`;
        if (state === CellState.ok || state === CellState.coarse) {
          if (state === CellState.coarse && !coarseAllowed) {
            fail(`${at}: state 1 in a series without zones or indexed by zone`);
          }
          if (state === CellState.ok && coarseAllowed) fail(`${at}: state 0 in a zone series`);
          if (typeof value !== 'number') fail(`${at}: state ${state} without a number`);
          values[p * W + a] = value as number;
        } else if (state === CellState.suppressed || state === CellState.missing) {
          if (value !== null) fail(`${at}: a value with state ${state}`);
        } else {
          fail(`${at}: invalid state ${JSON.stringify(state)}`);
        }
        states[p * W + a] = state as number;
      }
    }
    out.values = values;
    out.states = states;
    return out;
  });

  return {
    vintage: doc.vintage as number,
    areas: areas as string[],
    series: series.filter((s) => s.level === undefined),
    municipalities,
    municipalSeries: series.filter((s) => s.level === 'kunta'),
  };
}
