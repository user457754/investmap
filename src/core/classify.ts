// Quantile classes of one metric and period, and their colours. Pure functions.

/** Number of classes when the values have enough distinct values. */
export const CLASSES = 5;

/** ColorBrewer YlGnBu, light to dark, by number of classes. Colour-blind safe. */
export const PALETTES: Readonly<Record<number, readonly string[]>> = {
  1: ['#41b6c4'],
  2: ['#a1dab4', '#225ea8'],
  3: ['#edf8b1', '#7fcdbb', '#2c7fb8'],
  4: ['#ffffcc', '#a1dab4', '#41b6c4', '#225ea8'],
  5: ['#ffffcc', '#a1dab4', '#41b6c4', '#2c7fb8', '#253494'],
};

/** Areas without a value: a neutral grey outside the palette's hues, drawn with a hatch. */
export const NO_DATA_COLOUR = '#d9d9d9';
export const HATCH_COLOUR = '#8c8c8c';
/**
 * Areas outside every price or rent area in quarterly data: a flat lighter grey without hatch, so
 * that they read neither as a value nor as missing data.
 */
export const OUTSIDE_COLOUR = '#f0f0f0';

/**
 * State of a value: 0 the area's own value, 1 the value of its price or rent area (quarterly
 * data), 2 suppressed, 3 missing.
 */
export const STATE_OK = 0;
export const STATE_COARSE = 1;
export const STATE_SUPPRESSED = 2;

/** `classOf` of an area without a value, and of one outside every price or rent area. */
export const NO_CLASS = -1;
export const OUTSIDE = -2;

export interface ClassRange {
  /** Smallest and largest value in the class. */
  low: number;
  high: number;
  colour: string;
  count: number;
}

export interface Classification {
  ranges: ClassRange[];
  /** Class of each area, -1 for an area without a value, -2 for one outside every price area. */
  classOf: Int8Array;
  /** Number of areas without a value. */
  noData: number;
  /** Quarterly data: number of areas outside every price or rent area. */
  outside?: number;
}

/**
 * Upper bounds of the quantile classes, ascending and without repeats: the value at each k/n
 * quantile of the sorted values. Fewer distinct values give fewer classes.
 */
export function quantileBreaks(sorted: readonly number[], n = CLASSES): number[] {
  const breaks: number[] = [];
  if (sorted.length === 0) return breaks;
  for (let k = 1; k <= n; k++) {
    const value = sorted[Math.ceil((k * sorted.length) / n) - 1] ?? Number.NaN;
    if (breaks.length === 0 || value > (breaks.at(-1) ?? -Infinity)) breaks.push(value);
  }
  return breaks;
}

/** Index of the first class whose upper bound is at least `value`. */
export function classIndex(value: number, breaks: readonly number[]): number {
  const i = breaks.findIndex((b) => value <= b);
  return i < 0 ? breaks.length - 1 : i;
}

/** Classifies the areas with a value (`states[i] === 0` and a finite value). */
export function classify(
  values: readonly (number | null)[],
  states: readonly number[],
  n = CLASSES,
): Classification {
  const ok = (i: number) => states[i] === STATE_OK && Number.isFinite(values[i]);
  const sorted = values
    .filter((_, i) => ok(i))
    .map(Number)
    .sort((a, b) => a - b);
  const breaks = quantileBreaks(sorted, n);
  const palette = PALETTES[breaks.length] ?? [];
  const ranges: ClassRange[] = breaks.map((high, i) => ({
    low: high,
    high,
    colour: palette[i] ?? NO_DATA_COLOUR,
    count: 0,
  }));
  const classOf = new Int8Array(values.length).fill(-1);
  let noData = 0;
  values.forEach((v, i) => {
    if (!ok(i)) {
      noData++;
      return;
    }
    const c = classIndex(Number(v), breaks);
    classOf[i] = c;
    const range = ranges[c];
    if (range) {
      range.count++;
      range.low = Math.min(range.low, Number(v));
    }
  });
  return { ranges, classOf, noData };
}

/**
 * ColorBrewer PuOr, falls (orange) to rises (purple) around a light neutral middle. Colour-blind
 * safe. Index 2 is the class that contains 0.
 */
export const DIVERGING_PALETTE: readonly string[] = [
  '#e66101',
  '#fdb863',
  '#f7f7f7',
  '#b2abd2',
  '#5e3c99',
];

/** Share of the values, smallest changes first, that fall into the neutral middle class. */
const NEUTRAL_SHARE = 0.2;

/**
 * Classes of a change metric, centred on 0: the middle class holds the smallest changes in either
 * direction (about a fifth of the areas, always including 0), and the falls and the rises beyond
 * it get two quantile classes each, in their own hues. Classes without areas are left out, but
 * every class keeps the colour of its place, so falls and rises never share a hue.
 */
export function classifyChange(
  values: readonly (number | null)[],
  states: readonly number[],
): Classification {
  const ok = (i: number) => states[i] === STATE_OK && Number.isFinite(values[i]);
  const all = values.filter((_, i) => ok(i)).map(Number);
  const magnitudes = all.map(Math.abs).sort((a, b) => a - b);
  const neutral = magnitudes[Math.ceil(magnitudes.length * NEUTRAL_SHARE) - 1] ?? 0;
  const falls = all.filter((v) => v < -neutral).sort((a, b) => a - b);
  const rises = all.filter((v) => v > neutral).sort((a, b) => a - b);
  const fallBreaks = quantileBreaks(falls, 2);
  const riseBreaks = quantileBreaks(rises, 2);
  const place = (v: number): number => {
    if (v < -neutral) return fallBreaks.length === 2 ? classIndex(v, fallBreaks) : 1;
    if (v > neutral) return riseBreaks.length === 2 ? 3 + classIndex(v, riseBreaks) : 3;
    return 2;
  };

  const slots = DIVERGING_PALETTE.map((colour) => ({
    low: Infinity,
    high: -Infinity,
    colour,
    count: 0,
  }));
  const placeOf = new Int8Array(values.length).fill(-1);
  let noData = 0;
  values.forEach((v, i) => {
    if (!ok(i)) {
      noData++;
      return;
    }
    const p = place(Number(v));
    placeOf[i] = p;
    const slot = slots[p];
    if (slot) {
      slot.count++;
      slot.low = Math.min(slot.low, Number(v));
      slot.high = Math.max(slot.high, Number(v));
    }
  });
  const used = slots.map((s, p) => (s.count > 0 ? p : -1)).filter((p) => p >= 0);
  const ranges = used.map((p) => slots[p] as ClassRange);
  const classOf = placeOf.map((p) => (p < 0 ? -1 : used.indexOf(p)));
  return { ranges, classOf, noData };
}

/** The classes of a metric of `kind`: centred on 0 for change metrics, quantiles otherwise. */
export function classifyFor(
  kind: 'level' | 'change' | 'share',
  values: readonly (number | null)[],
  states: readonly number[],
): Classification {
  return kind === 'change' ? classifyChange(values, states) : classify(values, states);
}

/**
 * The classes of quarterly data, whose values are those of price or rent areas: `z` gives each
 * postal code area's index among them, or -1. Classes are computed over the price or rent areas
 * with a value, each counted once, and every postal code area takes the class of its area. The
 * range counts are postal code areas.
 */
export function classifyZones(
  kind: 'level' | 'change' | 'share',
  values: readonly (number | null)[],
  states: readonly number[],
  z: readonly number[],
): Classification {
  const zoneValue = new Map<number, number>();
  const has = (i: number) =>
    (states[i] === STATE_OK || states[i] === STATE_COARSE) && Number.isFinite(values[i]);
  z.forEach((zone, i) => {
    if (zone >= 0 && has(i) && !zoneValue.has(zone)) zoneValue.set(zone, Number(values[i]));
  });
  const zones = [...zoneValue.keys()];
  const byZone = classifyFor(
    kind,
    zones.map((k) => zoneValue.get(k) ?? null),
    zones.map(() => STATE_OK),
  );
  const classOfZone = new Map(zones.map((k, j) => [k, byZone.classOf[j] ?? NO_CLASS]));
  const ranges = byZone.ranges.map((r) => ({ ...r, count: 0 }));
  const classOf = new Int8Array(values.length).fill(NO_CLASS);
  let noData = 0;
  let outside = 0;
  for (let i = 0; i < values.length; i++) {
    const zone = z[i] ?? -1;
    const c = zone < 0 ? OUTSIDE : has(i) ? (classOfZone.get(zone) ?? NO_CLASS) : NO_CLASS;
    classOf[i] = c;
    if (c === OUTSIDE) outside++;
    else if (c === NO_CLASS) noData++;
    else if (ranges[c]) ranges[c].count++;
  }
  return { ranges, classOf, noData, outside };
}
