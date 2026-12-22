// The table view of all postal code areas: a caption naming the selection, a filter field with a
// polite count, sortable column headers and one row per area. Loaded on demand when the table is
// first opened. Area data is inserted as text only.

import type { AreaIndex } from '../core/area-index.ts';
import {
  valueFilePath,
  type DataManifest,
  type ValueFile,
  type ZoneFile,
} from '../core/data-manifest.ts';
import { isMetricId, mapMetric, type MetricId } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { t, type MessageId } from '../i18n/index.ts';
import { formatNumber, metricLabel } from '../map/format.ts';
import { selectionTitle } from '../map/legend.ts';
import { loadValues } from '../app/data.ts';
import {
  filterRows,
  sortRows,
  tableRows,
  type SortDirection,
  type SortKey,
  type TableRow,
} from './rows.ts';

/** What the table shows: the level's areas and data, the map's selection and its loaded files. */
export interface TableState {
  index: AreaIndex;
  manifest: DataManifest;
  selection: Selection;
  values: ValueFile;
  zones: ZoneFile | null;
  preliminary: boolean;
}

export interface TableViewOptions {
  root: HTMLElement;
  onSelect: (code: string) => void;
  onClose: () => void;
  /** Receives the time of each render in milliseconds. */
  onRendered?: (ms: number) => void;
}

export interface TableView {
  /** Refills the table for a selection; the sort order and the filter are kept. */
  update(state: TableState): Promise<void>;
  /** Marks the row of the selected area, or none. */
  markSelected(code: string | null): void;
  /** Moves focus to the table's heading. */
  focus(): void;
}

/** Price metrics also show the number of transactions of the same dwelling type and period. */
const WITH_TRANSACTIONS: readonly MetricId[] = ['price_m2', 'price_change'];

/** Filtering waits this long after the last key press. */
const FILTER_DELAY_MS = 150;

interface Column {
  key: SortKey;
  label: string;
  numeric?: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className !== undefined) node.className = className;
  return node;
}

export function createTableView(options: TableViewOptions): TableView {
  const { root, onSelect, onClose, onRendered } = options;

  const close = el('button', t('table.close'), 'table-close');
  close.type = 'button';
  close.addEventListener('click', onClose);
  // The page's level-one heading while the table is shown, since it is then the page's content.
  const heading = el('h1', t('table.heading'));
  heading.id = 'table-heading';
  heading.tabIndex = -1;

  const filterLabel = el('label', t('table.filter'));
  filterLabel.htmlFor = 'table-filter';
  const filter = el('input');
  filter.id = 'table-filter';
  filter.type = 'search';
  filter.placeholder = t('table.filterHint');
  filter.autocomplete = 'off';
  filter.spellcheck = false;
  const count = el('p', undefined, 'table-count');
  count.setAttribute('aria-live', 'polite');
  count.setAttribute('aria-atomic', 'true');
  const tools = el('div', undefined, 'table-tools');
  tools.append(filterLabel, filter, count);

  const table = el('table');
  const caption = el('caption');
  const head = el('thead');
  const body = el('tbody');
  table.append(caption, head, body);
  const empty = el('p', t('table.empty'), 'table-empty');
  empty.hidden = true;
  const scroller = el('div', undefined, 'table-scroll');
  scroller.append(table, empty);

  root.replaceChildren(close, heading, tools, scroller);

  let state: TableState | null = null;
  let rows: TableRow[] = [];
  let columns: Column[] = [];
  let sortKey: SortKey = 'code';
  let direction: SortDirection = 'ascending';
  let selected: string | null = null;
  let byCode = new Map<string, HTMLTableRowElement>();
  let transactions: ValueFile | null = null;
  let transactionsPath: string | undefined;
  let seq = 0;

  // Municipalities have three-digit codes, and their name is the municipality.
  const isKunta = () => state?.index.codes[0]?.length === 3;

  function buildColumns(s: TableState): Column[] {
    const metric = mapMetric(s.selection.metric);
    const cols: Column[] = isKunta()
      ? [
          { key: 'code', label: t('table.kuntaCode') },
          { key: 'name', label: t('table.municipality') },
        ]
      : [
          { key: 'code', label: t('table.code') },
          { key: 'name', label: t('table.name') },
          { key: 'municipality', label: t('table.municipality') },
        ];
    if (s.zones) {
      const zone: MessageId = metric.group === 'rents' ? 'details.rentArea' : 'details.priceArea';
      cols.push({ key: 'zone', label: t(zone) });
    }
    cols.push({ key: 'value', label: metricLabel(s.selection.metric), numeric: true });
    if (transactions)
      cols.push({ key: 'transactions', label: t('table.transactions'), numeric: true });
    return cols;
  }

  function renderHead(): void {
    const tr = el('tr');
    for (const column of columns) {
      const th = el('th');
      th.scope = 'col';
      if (column.numeric) th.className = 'num';
      if (column.key === sortKey) th.setAttribute('aria-sort', direction);
      const button = el('button', column.label);
      button.type = 'button';
      const arrow = el(
        'span',
        column.key === sortKey ? (direction === 'ascending' ? '▲' : '▼') : '',
        'sort-mark',
      );
      arrow.setAttribute('aria-hidden', 'true');
      button.append(arrow);
      button.addEventListener('click', () => {
        if (sortKey === column.key) {
          direction = direction === 'ascending' ? 'descending' : 'ascending';
        } else {
          sortKey = column.key;
          direction = 'ascending';
        }
        render();
        head
          .querySelector<HTMLButtonElement>(`th:nth-child(${columns.indexOf(column) + 1}) button`)
          ?.focus();
      });
      th.append(button);
      tr.append(th);
    }
    head.replaceChildren(tr);
  }

  /** Builds the row elements of every area; sorting and filtering only reorder them. */
  function buildBody(): void {
    // One template row is cloned per area, which is faster than creating each cell.
    const template = el('tr');
    const th = el('th');
    th.scope = 'row';
    const button = el('button');
    button.type = 'button';
    th.append(button);
    const kunta = isKunta();
    template.append(th, el('td'));
    if (!kunta) template.append(el('td'));
    if (state?.zones) template.append(el('td'));
    template.append(el('td', undefined, 'num'));
    if (transactions) template.append(el('td', undefined, 'num'));

    byCode = new Map();
    for (const row of rows) {
      const tr = template.cloneNode(true) as HTMLTableRowElement;
      const cells = tr.children;
      const rowButton = cells[0]?.firstElementChild as HTMLButtonElement;
      rowButton.textContent = row.code;
      rowButton.dataset['code'] = row.code;
      rowButton.setAttribute(
        'aria-label',
        kunta
          ? t('table.selectKunta', { code: row.code, name: row.name })
          : t('table.select', { code: row.code, name: row.name, municipality: row.municipality }),
      );
      let c = 1;
      const next = () => cells[c++] as HTMLTableCellElement;
      next().textContent = row.name;
      if (!kunta) next().textContent = row.municipality;
      if (state?.zones) next().textContent = row.zoneName ?? '';
      const value = next();
      value.textContent = row.text;
      if (row.rank) value.classList.add('state');
      if (transactions) {
        const cell = next();
        cell.textContent = row.transactions?.text ?? '';
        if (row.transactions?.rank !== 0) cell.classList.add('state');
      }
      if (row.code === selected) {
        tr.setAttribute('aria-current', 'true');
        tr.classList.add('selected');
      }
      byCode.set(row.code, tr);
    }
  }

  /** Shows the rows in the chosen order and filter; `since` is when a rebuild started. */
  function render(since = performance.now()): void {
    if (!state) return;
    renderHead();
    const shown = sortRows(filterRows(rows, filter.value), sortKey, direction);
    const fragment = document.createDocumentFragment();
    for (const row of shown) {
      const tr = byCode.get(row.code);
      if (tr) fragment.append(tr);
    }
    body.replaceChildren(fragment);
    const text = t('table.count', {
      shown: formatNumber(shown.length),
      total: formatNumber(rows.length),
    });
    caption.textContent = `${selectionTitle(state.selection, state.preliminary)} – ${text}`;
    count.textContent = text;
    empty.hidden = shown.length > 0;
    onRendered?.(performance.now() - since);
  }

  function rebuild(): void {
    if (!state) return;
    const metric = mapMetric(state.selection.metric);
    const started = performance.now();
    columns = buildColumns(state);
    if (!columns.some((c) => c.key === sortKey)) {
      sortKey = 'code';
      direction = 'ascending';
    }
    filter.placeholder = t(isKunta() ? 'table.filterHintKunta' : 'table.filterHint');
    rows = tableRows({
      index: state.index,
      unit: metric.unit,
      values: state.values,
      transactions,
      zones: state.zones,
      zoneKind: metric.group === 'rents' ? 'rent' : 'price',
      preliminary: state.preliminary,
    });
    buildBody();
    render(started);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  filter.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(render, FILTER_DELAY_MS);
  });

  body.addEventListener('click', (e) => {
    const button = (e.target as Element).closest<HTMLButtonElement>('button[data-code]');
    const code = button?.dataset['code'];
    if (code) onSelect(code);
  });

  return {
    async update(next) {
      const mine = ++seq;
      // The Kunta level has no transaction counts.
      const path =
        WITH_TRANSACTIONS.includes(next.selection.metric) && isMetricId('transactions')
          ? valueFilePath(next.manifest, { ...next.selection, metric: 'transactions' })
          : undefined;
      // The transactions file loads before the table is filled, so it is built once. Without it
      // the column is left out.
      let file: ValueFile | null = path === transactionsPath ? transactions : null;
      if (path && path !== transactionsPath) {
        file = await loadValues(path, next.index.codes.length).catch(() => null);
      }
      if (mine !== seq) return; // a later selection won
      state = next;
      transactions = file;
      transactionsPath = file ? path : undefined;
      rebuild();
    },
    markSelected(code) {
      if (code === selected) return;
      const before = selected === null ? undefined : byCode.get(selected);
      before?.removeAttribute('aria-current');
      before?.classList.remove('selected');
      selected = code;
      const now = code === null ? undefined : byCode.get(code);
      now?.setAttribute('aria-current', 'true');
      now?.classList.add('selected');
    },
    focus() {
      heading.focus();
    },
  };
}
