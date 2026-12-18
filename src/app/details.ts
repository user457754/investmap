// The details panel of the selected area. Area data is inserted as text only.

import type { Area } from '../core/area-index.ts';
import { t } from '../i18n/index.ts';
import { announcement, detailsRows } from '../map/details-text.ts';

export interface DetailsPanel {
  /** Shows the area with extra lines (the selected metric's value) and announces the area. */
  show(area: Area, extra: [string, string][]): void;
  /** Replaces the rows of the open details without announcing them again. */
  update(area: Area, extra: [string, string][]): void;
  showUnknown(code: string): void;
  hide(): void;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el as T;
}

export function createDetailsPanel(onClose: () => void): DetailsPanel {
  const panel = byId<HTMLElement>('details');
  const heading = byId<HTMLHeadingElement>('details-heading');
  const list = byId<HTMLDListElement>('details-list');
  const close = byId<HTMLButtonElement>('details-close');
  const live = byId<HTMLElement>('announce');

  heading.textContent = t('details.heading');
  close.textContent = t('details.close');
  close.addEventListener('click', onClose);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) onClose();
  });

  function render(rows: [string, string][], spoken: string | null): void {
    const items = rows.flatMap(([label, value]) => {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      return [dt, dd];
    });
    list.replaceChildren(...items);
    panel.hidden = false;
    if (spoken !== null) live.textContent = spoken;
  }

  return {
    show(area, extra) {
      render([...detailsRows(area), ...extra], announcement(area));
    },
    update(area, extra) {
      render([...detailsRows(area), ...extra], null);
    },
    showUnknown(code) {
      const text = t('details.unknown', { code });
      render([[t('details.postalCode'), code]], text);
    },
    hide() {
      panel.hidden = true;
      list.replaceChildren();
      live.textContent = '';
    },
  };
}
