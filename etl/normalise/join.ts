// Checks how a table's postal codes relate to the current areas, and reports what is left out.
//
// - exact tables (Paavo): the codes without the excluded rows must equal the current areas, and
//   their postal code classification must be the geometry's vintage;
// - partial tables (prices): codes join the area with the same code. A code outside the areas is
//   reported; with data in the latest period it is a problem unless the catalogue acknowledges it.

import {
  expectedPostalVariable,
  VINTAGE,
  type AcknowledgedCode,
  type Catalogue,
  type PostalTableSpec,
} from './catalogue.ts';
import type { Selection } from './select.ts';

export interface JoinReport {
  /** Excluded codes found in the table, e.g. the whole-country row. */
  excluded: { table: string; code: string }[];
  /** Codes outside the current areas, with the acknowledged reason when there is one. */
  unmapped: { table: string; code: string; latestOk?: string; acknowledged?: string }[];
  /** Acknowledged codes that no longer need to be: absent from the table, or now an area. */
  removable: AcknowledgedCode[];
}

const LISTED = 20;

export function joinSelection(
  selection: Selection,
  table: PostalTableSpec,
  catalogue: Catalogue,
  areas: readonly string[],
  vintage: number,
): { problems: string[]; report: JoinReport } {
  const id = table.id;
  const problems: string[] = [];
  const report: JoinReport = { excluded: [], unmapped: [], removable: [] };

  const expected = expectedPostalVariable(table, vintage);
  if (selection.areaVariable !== expected) {
    const year = /(\d{4})\d{4}$/.exec(selection.areaVariable)?.[1];
    problems.push(
      table.postalVariable === VINTAGE
        ? `${id}: postal code classification ${year ?? selection.areaVariable} differs from the geometry vintage ${vintage}` +
            (year !== undefined && Number(year) > vintage
              ? `; update the geometry first (npm run etl:geometry -- --year ${year})`
              : '')
        : `${id}: postal code variable ${selection.areaVariable}, expected ${expected}`,
    );
  }

  const codes = new Set(selection.codes);
  for (const code of table.exclude) if (codes.has(code)) report.excluded.push({ table: id, code });

  if (table.coverage === 'exact') {
    const missing = areas.filter((a) => !codes.has(a));
    if (missing.length > 0) {
      problems.push(
        `${id}: ${missing.length} current areas missing from the table: ${list(missing)}`,
      );
    }
    const extra = selection.unmapped.map((u) => u.code);
    if (extra.length > 0) {
      problems.push(`${id}: ${extra.length} codes that are not current areas: ${list(extra)}`);
    }
    return { problems, report };
  }

  const acknowledged = catalogue.acknowledged.filter((a) => a.table === id);
  for (const u of selection.unmapped) {
    const ack = acknowledged.find((a) => a.code === u.code);
    const entry: JoinReport['unmapped'][number] = { table: id, code: u.code };
    if (u.latestOk !== undefined) entry.latestOk = u.latestOk;
    if (ack) entry.acknowledged = ack.reason;
    report.unmapped.push(entry);
    if (u.okInLatest && !ack) {
      problems.push(
        `${id}: code ${u.code} is not a current postal code area but has data in ${u.latestOk}`,
      );
    }
  }
  const unmappedCodes = new Set(selection.unmapped.map((u) => u.code));
  report.removable = acknowledged.filter((a) => !unmappedCodes.has(a.code));
  return { problems, report };
}

function list(codes: readonly string[]): string {
  const shown = codes.slice(0, LISTED).join(', ');
  return codes.length > LISTED ? `${shown} … (${codes.length - LISTED} more)` : shown;
}
