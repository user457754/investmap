// The list of conditions in use. Each is a card: closed it is one line with its name, its limit and
// a button that removes it; open it also shows its controls, the choices and range of a statistic or
// the distance and list of places of a distance layer. One card is open at a time. Texts are
// inserted as text only.

import { createStatFields, el, type StatFields } from '../app/stat-fields.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import { DISTANCE_LAYERS, type LayerDistances } from '../core/distance-layers.ts';
import { changeChoice, newCondition } from '../core/filter-edits.ts';
import { statKey, type StatChoice } from '../core/filters.ts';
import { hasDwellingTypes, isMetricId, mapMetric } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { drawRange } from '../filters/range.ts';
import type { StatData } from '../filters/values.ts';
import { tf } from '../i18n/fi-filters.ts';
import { t } from '../i18n/index.ts';
import { dwellingLabel, metricLabel } from '../map/format.ts';
import { limitText, placeText, rangeText } from './conditions.ts';

export interface CardsState {
  /** The shown level's manifest. */
  manifest: DataManifest;
  /** The statistic on the map, whose dwelling type a new condition of the same one takes. */
  colour: Selection;
  conditions: readonly StatChoice[];
  layers: LayerDistances;
  /** The loaded values by `statKey`. */
  data: ReadonlyMap<string, StatData>;
  /** The statistics whose values could not be loaded. */
  failed: ReadonlySet<string>;
}

export interface CardsOptions {
  /** The `ul` the cards go in, and the menu that adds one. */
  list: HTMLElement;
  menu: HTMLSelectElement;
  /** The element with a distance layer's controls. */
  controls: (id: string) => HTMLElement;
  /** Another dwelling type or frequency was chosen for the condition `key`. */
  onReplace: (key: string, next: StatChoice) => void;
  onLimits: (key: string, min: number | undefined, max: number | undefined) => void;
  /** A handle was let go, or a number field left. */
  onCommit: () => void;
  onRemove: (key: string) => void;
  /** A card was opened: values that failed to load are tried again. */
  onOpen: (key: string) => void;
}

export interface Cards {
  render(state: CardsState): void;
  /** Whether a distance layer is loading. */
  busy(id: string, on: boolean): void;
  /** Opens the card `key`, or closes the open one with null; `focus` moves focus to the card. */
  open(key: string | null, options?: { focus?: boolean }): void;
}

interface Card {
  key: string;
  root: HTMLLIElement;
  toggle: HTMLButtonElement;
  name: HTMLElement;
  limit: HTMLElement;
  remove: HTMLButtonElement;
  body: HTMLElement;
  busy: HTMLElement;
  error: HTMLElement;
  /** A statistic's controls. */
  fields?: StatFields;
  range?: HTMLElement;
}

/** The condition's statistic, e.g. "Neliöhinta, rivitalot, neljännesvuosittain". */
export function statName({ metric, dwellingType, period }: Selection): string {
  const name = hasDwellingTypes(mapMetric(metric))
    ? `${metricLabel(metric)}, ${dwellingLabel(dwellingType).toLocaleLowerCase('fi')}`
    : metricLabel(metric);
  return period.length > 4 ? tf('conditions.quarterly', { name }) : name;
}

export function createCards(options: CardsOptions): Cards {
  const { list, menu } = options;
  const cards = new Map<string, Card>();
  const loading = new Set<string>();
  let state: CardsState | null = null;
  let opened: string | null = null;
  let made = 0;

  const choiceOf = (key: string) => state?.conditions.find((c) => statKey(c.selection) === key);
  /** The keys in list order: the statistics as they were added, then the distances. */
  const keys = ({ conditions, layers }: CardsState): string[] => [
    ...conditions.map((c) => statKey(c.selection)),
    ...DISTANCE_LAYERS.filter(({ id }) => layers[id] !== undefined).map(({ id }) => id),
  ];

  function make(key: string, stat: boolean): Card {
    const id = `c${++made}`;
    const root = el('li', 'card');
    const head = el('div', 'card-head');
    const toggle = el('button', 'card-toggle');
    toggle.type = 'button';
    const name = el('span', 'card-name');
    const limit = el('span', 'card-limit');
    toggle.append(name, ' ', limit);
    const remove = el('button', 'card-remove', '×');
    remove.type = 'button';
    head.append(toggle, remove);
    const body = el('div', 'card-body');
    body.id = `${id}-body`;
    toggle.setAttribute('aria-controls', body.id);
    const busy = el('p', 'note');
    busy.setAttribute('role', 'status');
    const error = el('p', 'error');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    root.append(head, body, busy, error);
    const card: Card = { key, root, toggle, name, limit, remove, body, busy, error };

    if (stat) {
      card.fields = createStatFields(id, (change) => {
        const choice = choiceOf(card.key);
        const next = state && choice && changeChoice(state.manifest, choice, change);
        if (!next) return;
        // The card stays the same one under the key of its new statistic.
        const old = card.key;
        cards.delete(old);
        card.key = statKey(next.selection);
        cards.set(card.key, card);
        if (opened === old) opened = card.key;
        options.onReplace(old, next);
      });
      card.range = el('div', 'range');
      card.range.id = `${id}-range`;
      body.append(card.fields.root, card.range);
    } else body.append(options.controls(key));

    toggle.addEventListener('click', () => open(opened === card.key ? null : card.key));
    remove.addEventListener('click', () => {
      const order = state ? keys(state) : [];
      const at = order.indexOf(card.key);
      const next = order[at + 1] ?? order[at - 1];
      options.onRemove(card.key);
      // Focus goes on to the next condition, or to the menu after the last one.
      (next === undefined ? menu : (cards.get(next)?.toggle ?? menu)).focus();
    });
    return card;
  }

  function showBusy(card: Card, busy: boolean): void {
    card.busy.textContent = busy ? tf('conditions.loading') : '';
    if (busy) card.root.setAttribute('aria-busy', 'true');
    else card.root.removeAttribute('aria-busy');
  }

  function fill(card: Card, now: CardsState): void {
    const choice = choiceOf(card.key);
    const isOpen = opened === card.key;
    const name = choice ? statName(choice.selection) : placeText(card.key);
    card.root.dataset.key = card.key;
    card.name.textContent = name;
    card.limit.textContent = choice ? rangeText(choice) : limitText(now.layers[card.key] ?? 0);
    card.toggle.setAttribute('aria-expanded', String(isOpen));
    card.remove.setAttribute('aria-label', tf('conditions.remove', { name }));
    card.body.hidden = !isOpen;
    const failed = now.failed.has(card.key);
    showBusy(card, choice ? !failed && !now.data.has(card.key) : loading.has(card.key));
    if (card.error.hidden === failed) {
      card.error.hidden = !failed;
      card.error.textContent = failed ? t('controls.loadError') : '';
    }
    if (!isOpen || !choice || !card.fields || !card.range) return;
    card.fields.render(now.manifest, choice.selection, (change) => {
      const other = changeChoice(now.manifest, choice, change);
      return !other || choiceOf(statKey(other.selection)) !== undefined;
    });
    const data = now.data.get(card.key);
    card.range.hidden = !data;
    if (data) {
      drawRange(card.range, {
        choice,
        ...data,
        onInput: (min, max) => options.onLimits(card.key, min, max),
        onCommit: options.onCommit,
      });
    }
  }

  function render(now: CardsState): void {
    state = now;
    const order = keys(now);
    for (const [key, card] of cards) {
      if (order.includes(key)) continue;
      card.root.remove();
      cards.delete(key);
      if (opened === key) opened = null;
    }
    order.forEach((key, i) => {
      let card = cards.get(key);
      if (!card) {
        card = make(key, choiceOf(key) !== undefined);
        cards.set(key, card);
      }
      // Moved only when it is not in its place: moving an element drops the focus inside it.
      if (list.children[i] !== card.root) list.insertBefore(card.root, list.children[i] ?? null);
      fill(card, now);
    });
    // An entry of the menu that is fully in use cannot be added again.
    for (const option of menu.options) {
      const { value } = option;
      option.disabled = isMetricId(value)
        ? !newCondition(now.manifest, value, now.colour, now.conditions)
        : now.layers[value] !== undefined;
    }
  }

  function open(key: string | null, { focus = false } = {}): void {
    opened = key;
    if (state) for (const card of cards.values()) fill(card, state);
    if (key === null) return;
    options.onOpen(key);
    const card = cards.get(key);
    if (focus) card?.toggle.focus();
    card?.root.scrollIntoView({ block: 'nearest' });
  }

  return {
    render,
    open,
    busy(id, on) {
      if (on) loading.add(id);
      else loading.delete(id);
      const card = cards.get(id);
      if (card) showBusy(card, on);
    },
  };
}
