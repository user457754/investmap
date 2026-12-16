// Medians and percentile ranks over the areas with a value. Pure functions, used by the data build
// for the reference values and percentiles, and reusable by the app.

/** State of a value with a published or derived value. */
const STATE_OK = 0;

/** Median of `values`, or null for none. An even count gives the mean of the two middle values. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? Number.NaN;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? Number.NaN) + upper) / 2;
}

/**
 * National percentile of each area with a value (`states[i] === 0`), in whole percent: the share
 * of the other areas with a value whose value is lower, counting equal values as half. Areas
 * without a value get null and do not count. With fewer than two areas with a value, nobody gets
 * a percentile.
 */
export function percentileRanks(
  values: readonly (number | null)[],
  states: ArrayLike<number>,
): (number | null)[] {
  const ok: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (states[i] === STATE_OK && typeof v === 'number' && Number.isFinite(v)) ok.push(i);
  }
  const out: (number | null)[] = new Array<number | null>(values.length).fill(null);
  const n = ok.length;
  if (n < 2) return out;
  const sorted = ok.map((i) => values[i] as number).sort((a, b) => a - b);
  for (const i of ok) {
    const v = values[i] as number;
    const lower = firstIndexAbove(sorted, v, true);
    const equal = firstIndexAbove(sorted, v, false) - lower - 1;
    out[i] = Math.round(((lower + 0.5 * equal) / (n - 1)) * 100);
  }
  return out;
}

/** Number of sorted values below `v` (`strict`) or at most `v`. */
function firstIndexAbove(sorted: readonly number[], v: number, strict: boolean): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const x = sorted[mid] ?? Number.NaN;
    if (strict ? x < v : x <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
