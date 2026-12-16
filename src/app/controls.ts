// The metric, dwelling type and year selectors, and the legend. Texts are inserted as text only.

import type { DataManifest } from '../core/data-manifest.ts';
import {
  availableDwellingTypes,
  availableMetrics,
  availableYears,
  type Selection,
} from '../core/selection.ts';
import { isDwellingType, isMetricId, mapMetric, type MetricId } from '../core/map-metrics.ts';
import { t } from '../i18n/index.ts';
import { dwellingLabel, groupLabel, metricLabel } from '../map/format.ts';
import type { LegendModel } from '../map/legend.ts';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el as T;
}

function option(value: string, label: string): HTMLOptionElement {
  const el = document.createElement('option');
  el.value = value;
  el.textContent = label;
  return el;
}

function setOptions(select: HTMLSelectElement, options: [value: string, label: string][]): void {
  select.replaceChildren(...options.map(([value, label]) => option(value, label)));
}

/** The metric options in one labelled group per subject (prices, population, …). */
function setMetricOptions(select: HTMLSelectElement, metrics: readonly MetricId[]): void {
  const groups: HTMLOptGroupElement[] = [];
  for (const id of metrics) {
    const label = groupLabel(mapMetric(id).group);
    let group = groups.at(-1);
    if (group?.label !== label) {
      group = document.createElement('optgroup');
      group.label = label;
      groups.push(group);
    }
    group.append(option(id, metricLabel(id)));
  }
  select.replaceChildren(...groups);
}

export interface Controls {
  /** Shows the selection in the selectors. */
  render(selection: Selection): void;
  /** Shows or hides the note that a value file could not be loaded. */
  showError(visible: boolean): void;
}

export function createControls(
  manifest: DataManifest,
  onChange: (change: Partial<Selection>) => void,
): Controls {
  const form = byId<HTMLFormElement>('controls');
  const metric = byId<HTMLSelectElement>('metric');
  const dwelling = byId<HTMLSelectElement>('dwelling');
  const dwellingField = byId<HTMLElement>('dwelling-field');
  const year = byId<HTMLSelectElement>('year');
  const error = byId<HTMLElement>('controls-error');

  form.setAttribute('aria-label', t('controls.label'));
  for (const [id, text] of [
    ['metric', t('controls.metric')],
    ['dwelling', t('controls.dwellingType')],
    ['year', t('controls.year')],
  ] as const) {
    const label = form.querySelector(`label[for="${id}"]`);
    if (label) label.textContent = text;
  }
  error.textContent = t('controls.loadError');
  setMetricOptions(metric, availableMetrics(manifest));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
  });
  metric.addEventListener('change', () => {
    if (isMetricId(metric.value)) onChange({ metric: metric.value });
  });
  dwelling.addEventListener('change', () => {
    if (isDwellingType(dwelling.value)) onChange({ dwellingType: dwelling.value });
  });
  year.addEventListener('change', () => {
    onChange({ year: Number(year.value) });
  });
  form.hidden = false;

  return {
    render(selection) {
      metric.value = selection.metric;
      const types = availableDwellingTypes(manifest, selection.metric);
      dwellingField.hidden = types.length === 0;
      setOptions(
        dwelling,
        types.map((d) => [d, dwellingLabel(d)]),
      );
      if (types.length > 0) dwelling.value = selection.dwellingType;
      setOptions(
        year,
        availableYears(manifest, selection.metric, selection.dwellingType).map((y) => [
          String(y),
          String(y),
        ]),
      );
      year.value = String(selection.year);
    },
    showError(visible) {
      error.hidden = !visible;
    },
  };
}

export function renderLegend(model: LegendModel): void {
  const legend = byId<HTMLElement>('legend');
  byId<HTMLElement>('legend-heading').textContent = model.title;
  const item = (label: string, colour: string | null): HTMLLIElement => {
    const li = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = colour ? 'swatch' : 'swatch no-data';
    swatch.setAttribute('aria-hidden', 'true');
    if (colour) swatch.style.backgroundColor = colour;
    const text = document.createElement('span');
    text.textContent = label;
    li.append(swatch, text);
    return li;
  };
  byId<HTMLUListElement>('legend-classes').replaceChildren(
    ...model.classes.map((c) => item(c.label, c.colour)),
    item(model.noData, null),
  );
  byId<HTMLElement>('legend-source').textContent = model.source;
  legend.hidden = false;
}
