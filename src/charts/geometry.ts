// Geometry of the area panel's charts: "nice" axis ticks, linear scales, line paths that break at
// every year without a value, bars, and the position of a series break. Pure, so it can be tested
// without a DOM. Nothing is interpolated: a year without a value starts a new line segment.

export interface Point {
  year: number;
  /** Drawn only when `ok`. */
  value: number | null;
  ok: boolean;
}

export interface Frame {
  width: number;
  height: number;
  /** Space for the axis labels. */
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const FRAME: Frame = { width: 320, height: 150, left: 44, right: 8, top: 10, bottom: 22 };

/** Axis ticks with a step of 1, 2, 2.5 or 5 × 10ⁿ that cover `min`–`max` in about `count` steps. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    return niceTicks(min - pad, max + pad, count);
  }
  const raw = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power >= raw) ?? 10) * power;
  const first = Math.floor(min / step) * step;
  const last = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  // Rounded to the step's precision, so 0.1 + 0.2 does not show as 0.30000000000000004.
  const digits = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  for (let v = first; v <= last + step / 2; v += step) ticks.push(Number(v.toFixed(digits)));
  return ticks;
}

/** A linear map from `[d0, d1]` to `[r0, r1]`. */
export function linear(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  const span = d1 - d0 || 1;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

export interface Layout {
  ticks: number[];
  /** The year range on the x axis. */
  years: [number, number];
  x: (year: number) => number;
  y: (value: number) => number;
}

/**
 * The scales of a chart of `points` in `frame`. The y axis starts at zero for bars (a bar's length
 * is its value) and at the ticks around the values for lines.
 */
export function layout(points: readonly Point[], kind: 'line' | 'bars', frame = FRAME): Layout {
  const values = points.filter((p) => p.ok && p.value !== null).map((p) => p.value as number);
  const years = points.map((p) => p.year);
  const from = Math.min(...years);
  const to = Math.max(...years);
  const low = kind === 'bars' ? Math.min(0, ...values) : Math.min(...values);
  const ticks = niceTicks(low, Math.max(...values));
  const t0 = ticks[0] ?? 0;
  const t1 = ticks.at(-1) ?? 1;
  // Bars are centred on their year, so the x axis leaves half a bar's room at each end.
  const half = kind === 'bars' ? 0.5 : 0;
  return {
    ticks,
    years: [from, to],
    x: linear(from - half, to + half, frame.left, frame.width - frame.right),
    y: linear(t0, t1, frame.height - frame.bottom, frame.top),
  };
}

/** Runs of consecutive drawable years; a year without a value ends a run. */
export function segments(points: readonly Point[]): Point[][] {
  const out: Point[][] = [];
  let run: Point[] = [];
  for (const p of points) {
    if (p.ok && p.value !== null) {
      run.push(p);
    } else if (run.length > 0) {
      out.push(run);
      run = [];
    }
  }
  if (run.length > 0) out.push(run);
  return out;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** The SVG path of a line chart: one `M … L …` subpath per run, so no line crosses a gap. */
export function linePath(points: readonly Point[], scale: Layout): string {
  return segments(points)
    .filter((run) => run.length > 1)
    .map((run) =>
      run
        .map((p, k) => `${k === 0 ? 'M' : 'L'}${r1(scale.x(p.year))} ${r1(scale.y(p.value ?? 0))}`)
        .join(' '),
    )
    .join(' ');
}

/** The points drawn as dots: every drawable year (a run of one year shows only its dot). */
export function dots(points: readonly Point[], scale: Layout): { x: number; y: number }[] {
  return points
    .filter((p) => p.ok && p.value !== null)
    .map((p) => ({ x: r1(scale.x(p.year)), y: r1(scale.y(p.value ?? 0)) }));
}

export interface Bar {
  year: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One bar per drawable year, from zero to its value. */
export function bars(points: readonly Point[], scale: Layout): Bar[] {
  const step = Math.abs(scale.x(1) - scale.x(0));
  const width = r1(Math.max(1, step * 0.7));
  const zero = scale.y(0);
  return points
    .filter((p) => p.ok && p.value !== null)
    .map((p) => {
      const top = scale.y(p.value ?? 0);
      return {
        year: p.year,
        x: r1(scale.x(p.year) - width / 2),
        y: r1(Math.min(top, zero)),
        width,
        height: r1(Math.abs(zero - top)),
      };
    });
}

/**
 * The x position of a series break at `year`: halfway between the year before and the break year,
 * or null when the break is outside the chart's years.
 */
export function breakX(year: number | undefined, scale: Layout): number | null {
  if (year === undefined) return null;
  const [from, to] = scale.years;
  if (year <= from || year > to) return null;
  return r1(scale.x(year - 0.5));
}

/** The first and last years with a value and the lowest and highest value, or null without any. */
export function extent(
  points: readonly Point[],
): { from: number; to: number; low: number; high: number } | null {
  const drawn = points.filter((p) => p.ok && p.value !== null);
  if (drawn.length === 0) return null;
  const values = drawn.map((p) => p.value as number);
  return {
    from: drawn[0]?.year ?? 0,
    to: drawn.at(-1)?.year ?? 0,
    low: Math.min(...values),
    high: Math.max(...values),
  };
}

/** Year labels for the x axis: every year when they fit, else every second or fifth. */
export function yearTicks(from: number, to: number, maxLabels = 6): number[] {
  const span = to - from;
  const step = [1, 2, 5, 10].find((s) => span / s + 1 <= maxLabels) ?? 10;
  const out: number[] = [];
  for (let y = Math.ceil(from / step) * step; y <= to; y += step) out.push(y);
  return out;
}
