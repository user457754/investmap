// The municipality series file of the municipalities whose code starts with one digit, written by
// the data build and read by the Kunta level's area panel: every year of each yearly series, and
// the latest quarter of each quarterly series. Validated, since it arrives over the network.

export interface KuntaSeriesFile {
  /** Municipality codes, in municipality index order. */
  areas: string[];
  /** Yearly series id → every year with a value, and each year's value and state per area. */
  years: Record<string, { periods: string[]; v: (number | null)[][]; s: number[][] }>;
  /** Quarterly series id → the latest quarter's value and state per area. */
  quarterly: Record<
    string,
    { period: string; preliminary: boolean; v: (number | null)[]; s: number[] }
  >;
}

/** `data/ks/<digit>.<hash8>.json`. */
export const KUNTA_SERIES_PATH = /^data\/ks\/\d\.[0-9a-f]{8}\.json$/;

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isValue = (x: unknown) => x === null || (typeof x === 'number' && Number.isFinite(x));
const isState = (x: unknown) => x === 0 || x === 1 || x === 2 || x === 3;
const list = (x: unknown, n: number, ok: (y: unknown) => boolean) =>
  Array.isArray(x) && x.length === n && x.every(ok);

/** Validates a municipality series file; its codes must start with `digit`. */
export function parseKuntaSeriesFile(json: unknown, digit: string): KuntaSeriesFile {
  const fail = () => new Error(`municipality series file ${digit} is not valid`);
  if (!isObject(json) || !isObject(json['years']) || !isObject(json['quarterly'])) throw fail();
  const areas: unknown = json['areas'];
  if (!Array.isArray(areas) || areas.length === 0) throw fail();
  if (!areas.every((c) => typeof c === 'string' && /^\d{3}$/.test(c) && c.startsWith(digit))) {
    throw fail();
  }
  const n = areas.length;
  for (const y of Object.values(json['years'])) {
    if (!isObject(y) || !Array.isArray(y['periods'])) throw fail();
    const periods: unknown[] = y['periods'];
    if (!periods.every((p) => typeof p === 'string' && /^\d{4}$/.test(p))) throw fail();
    const P = periods.length;
    if (!list(y['v'], n, (row) => list(row, P, isValue))) throw fail();
    if (!list(y['s'], n, (row) => list(row, P, isState))) throw fail();
  }
  for (const q of Object.values(json['quarterly'])) {
    if (!isObject(q) || typeof q['period'] !== 'string') throw fail();
    if (!/^\d{4}Q[1-4]$/.test(q['period']) || typeof q['preliminary'] !== 'boolean') throw fail();
    if (!list(q['v'], n, isValue) || !list(q['s'], n, isState)) throw fail();
  }
  return json as unknown as KuntaSeriesFile;
}
