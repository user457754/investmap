// A ticked statistic's range: two handles over one track, from the lowest to the highest value
// in its period, a number field for each end, and how many areas are within it. Both handles at
// the ends mean no range. Loaded when the first group is drawn; texts are inserted as text only.

import { groupOf, type StatChoice } from '../core/filters.ts';

// The controls' changes of the ticked statistics load with this code, the first that is needed
// once something changes.
export { changeChoice, firstChoice } from '../core/filter-edits.ts';
import { mapMetric, type MetricGroup } from '../core/map-metrics.ts';
import { tf } from '../i18n/fi-filters.ts';
import { formatNumber, formatValue, unitText } from '../map/format.ts';
import { countWithin, extent, niceStep, parseFinnish, type StatData } from './values.ts';

export interface RangeOptions extends StatData {
  choice: StatChoice;
  /** Called while a handle or a number field changes, with the new ends (undefined: open). */
  onInput(min: number | undefined, max: number | undefined): void;
  /** Called when a handle is let go or a number field is left. */
  onCommit(): void;
}

interface Drawn {
  /** The statistic the range was made for: a new one makes the range again. */
  key: string;
  set(options: RangeOptions): void;
}

const drawn = new WeakMap<HTMLElement, Drawn>();
const ANNOUNCE_MS = 500;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/**
 * Draws the range of every ticked statistic whose values are loaded into its group's host, or
 * updates the one already there. `onInput` gets the group and the new ends; `onCommit` is called
 * when a handle is let go or a number field is left.
 */
export function drawRanges(
  choices: readonly StatChoice[],
  data: ReadonlyMap<MetricGroup, StatData>,
  hostOf: (group: MetricGroup) => HTMLElement | undefined,
  onInput: (group: MetricGroup, min: number | undefined, max: number | undefined) => void,
  onCommit: () => void,
): void {
  for (const choice of choices) {
    const group = groupOf(choice);
    const host = hostOf(group);
    const d = data.get(group);
    if (!host || !d) continue;
    drawRange(host, { choice, ...d, onInput: (min, max) => onInput(group, min, max), onCommit });
  }
}

/** Draws the range into `host`, or updates the one already there. */
export function drawRange(host: HTMLElement, options: RangeOptions): void {
  const { selection } = options.choice;
  const key = `${selection.metric}.${selection.dwellingType}.${selection.period}`;
  let current = drawn.get(host);
  if (current?.key !== key) {
    current = makeRange(host, options, key);
    drawn.set(host, current);
  }
  current.set(options);
}

function makeRange(host: HTMLElement, first: RangeOptions, key: string): Drawn {
  const unit = mapMetric(first.choice.selection.metric).unit;
  const { lo: low, hi: high, total } = extent(first);
  const step = unit === 'year' ? 1 : niceStep(low, high);
  const lo = Math.floor(low / step) * step;
  const hi = Math.max(lo + step, Math.ceil(high / step) * step);
  const id = host.id;
  let options = first;

  const track = el('div', 'srange-track');
  const fields = el('div', 'srange-fields');
  const handles = (['lower', 'upper'] as const).map((end) => {
    const input = el('input');
    input.type = 'range';
    input.id = `${id}-${end}`;
    input.min = String(lo);
    input.max = String(hi);
    input.step = String(step);
    input.setAttribute('aria-label', tf(`filters.${end}`));
    track.append(input);
    return input;
  });
  const numbers = (['min', 'max'] as const).map((end) => {
    const label = el('label');
    const text = el('span');
    text.textContent = `${tf(`filters.${end}`)}, ${unitText(unit)}`;
    const input = el('input');
    // Text rather than a number field, so the value can be shown in Finnish format (2 500,5).
    input.type = 'text';
    input.autocomplete = 'off';
    // No intrinsic width, so the two fields share the group's width.
    input.size = 1;
    input.id = `${id}-${end}`;
    input.inputMode = 'decimal';
    label.append(text, input);
    fields.append(label);
    return input;
  });
  const [lower, upper] = handles as [HTMLInputElement, HTMLInputElement];
  const [minField, maxField] = numbers as [HTMLInputElement, HTMLInputElement];
  const count = el('p', 'srange-count');
  const live = el('p', 'visually-hidden');
  live.setAttribute('aria-live', 'polite');
  host.replaceChildren(track, fields, count, live);

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The ends as limits: an end at the extreme is open. */
  const limits = (): [number | undefined, number | undefined] => {
    const a = Number(lower.value);
    const b = Number(upper.value);
    return [a <= lo ? undefined : a, b >= hi ? undefined : b];
  };
  const show = (min: number | undefined, max: number | undefined, announce: boolean) => {
    lower.value = String(min ?? lo);
    upper.value = String(max ?? hi);
    lower.setAttribute('aria-valuetext', formatValue(min ?? lo, unit));
    upper.setAttribute('aria-valuetext', formatValue(max ?? hi, unit));
    const shown = (v: number | undefined) => (v === undefined ? '' : formatNumber(v, unit));
    if (document.activeElement !== minField) minField.value = shown(min);
    if (document.activeElement !== maxField) maxField.value = shown(max);
    minField.placeholder = formatNumber(lo, unit);
    maxField.placeholder = formatNumber(hi, unit);
    const n = { count: formatNumber(countWithin(options, min, max)), total: formatNumber(total) };
    count.textContent = tf('filters.count', n);
    // Only a change by the user restarts the announcement; the redraw that follows it must not
    // cancel it.
    if (announce) {
      clearTimeout(timer);
      timer = setTimeout(() => (live.textContent = tf('filters.countAnnounce', n)), ANNOUNCE_MS);
    }
  };
  const changed = () => {
    const [min, max] = limits();
    show(min, max, true);
    options.onInput(min, max);
  };

  lower.addEventListener('input', () => {
    if (Number(lower.value) > Number(upper.value)) lower.value = upper.value;
    changed();
  });
  upper.addEventListener('input', () => {
    if (Number(upper.value) < Number(lower.value)) upper.value = lower.value;
    changed();
  });
  for (const handle of handles) handle.addEventListener('change', () => options.onCommit());
  const typed = (field: HTMLInputElement, handle: HTMLInputElement, open: number) => {
    field.addEventListener('change', () => {
      const v = field.value.trim() === '' ? open : parseFinnish(field.value);
      if (!Number.isFinite(v)) return;
      handle.value = String(v);
      const [min, max] = limits();
      // A typed value need not be a step of the handles: it is kept as typed.
      const exact = (end: number | undefined, at: number) => (end === undefined ? end : at);
      const a = handle === lower ? exact(min, v) : min;
      const b = handle === upper ? exact(max, v) : max;
      show(a, b, true);
      options.onInput(a, b);
      options.onCommit();
    });
  };
  typed(minField, lower, lo);
  typed(maxField, upper, hi);

  return {
    key,
    set(next) {
      options = next;
      show(next.choice.min, next.choice.max, false);
    },
  };
}
