// The panel's controls: "Näytä kartalla", the statistic that colours the map with its dwelling type
// and yearly or quarterly data; the menu that adds a condition; and the legend. The conditions in
// use are drawn by their own code (src/conditions/). Texts are inserted as text only.

import type { DataManifest } from '../core/data-manifest.ts';
import type { Level } from '../core/level.ts';
import { isMetricId } from '../core/map-metrics.ts';
import { colourMenu, conditionMenu, type MenuSection } from '../core/menu.ts';
import type { Selection, SelectionChange } from '../core/selection.ts';
import { t } from '../i18n/index.ts';
import { metricLabel } from '../map/format.ts';
import type { LegendModel } from '../map/legend.ts';
import { byId } from './dom.ts';
import { createStatFields, el } from './stat-fields.ts';

export interface ControlEvents {
  /** Another statistic, dwelling type or frequency was chosen for the map. */
  onColour(change: SelectionChange): void;
  /** A statistic or a distance layer was chosen from "Lisää ehto". */
  onAdd(id: string): void;
}

export interface Controls {
  /** Makes the menus for a level. */
  setLevel(manifest: DataManifest, level: Level): void;
  /** Shows the statistic that colours the map. */
  render(colour: Selection): void;
  /** Shows or hides the note that the chosen statistic could not be loaded. */
  showError(visible: boolean): void;
}

const option = (value: string, label: string): HTMLOptionElement => {
  const node = el('option', undefined, label);
  node.value = value;
  return node;
};

const groups = (sections: readonly MenuSection[]): HTMLOptGroupElement[] =>
  sections.map(({ heading, metrics, layers }) => {
    const group = el('optgroup');
    group.label = t(`heading.${heading}`);
    group.append(
      ...metrics.map((id) => option(id, metricLabel(id))),
      ...layers.map((id) => option(id, t(`${id}.switch`))),
    );
    return group;
  });

export function createControls(events: ControlEvents): Controls {
  const colour = byId<HTMLSelectElement>('colour-metric');
  const add = byId<HTMLSelectElement>('cond-add');
  const error = byId('colour-error');
  byId('colour-label').textContent = t('controls.metric');
  byId('cond-heading').textContent = t('conditions.heading');
  byId('cond-empty').textContent = t('conditions.empty');
  add.setAttribute('aria-label', t('conditions.addLabel'));
  error.textContent = t('controls.loadError');

  const fields = createStatFields('colour', (change) => events.onColour(change));
  byId('colour-fields').replaceWith(fields.root);
  let manifest: DataManifest | null = null;

  colour.addEventListener('change', () => {
    if (isMetricId(colour.value)) events.onColour({ metric: colour.value });
  });
  add.addEventListener('change', () => {
    const { value } = add;
    add.value = '';
    if (value) events.onAdd(value);
  });
  // An arrow key or a letter would choose an entry of a closed menu at once, and so add it while the
  // user is still looking for the right one: they open the menu instead.
  add.addEventListener('keydown', (e) => {
    const chooses = /^Arrow(Up|Down)$|^(Home|End|PageUp|PageDown)$|^[^\s]$/u.test(e.key);
    if (!chooses || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    try {
      add.showPicker();
    } catch {
      // Not available: Space, Enter or Alt and the down arrow open it.
    }
  });

  return {
    setLevel(next, level) {
      manifest = next;
      colour.replaceChildren(...groups(colourMenu(next)));
      add.replaceChildren(option('', t('conditions.add')), ...groups(conditionMenu(next, level)));
      byId('controls').hidden = false;
      byId('conditions').hidden = false;
    },
    render(selection) {
      if (!manifest) return;
      colour.value = selection.metric;
      fields.render(manifest, selection);
    },
    showError(visible) {
      error.hidden = !visible;
    },
  };
}

/** Shows the statistic's classes, and what fading and the outline mean while there are conditions. */
export function renderLegend(model: LegendModel): void {
  byId('legend-heading').textContent = model.title;
  const item = (label: string, kind: string, colour?: string): HTMLLIElement => {
    const li = el('li');
    const swatch = el('span', `swatch ${kind}`.trim());
    swatch.setAttribute('aria-hidden', 'true');
    if (colour) swatch.style.background = colour;
    li.append(swatch, el('span', undefined, label));
    return li;
  };
  byId('legend-classes').replaceChildren(
    ...model.classes.map((c) => item(c.label, '', c.colour)),
    item(model.noData, 'no-data'),
    ...(model.outside ? [item(model.outside, 'outside')] : []),
    ...(model.marks ?? []).map((m) => item(m.label, m.kind)),
  );
  const note = byId('legend-note');
  note.textContent = model.note ?? '';
  note.hidden = !model.note;
}
