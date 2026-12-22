// The statistic groups (Asuntokaupat, Vuokrat, …), one per metric group that has data, made from
// the page's `stat-group` template: a tick box, and while ticked the group's statistic, dwelling
// type, yearly or quarterly choice, its latest period and its range. The range itself is drawn by
// its own code, loaded when first needed (see main.ts). And the legend. Texts are inserted as
// text only.

import type { DataManifest } from '../core/data-manifest.ts';
import { groupOf, type StatChoice } from '../core/filters.ts';
import {
  METRIC_GROUPS,
  isDwellingType,
  isFrequency,
  isMetricId,
  mapMetric,
  type MetricGroup,
} from '../core/map-metrics.ts';
import {
  availableDwellingTypes,
  availableFrequencies,
  availableMetrics,
  isPreliminary,
  type SelectionChange,
} from '../core/selection.ts';
import { t, type MessageId } from '../i18n/index.ts';
import { dwellingLabel, formatPeriod, groupLabel, metricLabel } from '../map/format.ts';
import type { LegendModel } from '../map/legend.ts';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el as T;
}

/** The first element in `root` that matches `selector`, which the template guarantees. */
const part = <T extends HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector(selector) as T;

function setOptions(select: HTMLSelectElement, options: [value: string, label: string][]): void {
  select.replaceChildren(
    ...options.map(([value, label]) => {
      const el = document.createElement('option');
      el.value = value;
      el.textContent = label;
      return el;
    }),
  );
}

export interface ControlEvents {
  /** A group was ticked or unticked; done once the change is applied. */
  onTick(group: MetricGroup, on: boolean): Promise<void>;
  /** The statistic, dwelling type or frequency of a ticked group changed. */
  onChange(group: MetricGroup, change: SelectionChange): Promise<void>;
}

export interface Controls {
  /** Shows the ticked statistics. */
  render(choices: readonly StatChoice[]): void;
  /** The element a ticked group's range is drawn into. */
  rangeHost: (group: MetricGroup) => HTMLElement | undefined;
  /** Shows or hides a group's note that its values could not be loaded. */
  showError(group: MetricGroup, visible: boolean): void;
  /** Makes the groups again for another level's manifest. */
  setManifest(manifest: DataManifest): void;
}

export function createControls(initial: DataManifest, events: ControlEvents): Controls {
  const form = byId<HTMLFormElement>('controls');
  const template = byId<HTMLTemplateElement>('stat-group');
  form.setAttribute('aria-label', t('controls.label'));
  form.addEventListener('submit', (e) => e.preventDefault());
  let manifest = initial;
  const groups = new Map<MetricGroup, HTMLElement>();

  /** A group for each of the manifest's metric groups of the shown level that has data. */
  function build(): void {
    for (const section of groups.values()) section.remove();
    groups.clear();
    const metrics = availableMetrics(manifest);
    for (const group of METRIC_GROUPS) {
      const own = metrics.filter((m) => mapMetric(m).group === group);
      const section = template.content.firstElementChild?.cloneNode(true) as
        HTMLElement | undefined;
      if (!section || own.length === 0) continue;
      const id = `g-${group}`;
      // Each element marked `data-id` gets its id with the group as the prefix; `data-for` labels.
      for (const el of section.querySelectorAll<HTMLElement>('[data-id]'))
        el.id = id + el.dataset.id;
      for (const el of section.querySelectorAll<HTMLLabelElement>('[data-for]')) {
        el.htmlFor = id + el.dataset.for;
      }
      // Each element marked `data-t` gets the text of that message.
      for (const el of section.querySelectorAll<HTMLElement>('[data-t]')) {
        el.textContent = t(el.dataset.t as MessageId);
      }
      const tick = part<HTMLInputElement>(section, 'input');
      part(section, 'label').textContent = groupLabel(group);
      const metric = part<HTMLSelectElement>(section, `#${id}-metric`);
      setOptions(
        metric,
        own.map((m) => [m, metricLabel(m)]),
      );
      for (const input of part(section, '.sgroup-frequency').querySelectorAll('input')) {
        input.name = `${id}-frequency`;
        input.addEventListener('change', () => {
          if (input.checked && isFrequency(input.value)) {
            void events.onChange(group, { frequency: input.value });
          }
        });
      }
      tick.addEventListener('change', () => void events.onTick(group, tick.checked));
      metric.addEventListener('change', () => {
        if (isMetricId(metric.value)) void events.onChange(group, { metric: metric.value });
      });
      const dwelling = part<HTMLSelectElement>(section, `#${id}-dwelling`);
      dwelling.addEventListener('change', () => {
        if (isDwellingType(dwelling.value))
          void events.onChange(group, { dwellingType: dwelling.value });
      });
      form.append(section);
      groups.set(group, section);
    }
  }
  build();
  form.hidden = false;

  return {
    render(choices) {
      for (const [group, section] of groups) {
        const choice = choices.find((c) => groupOf(c) === group);
        part<HTMLInputElement>(section, 'input').checked = choice !== undefined;
        part(section, '.sgroup-body').hidden = choice === undefined;
        if (!choice) continue;
        const { selection } = choice;
        const frequency = selection.period.length > 4 ? 'quarter' : 'year';
        part<HTMLSelectElement>(section, 'select').value = selection.metric;
        const types = availableDwellingTypes(manifest, selection.metric, frequency);
        const dwelling = part<HTMLSelectElement>(section, `#g-${group}-dwelling`);
        setOptions(
          dwelling,
          types.map((d) => [d, dwellingLabel(d)]),
        );
        (dwelling.parentElement as HTMLElement).hidden = types.length === 0;
        if (types.length > 0) dwelling.value = selection.dwellingType;
        const frequencies = part(section, '.sgroup-frequency');
        frequencies.hidden = availableFrequencies(manifest, selection.metric).length < 2;
        for (const input of frequencies.querySelectorAll('input')) {
          input.checked = input.value === frequency;
        }
        part(section, '.sgroup-period').textContent = t('controls.period', {
          period: formatPeriod(selection.period, isPreliminary(manifest, selection)),
        });
      }
    },
    rangeHost: (group) =>
      groups.get(group)?.querySelector<HTMLElement>('.sgroup-range') ?? undefined,
    setManifest(next) {
      manifest = next;
      build();
    },
    showError(group, visible) {
      const error = groups.get(group)?.querySelector<HTMLElement>('.sgroup-error');
      if (error) error.hidden = !visible;
    },
  };
}

export function renderLegend(model: LegendModel | null): void {
  const legend = byId<HTMLElement>('legend');
  legend.hidden = model === null;
  if (!model) return;
  byId<HTMLElement>('legend-heading').textContent = model.title;
  /** A class with its colour, or the no-data or outside entry with its own swatch style. */
  const item = (label: string, colour: string | null): HTMLLIElement => {
    const li = document.createElement('li');
    const swatch = document.createElement('span');
    const special = colour === null ? 'no-data' : colour === 'outside' ? 'outside' : null;
    swatch.className = special ? `swatch ${special}` : 'swatch';
    swatch.setAttribute('aria-hidden', 'true');
    if (!special && colour) swatch.style.background = colour;
    const text = document.createElement('span');
    text.textContent = label;
    li.append(swatch, text);
    return li;
  };
  byId<HTMLUListElement>('legend-classes').replaceChildren(
    ...model.classes.map((c) => item(c.label, c.colour)),
    item(model.noData, null),
    ...(model.outside ? [item(model.outside, 'outside')] : []),
  );
  const note = byId<HTMLElement>('legend-note');
  note.textContent = model.note ?? '';
  note.hidden = !model.note;
  byId<HTMLElement>('legend-source').textContent = model.source;
}
