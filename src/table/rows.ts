// The rows of the table view: one per postal code area with the selected metric's value and its
// state as text, sorting and text filtering. Pure, so the rules can be tested without a DOM.

import type { AreaIndex } from '../core/area-index.ts';
import { STATE_COARSE, STATE_OK } from '../core/classify.ts';
import type { ValueFile, ZoneFile } from '../core/data-manifest.ts';
import type { Unit } from '../core/map-metrics.ts';
import { t } from '../i18n/index.ts';
import { valueText, type QuarterlyContext } from '../map/legend.ts';
import { fold } from '../search/fold.ts';

/** One cell with a number: the number for sorting (null without one) and its text. */
export interface ValueCell {
  value: number | null;
  /** 1 for a cell without a number (missing, not published, outside), which always sorts last. */
  rank: 0 | 1;
  text: string;
}

export interface TableRow extends ValueCell {
  code: string;
  name: string;
  municipality: string;
  /** Price metrics: the number of transactions of the same dwelling type and period. */
  transactions?: ValueCell;
  /** Quarterly data: the name of the price or rent area, or null outside all of them. */
  zoneName?: string | null;
  /** The folded name and municipality, for filtering. */
  folded: string;
  /** Positions in Finnish collation order, so that sorting compares numbers. */
  nameOrder: number;
  municipalityOrder: number;
  zoneOrder: number;
}

export interface TableInput {
  index: AreaIndex;
  unit: Unit;
  values: ValueFile;
  /** Price metrics: the transactions of the same dwelling type and period, when loaded. */
  transactions?: ValueFile | null;
  /** Quarterly data: the price or rent area of each postal code area. */
  zones?: ZoneFile | null;
  /** Quarterly data: rent areas (rents) or price areas (prices). */
  zoneKind?: 'price' | 'rent';
  /** The period is preliminary. */
  preliminary?: boolean;
}

export const SORT_KEYS = ['code', 'name', 'municipality', 'zone', 'value', 'transactions'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDirection = 'ascending' | 'descending';

const hasNumber = (value: number | null | undefined, state: number | undefined) =>
  typeof value === 'number' && (state === STATE_OK || state === STATE_COARSE);

/** The text of an area outside every price or rent area, short enough for a cell. */
function outsideText(kind: 'price' | 'rent'): string {
  return t(kind === 'rent' ? 'table.outsideRent' : 'table.outsidePrice');
}

function cell(
  unit: Unit,
  value: number | null | undefined,
  state: number | undefined,
  quarterly: QuarterlyContext | undefined,
): ValueCell {
  if (quarterly?.area.name === null) {
    return { value: null, rank: 1, text: outsideText(quarterly.area.kind) };
  }
  const ok = hasNumber(value, state);
  return {
    value: ok ? (value ?? null) : null,
    rank: ok ? 0 : 1,
    text: valueText(unit, value, state, quarterly),
  };
}

const COLLATOR = new Intl.Collator('fi');

/** Each text's position in Finnish collation order; equal texts get the same position. */
function collationOrder(texts: readonly string[]): Map<string, number> {
  const unique = [...new Set(texts)].sort(COLLATOR.compare);
  const order = new Map<string, number>();
  unique.forEach((text, i) => {
    const before = unique[i - 1];
    const same = before !== undefined && COLLATOR.compare(before, text) === 0;
    order.set(text, same ? (order.get(before) ?? i) : i);
  });
  return order;
}

interface IndexTexts {
  folded: string[];
  names: Map<string, number>;
  municipalities: Map<string, number>;
}

/** Folding and collation depend only on the area index, so they are done once per index. */
const indexTexts = new WeakMap<AreaIndex, IndexTexts>();

function textsOf(index: AreaIndex): IndexTexts {
  let texts = indexTexts.get(index);
  if (!texts) {
    texts = {
      folded: index.codes.map(
        (_, i) => `${fold(index.names[i] ?? '')}\n${fold(index.municipalities[i] ?? '')}`,
      ),
      names: collationOrder(index.names),
      municipalities: collationOrder(index.municipalities),
    };
    indexTexts.set(index, texts);
  }
  return texts;
}

/** Builds one row per area of the index, in index (postal code) order. */
export function tableRows(input: TableInput): TableRow[] {
  const {
    index,
    unit,
    values,
    transactions,
    zones,
    zoneKind = 'price',
    preliminary = false,
  } = input;
  const texts = textsOf(index);
  const zoneOrder = zones ? collationOrder(zones.areas.map((a) => a.name)) : null;
  return index.codes.map((code, i) => {
    const name = index.names[i] ?? '';
    const municipality = index.municipalities[i] ?? '';
    const zoneName = zones ? (zones.areas[zones.z[i] ?? -1]?.name ?? null) : undefined;
    const quarterly: QuarterlyContext | undefined =
      zoneName === undefined
        ? undefined
        : { area: { kind: zoneKind, name: zoneName }, preliminary };
    const row: TableRow = {
      code,
      name,
      municipality,
      ...cell(unit, values.v[i], values.s[i], quarterly),
      folded: texts.folded[i] ?? '',
      nameOrder: texts.names.get(name) ?? 0,
      municipalityOrder: texts.municipalities.get(municipality) ?? 0,
      zoneOrder: zoneName ? (zoneOrder?.get(zoneName) ?? 0) : 0,
    };
    if (transactions) {
      // The count of the same table and area; the value cell already says whose value it is.
      const outside = quarterly?.area.name === null;
      row.transactions = outside
        ? { value: null, rank: 1, text: outsideText(zoneKind) }
        : cell('count', transactions.v[i], transactions.s[i], undefined);
    }
    if (zoneName !== undefined) row.zoneName = zoneName;
    return row;
  });
}

/** Postal codes are five digits, so their character order is their numeric order. */
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The rank and the sort value of a row for a key; rank 1 always sorts last. */
function sortValue(row: TableRow, key: SortKey): [0 | 1, string | number] {
  switch (key) {
    case 'code':
      return [0, row.code];
    case 'name':
      return [0, row.nameOrder];
    case 'municipality':
      return [0, row.municipalityOrder];
    case 'zone':
      return row.zoneName ? [0, row.zoneOrder] : [1, 0];
    case 'value':
      return [row.rank, row.value ?? 0];
    case 'transactions':
      return row.transactions ? [row.transactions.rank, row.transactions.value ?? 0] : [1, 0];
  }
}

/**
 * Sorts a copy of the rows by a key. Text sorts with Finnish collation, numbers numerically. Rows
 * without a value come last in either direction, and equal values keep postal code order.
 */
export function sortRows(
  rows: readonly TableRow[],
  key: SortKey,
  direction: SortDirection,
): TableRow[] {
  const sign = direction === 'ascending' ? 1 : -1;
  const keyed = rows.map((row) => ({ row, by: sortValue(row, key) }));
  keyed.sort((a, b) => {
    const [rankA, x] = a.by;
    const [rankB, y] = b.by;
    if (rankA !== rankB) return rankA - rankB;
    // Text keys are compared by their collation order, so only the postal code is a string.
    let order = 0;
    if (rankA === 0) {
      order = typeof x === 'number' && typeof y === 'number' ? x - y : byCode(String(x), String(y));
    }
    return order !== 0 ? sign * order : byCode(a.row.code, b.row.code);
  });
  return keyed.map((k) => k.row);
}

/**
 * The rows whose postal code starts with the query or whose area or municipality name contains it,
 * after folding both (case, extra spaces, ä/a, ö/o, å/a). An empty query keeps every row.
 */
export function filterRows(rows: readonly TableRow[], query: string): TableRow[] {
  const q = fold(query);
  if (q === '') return [...rows];
  return rows.filter((row) => row.code.startsWith(q) || row.folded.includes(q));
}
