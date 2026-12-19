// The area series file of one two-digit postal code prefix, written by the data build and read by
// the area panel: the chart series, the latest figures with their context, and the latest
// quarterly figures of the areas of that prefix. Validated, since it arrives over the network.

/** A published coarse area: a price or rent area, a city or a region. */
export interface NamedArea {
  id: string;
  name: string;
}

export interface AreaSeriesFile {
  /** Postal codes, in area index order. */
  areas: string[];
  /** Municipality codes of the areas, sorted. */
  municipalities: string[];
  /** Per area: its index in `municipalities`. */
  m: number[];
  /** Chart series id → every year's value (or null) and state, per area: `v[area][year]`. */
  years: Record<string, { periods: string[]; v: (number | null)[][]; s: number[][] }>;
  /** Yearly map series id → the latest year's value, state and national percentile per area. */
  latest: Record<
    string,
    { period: string; v: (number | null)[]; s: number[]; p: (number | null)[] }
  >;
  /** Yearly map series id → the municipal median of its latest year, per municipality. */
  medians: Record<string, (number | null)[]>;
  /**
   * Quarterly map series id → the latest quarter's value and state per area, and the price or
   * rent area it comes from (`zone`: an index in `zones`, or -1 outside all of them).
   */
  quarterly: Record<
    string,
    {
      period: string;
      preliminary: boolean;
      v: (number | null)[];
      s: number[];
      zone: number[];
      zones: NamedArea[];
    }
  >;
  /**
   * Quarterly map series id → the region of each area (`r`: an index in `regions`, or -1, as in
   * Åland) and each region's value in the same quarter. Context only, never an area's value.
   */
  region: Record<string, { regions: NamedArea[]; r: number[]; v: (number | null)[] }>;
  /** Metric id → the first year whose figures are not fully comparable with earlier years. */
  breaks: Record<string, number>;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isValue = (x: unknown) => x === null || (typeof x === 'number' && Number.isFinite(x));
const isState = (x: unknown) => x === 0 || x === 1 || x === 2 || x === 3;
const isIndex = (x: unknown, length: number) =>
  typeof x === 'number' && Number.isInteger(x) && x >= -1 && x < length;
const list = (x: unknown, n: number, ok: (y: unknown) => boolean) =>
  Array.isArray(x) && x.length === n && x.every(ok);
const named = (x: unknown) =>
  Array.isArray(x) &&
  x.every((z) => isObject(z) && typeof z['id'] === 'string' && typeof z['name'] === 'string');

/** Validates an area series file; the prefix's postal codes must start with `prefix`. */
export function parseAreaSeriesFile(json: unknown, prefix: string): AreaSeriesFile {
  const fail = () => new Error(`area series file ${prefix} is not valid`);
  if (!isObject(json)) throw fail();
  const { areas, municipalities, m, years, latest, medians, quarterly, region, breaks } = json;
  if (!Array.isArray(areas) || areas.length === 0) throw fail();
  if (!areas.every((c) => typeof c === 'string' && c.startsWith(prefix))) throw fail();
  const n = areas.length;
  if (!Array.isArray(municipalities) || !municipalities.every((c) => typeof c === 'string')) {
    throw fail();
  }
  if (!list(m, n, (i) => isIndex(i, municipalities.length) && i !== -1)) throw fail();
  if (!isObject(years) || !isObject(latest) || !isObject(medians)) throw fail();
  if (!isObject(quarterly) || !isObject(region) || !isObject(breaks)) throw fail();
  for (const y of Object.values(years)) {
    if (!isObject(y) || !Array.isArray(y['periods'])) throw fail();
    const periods: unknown[] = y['periods'];
    if (!periods.every((p) => typeof p === 'string' && /^\d{4}$/.test(p))) throw fail();
    const P = periods.length;
    if (!list(y['v'], n, (row) => list(row, P, isValue))) throw fail();
    if (!list(y['s'], n, (row) => list(row, P, isState))) throw fail();
  }
  for (const l of Object.values(latest)) {
    if (!isObject(l) || typeof l['period'] !== 'string') throw fail();
    if (!list(l['v'], n, isValue) || !list(l['s'], n, isState) || !list(l['p'], n, isValue)) {
      throw fail();
    }
  }
  for (const md of Object.values(medians)) {
    if (!list(md, municipalities.length, isValue)) throw fail();
  }
  for (const q of Object.values(quarterly)) {
    if (!isObject(q) || typeof q['period'] !== 'string') throw fail();
    if (typeof q['preliminary'] !== 'boolean' || !named(q['zones'])) throw fail();
    const zones = (q['zones'] as unknown[]).length;
    if (!list(q['v'], n, isValue) || !list(q['s'], n, isState)) throw fail();
    if (!list(q['zone'], n, (i) => isIndex(i, zones))) throw fail();
  }
  for (const r of Object.values(region)) {
    if (!isObject(r) || !named(r['regions'])) throw fail();
    const count = (r['regions'] as unknown[]).length;
    if (!list(r['r'], n, (i) => isIndex(i, count)) || !list(r['v'], count, isValue)) throw fail();
  }
  for (const year of Object.values(breaks)) {
    if (typeof year !== 'number' || !Number.isInteger(year)) throw fail();
  }
  return json as unknown as AreaSeriesFile;
}
