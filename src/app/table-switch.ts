// The "Taulukko" button and the switch between the map and the table view. The table's code is
// loaded on the first open; while it loads the button reports that it is busy, and a failed load
// shows an error beside the button and keeps the map. The map stays alive while the table is
// shown, so returning to it keeps its position.

import type { AreaIndex } from '../core/area-index.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import { t } from '../i18n/index.ts';
import type { TableState, TableView } from '../table/view.ts';

export interface TableSwitchOptions {
  manifest: DataManifest;
  index: AreaIndex;
  /** The map's container, hidden while the table is shown. */
  map: HTMLElement;
  /** Called after the map is shown again, so that it can measure its size. */
  onMapShown: () => void;
  /** The current selection and its files. */
  state: () => TableState;
  /** The selected area, or null. */
  selected: () => string | null;
  /** Selects an area as a tap on the map does. */
  onSelect: (code: string) => void;
  /** Called after the table is opened or closed. */
  onToggle: () => void;
  /** Folds the controls on narrow screens. */
  foldControls: () => void;
  /** Receives the time of each table render in milliseconds. */
  onRendered?: (ms: number) => void;
}

export interface TableSwitch {
  isOpen(): boolean;
  open(options?: { focus?: boolean }): Promise<void>;
  close(options?: { focus?: boolean }): void;
  /** Refills an open table after a selection change. */
  update(): void;
  markSelected(code: string | null): void;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el as T;
}

export function createTableSwitch(options: TableSwitchOptions): TableSwitch {
  const button = byId<HTMLButtonElement>('table-open');
  const error = byId<HTMLElement>('table-error');
  const root = byId<HTMLElement>('table-view');
  const panel = byId<HTMLElement>('panel');
  const main = root.parentElement;
  const toggle = document.getElementById('controls-toggle');
  button.textContent = t('table.open');

  let view: TableView | null = null;
  let open = false;
  let opening = false;
  let loading: Promise<TableView | null> | null = null;

  // The table starts below the panel on narrow screens; the folded panel's height is measured.
  new ResizeObserver(() => {
    if (!panel.classList.contains('open')) {
      main?.style.setProperty('--panel-bottom', `${panel.offsetTop + panel.offsetHeight}px`);
    }
  }).observe(panel);

  function load(): Promise<TableView | null> {
    loading ??= import('../table/view.ts')
      .then(({ createTableView }) =>
        createTableView({
          root,
          manifest: options.manifest,
          index: options.index,
          onSelect: options.onSelect,
          onClose: () => {
            close();
          },
          ...(options.onRendered ? { onRendered: options.onRendered } : {}),
        }),
      )
      .catch(() => {
        loading = null;
        return null;
      });
    return loading;
  }

  async function openTable({ focus = true } = {}): Promise<void> {
    if (open || opening) return;
    opening = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = t('table.loading');
    const loaded = await load();
    if (loaded) await loaded.update(options.state());
    opening = false;
    button.removeAttribute('aria-busy');
    button.textContent = t('table.open');
    if (!loaded) {
      error.textContent = t('table.loadError');
      error.hidden = false;
      return;
    }
    error.hidden = true;
    view = loaded;
    view.markSelected(options.selected());
    open = true;
    options.foldControls();
    options.map.hidden = true;
    root.hidden = false;
    if (focus) view.focus();
    options.onToggle();
  }

  function close({ focus = true } = {}): void {
    if (!open) return;
    open = false;
    root.hidden = true;
    options.map.hidden = false;
    options.onMapShown();
    // On narrow screens the button is in the folded controls; focus goes to their toggle then.
    if (focus) (button.checkVisibility() ? button : (toggle ?? button)).focus();
    options.onToggle();
  }

  button.addEventListener('click', () => {
    void openTable();
  });

  return {
    isOpen: () => open,
    open: openTable,
    close,
    update() {
      if (open) void view?.update(options.state());
    },
    markSelected(code) {
      view?.markSelected(code);
    },
  };
}
