// Quantile classes of one metric and period, and their colours. Pure functions.
//
// The boundaries between the classes are rounded to two significant figures, or to the fewest
// more that keep them distinct, and the map is coloured with the rounded boundaries, so the
// legend and the map agree. A class holds the values from its lower boundary up to, but not
// including, its upper one; a class left without values is dropped.

/** Number of classes when the values have enough distinct values. */
export const CLASSES = 5;

/**
 * ColorBrewer YlGnBu, light to dark, by number of classes, with a stronger yellow for the lowest
 * class, so that it cannot be mistaken for a faded place. Colour-blind safe.
 */
export const PALETTES: Readonly<Record<number, readonly string[]>> = {
  1: ['#41b6c4'],
  2: ['#a1dab4', '#225ea8'],
  3: ['#fbe983', '#7fcdbb', '#2c7fb8'],
  4: ['#fbe983', '#a1dab4', '#41b6c4', '#225ea8'],
  5: ['#fbe983', '#a1dab4', '#41b6c4', '#2c7fb8', '#253494'],
};

/** Areas without a value: a neutral grey outside the palette's hues, drawn with a hatch. */
export const NO_DATA_COLOUR = '#bababa';
export const HATCH_COLOUR = '#757575';
/**
 * Areas outside every price or rent area in quarterly data: a flat blue-grey without hatch, so
 * that they read neither as a value nor as missing data, and not as faded either.
 */
export const OUTSIDE_COLOUR = '#a0a8b0';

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
  /** The rounded lower boundary; undefined for the lowest class, which is open below. */
  from?: number;
  /** The rounded upper boundary; undefined for the highest class, which is open above. */
  to?: number;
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

/** Most significant figures tried before the boundaries are used unrounded. */
const MAX_FIGURES = 15;

/** `value` rounded to `figures` significant figures. */
export function roundFigures(value: number, figures: number): number {
  return value === 0 ? 0 : Number(value.toPrecision(figures));
}

/**
 * Rounds ascending, distinct boundaries to two significant figures, or to the fewest more that
 * keep them distinct; every boundary uses the same number of figures.
 */
export function roundBoundaries(raw: readonly number[]): number[] {
  for (let figures = 2; figures <= MAX_FIGURES; figures++) {
    const rounded = raw.map((v) => roundFigures(v, figures));
    if (rounded.every((v, i) => i === 0 || v > (rounded[i - 1] ?? -Infinity))) return rounded;
  }
  return [...raw];
}

/**
 * The raw boundaries of quantile classes: for each class but the last, the next distinct value
 * above its upper bound, where the next class starts. Ascending and distinct.
 */
function quantileBoundaries(sorted: readonly number[], n: number): number[] {
  const breaks = quantileBreaks(sorted, n);
  return breaks.slice(0, -1).map((b) => sorted.find((v) => v > b) ?? b);
}

/** Index of the interval of `value` among half-open intervals cut at ascending `boundaries`. */
export function intervalIndex(value: number, boundaries: readonly number[]): number {
  let i = 0;
  while (i < boundaries.length && value >= (boundaries[i] ?? Infinity)) i++;
  return i;
}

interface Slot {
  low: number;
  high: number;
  count: number;
  colour: string;
  from: number | undefined;
  to: number | undefined;
}

const slot = (from: number | undefined, to: number | undefined, colour = ''): Slot => ({
  low: Infinity,
  high: -Infinity,
  count: 0,
  colour,
  from,
  to,
});

/**
 * Counts the values into the slots `place` gives them, drops the slots without values and opens
 * the outer ends: the lowest class kept has no lower boundary and the highest no upper one, except
 * where `keepEnds` says a slot keeps its own. Between two classes kept, the boundary is the upper
 * class's lower one, so the classes touch. `colour` gives the colours once the classes are known.
 */
function fill(
  values: readonly (number | null)[],
  ok: (i: number) => boolean,
  slots: Slot[],
  place: (v: number) => number,
  colour: (kept: number, slot: number) => string,
  keepEnds: (slot: number) => boolean = () => false,
): Classification {
  const placeOf = new Int8Array(values.length).fill(-1);
  let noData = 0;
  values.forEach((v, i) => {
    if (!ok(i)) {
      noData++;
      return;
    }
    const p = place(Number(v));
    placeOf[i] = p;
    const s = slots[p];
    if (s) {
      s.count++;
      s.low = Math.min(s.low, Number(v));
      s.high = Math.max(s.high, Number(v));
    }
  });
  const used = slots.map((s, p) => (s.count > 0 ? p : -1)).filter((p) => p >= 0);
  // The boundary between two classes kept: the lower class's own when it keeps its ends,
  // otherwise the upper class's lower one.
  const between = (k: number): number | undefined => {
    const lower = used[k] ?? -1;
    return keepEnds(lower) ? slots[lower]?.to : slots[used[k + 1] ?? -1]?.from;
  };
  const ranges = used.map((p, k): ClassRange => {
    const s = slots[p] as Slot;
    const last = k === used.length - 1;
    const from = keepEnds(p) ? s.from : k === 0 ? undefined : between(k - 1);
    const to = keepEnds(p) ? s.to : last ? undefined : between(k);
    return {
      low: s.low,
      high: s.high,
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      colour: colour(used.length, p) || NO_DATA_COLOUR,
      count: s.count,
    };
  });
  const classOf = placeOf.map((p) => (p < 0 ? -1 : used.indexOf(p)));
  return { ranges, classOf, noData };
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
  const boundaries = roundBoundaries(quantileBoundaries(sorted, n));
  const slots = [undefined, ...boundaries].map((from, i) => slot(from, boundaries[i]));
  // The palette goes with the number of classes kept, so empty classes leave no gap in it.
  return fill(
    values,
    ok,
    slots,
    (v) => intervalIndex(v, boundaries),
    (kept, p) => {
      const rank = slots.slice(0, p).filter((s) => s.count > 0).length;
      return PALETTES[kept]?.[rank] ?? '';
    },
  );
}

/**
 * ColorBrewer PuOr, falls (orange) to rises (purple) around a neutral middle, darker than
 * ColorBrewer's so that it does not look faded. Colour-blind safe. Index 2 is the class that contains 0.
 */
export const DIVERGING_PALETTE: readonly string[] = [
  '#e66101',
  '#fdb863',
  '#bfb59e',
  '#b2abd2',
  '#5e3c99',
];

/** Share of the values, smallest changes first, that fall into the neutral middle class. */
const NEUTRAL_SHARE = 0.2;

/**
 * Classes of a change metric, centred on 0: the middle class holds the smallest changes in either
 * direction (about a fifth of the areas, always including 0), and the falls and the rises beyond
 * it get two quantile classes each, in their own hues. The middle class runs from −M to M, the
 * rounded magnitude of its largest change, so it stays symmetric. Classes without areas are left
 * out, but every class keeps the colour of its place, so falls and rises never share a hue.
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
  const fallSplit = quantileBreaks(falls, 2).length === 2 ? quantileBoundaries(falls, 2) : [];
  const riseSplit = quantileBreaks(rises, 2).length === 2 ? quantileBoundaries(rises, 2) : [];
  // Every boundary is rounded with the same figures: the splits, and ±M when M is not 0.
  const middle = neutral > 0 ? [-neutral, neutral] : [];
  const rounded = roundBoundaries([...fallSplit, ...middle, ...riseSplit]);
  const f = fallSplit.length > 0 ? rounded[0] : undefined;
  const m = neutral > 0 ? (rounded[fallSplit.length + 1] ?? 0) : 0;
  const r = riseSplit.length > 0 ? rounded.at(-1) : undefined;

  const slots = [slot(undefined, f), slot(f, -m), slot(-m, m), slot(m, r), slot(r, undefined)].map(
    (s, p) => ({ ...s, colour: DIVERGING_PALETTE[p] ?? '' }),
  );
  const place = (v: number): number => {
    // With M = 0 the middle class is 0 alone.
    const fall = m > 0 ? v < -m : v < 0;
    const rise = m > 0 ? v >= m : v > 0;
    if (fall) return f !== undefined && v >= f ? 1 : f !== undefined ? 0 : 1;
    if (rise) return r !== undefined && v >= r ? 4 : 3;
    return 2;
  };
  return fill(
    values,
    ok,
    slots,
    place,
    (_, p) => DIVERGING_PALETTE[p] ?? '',
    (p) => p === 2,
  );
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
