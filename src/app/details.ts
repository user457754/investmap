// The area panel's shell: shows the selected area and its value on the map at once, then loads the
// panel code and the area's figures and charts on demand. On narrow screens the panel is a bottom
// sheet with a button that expands it to all figures. Area data is inserted as text only.

import type { Area } from '../core/area-index.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import type { Selection } from '../core/selection.ts';
import { t } from '../i18n/index.ts';
import { announcement, detailsRows } from '../map/details-text.ts';

/** What the panel shows: the area, its value on the map, and the selection that value is of. */
export interface PanelView {
  area: Area;
  /** The value on the map, as label and value lines. */
  rows: [string, string][];
  selection: Selection;
}

export interface ShowOptions {
  /** Moves focus to the panel heading (a selection from search or the keyboard). */
  focus?: boolean;
  /** Where focus returns when the panel closes. */
  opener?: HTMLElement | null;
}

export interface DetailsPanel {
  /** Shows an area and announces it. */
  show(view: PanelView, options?: ShowOptions): void;
  /** Updates the open panel for a new selection without announcing it again. */
  update(view: PanelView): void;
  showUnknown(code: string): void;
  hide(): void;
  /** Collapses the bottom sheet on narrow screens. */
  collapse(): void;
}

export interface DetailsOptions {
  manifest: DataManifest;
  /** Called by the close button and Escape. */
  onClose: () => void;
  /** Called when the sheet is expanded, so that the folded controls can close. */
  onExpand?: () => void;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el as T;
}

type PanelModule = typeof import('../panel/panel.ts');
let panelModule: Promise<PanelModule> | null = null;

/** The panel code, loaded on the first selection; a failed load is retried next time. */
function loadPanel(): Promise<PanelModule> {
  panelModule ??= import('../panel/panel.ts').catch((e: unknown) => {
    panelModule = null;
    throw e;
  });
  return panelModule;
}

export function createDetailsPanel(options: DetailsOptions): DetailsPanel {
  const panel = byId<HTMLElement>('area-panel');
  const heading = byId<HTMLHeadingElement>('area-panel-heading');
  const list = byId<HTMLDListElement>('area-panel-list');
  const flags = byId<HTMLElement>('area-panel-flags');
  const body = byId<HTMLElement>('area-panel-body');
  const expand = byId<HTMLButtonElement>('area-panel-expand');
  const close = byId<HTMLButtonElement>('area-panel-close');
  const live = byId<HTMLElement>('announce');
  let opener: HTMLElement | null = null;
  let current: PanelView | null = null;
  let seq = 0;

  heading.textContent = t('details.heading');
  close.textContent = t('panel.close');
  const closeAndReturn = () => {
    const target = opener;
    options.onClose();
    if (target?.isConnected) target.focus();
  };
  close.addEventListener('click', closeAndReturn);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) closeAndReturn();
  });

  function setExpanded(expanded: boolean): void {
    // On narrow screens the expanded sheet reaches up to the folded controls bar.
    const controls = document.getElementById('panel');
    if (expanded && controls) {
      const top = Math.ceil(controls.getBoundingClientRect().bottom) + 4;
      panel.style.setProperty('--sheet-top', `${top}px`);
    }
    panel.classList.toggle('expanded', expanded);
    expand.setAttribute('aria-expanded', String(expanded));
    expand.textContent = t(expanded ? 'panel.collapse' : 'panel.expand');
  }
  setExpanded(false);
  expand.addEventListener('click', () => {
    const expanded = !panel.classList.contains('expanded');
    setExpanded(expanded);
    if (expanded) options.onExpand?.();
  });

  function header(rows: [string, string][]): void {
    const items = rows.flatMap(([label, value]) => {
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      return [dt, dd];
    });
    list.replaceChildren(...items);
    panel.hidden = false;
  }

  function status(text: string, error = false): void {
    const p = document.createElement('p');
    p.className = error ? 'panel-status panel-error' : 'panel-status';
    p.textContent = text;
    body.replaceChildren(p);
  }

  /** Renders the figures and charts of the current view once the panel code is here. */
  function renderBody(view: PanelView): void {
    const mine = ++seq;
    flags.replaceChildren();
    loadPanel()
      .then((m) => {
        if (mine !== seq) return;
        return m.renderPanel({ body, flags }, view, options.manifest, () => mine === seq);
      })
      .catch(() => {
        if (mine === seq) status(t('panel.error'), true);
      });
  }

  function show(view: PanelView, announce: boolean): void {
    const changed = current?.area.code !== view.area.code;
    current = view;
    header([...detailsRows(view.area), ...view.rows]);
    if (changed || !body.firstChild) status(t('panel.loading'));
    if (announce) live.textContent = announcement(view.area);
    renderBody(view);
  }

  return {
    show(view, { focus = false, opener: from = null } = {}) {
      opener = from;
      show(view, true);
      if (focus) heading.focus();
    },
    update(view) {
      if (!panel.hidden && current) show(view, false);
    },
    showUnknown(code) {
      seq++;
      current = null;
      header([[t('details.postalCode'), code]]);
      flags.replaceChildren();
      body.replaceChildren();
      live.textContent = t('details.unknown', { code });
    },
    hide() {
      seq++;
      current = null;
      panel.hidden = true;
      list.replaceChildren();
      flags.replaceChildren();
      body.replaceChildren();
      live.textContent = '';
    },
    collapse() {
      setExpanded(false);
    },
  };
}
