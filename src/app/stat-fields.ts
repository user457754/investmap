// The choices of one statistic besides its name: its dwelling type, its yearly or quarterly data,
// and its latest period as text. Used below "Näytä kartalla" and in each statistic condition.
// Texts are inserted as text only.

import type { DataManifest } from '../core/data-manifest.ts';
import { isDwellingType, isFrequency, type Frequency } from '../core/map-metrics.ts';
import {
  availableDwellingTypes,
  availableFrequencies,
  isPreliminary,
  type Selection,
  type SelectionChange,
} from '../core/selection.ts';
import { t } from '../i18n/index.ts';
import { dwellingLabel, formatPeriod } from '../map/format.ts';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface StatFields {
  root: HTMLElement;
  /** Shows a statistic's choices; `used` tells which of them are not available. */
  render(
    manifest: DataManifest,
    selection: Selection,
    used?: (change: SelectionChange) => boolean,
  ): void;
}

/** Makes the fields; their element ids start with `id`. */
export function createStatFields(
  id: string,
  onChange: (change: SelectionChange) => void,
): StatFields {
  const root = el('div', 'stat-fields');

  const dwellingField = el('div', 'field');
  const dwellingLabelText = el('label', undefined, t('controls.dwellingType'));
  const dwelling = el('select');
  dwelling.id = dwellingLabelText.htmlFor = `${id}-dwelling`;
  dwelling.addEventListener('change', () => {
    if (isDwellingType(dwelling.value)) onChange({ dwellingType: dwelling.value });
  });
  dwellingField.append(dwellingLabelText, dwelling);

  const frequency = el('fieldset', 'frequency');
  frequency.append(el('legend', undefined, t('controls.frequency')));
  const radios = (['year', 'quarter'] as const).map((value: Frequency) => {
    const label = el('label');
    const input = el('input');
    input.type = 'radio';
    input.name = `${id}-frequency`;
    input.value = value;
    input.addEventListener('change', () => {
      if (input.checked && isFrequency(input.value)) onChange({ frequency: input.value });
    });
    label.append(input, el('span', undefined, t(`controls.frequency.${value}`)));
    frequency.append(label);
    return input;
  });

  const period = el('p', 'note');
  period.id = `${id}-period`;
  const help = el('p', 'note');
  root.append(dwellingField, frequency, period, help);

  return {
    root,
    render(manifest, selection, used = () => false) {
      const now: Frequency = selection.period.length > 4 ? 'quarter' : 'year';
      const types = availableDwellingTypes(manifest, selection.metric, now);
      dwellingField.hidden = types.length === 0;
      dwelling.replaceChildren(
        ...types.map((type) => {
          const option = el('option', undefined, dwellingLabel(type));
          option.value = type;
          option.disabled = type !== selection.dwellingType && used({ dwellingType: type });
          return option;
        }),
      );
      if (types.length > 0) dwelling.value = selection.dwellingType;
      frequency.hidden = availableFrequencies(manifest, selection.metric).length < 2;
      radios.forEach((input) => {
        input.checked = input.value === now;
        input.disabled =
          !frequency.hidden && !input.checked && used({ frequency: input.value as Frequency });
      });
      period.textContent = t('controls.period', {
        period: formatPeriod(selection.period, isPreliminary(manifest, selection)),
      });
      // What the crime rate counts; the text loads with the Kunta level, as the statistic does.
      help.hidden = selection.metric !== 'crime_rate';
      help.textContent = help.hidden ? '' : t('help.crime');
    },
  };
}
