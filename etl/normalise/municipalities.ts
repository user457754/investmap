// The municipality list, and how a municipality table's codes relate to it.
//
// The list holds the municipalities of the current geometry: the distinct municipality codes of
// data/areas.csv, in code order, with the Finnish names the geometry snapshot took from the
// municipality classification of its vintage. A municipality without a postal code area is not
// in it.
//
// A municipality table's codes join the municipality with the same code. A code that is not in
// the list (a municipality merged away) is a problem when it has a value in the table's latest
// period; its earlier values are left out and reported. A municipality the table does not cover
// stays `missing`, which counts against the series' coverage.
//
// A table in an older division declares a merger map: a merged municipality's counts are added to
// the municipality it merged into, and any other code outside the list is a problem.

import type { AreaRecord } from '../geometry/validate.ts';
import type { MunicipalityTableSpec } from './catalogue.ts';
import type { Selection } from './select.ts';

export interface Municipality {
  /** Three-digit municipality code, e.g. `091`. */
  code: string;
  /** Finnish name, e.g. `Helsinki`. */
  name: string;
}

export interface MunicipalityJoinReport {
  table: string;
  /** Codes outside the municipality list, with the table's name and the latest period with a value. */
  unmapped: { code: string; name: string; latestOk?: string }[];
  /** Municipalities in the list that the table does not have. */
  uncovered: Municipality[];
  /** Codes added to the municipality they merged into, with the table's name. */
  merged?: { code: string; name: string; into: string }[];
}

/** The municipality list of the current geometry. */
export function municipalityList(records: readonly AreaRecord[]): Municipality[] {
  const names = new Map<string, string>();
  for (const r of records) {
    const name = names.get(r.municipalityCode);
    if (name === undefined) names.set(r.municipalityCode, r.municipalityFi);
    else if (name !== r.municipalityFi) {
      throw new Error(
        `areas.csv: municipality ${r.municipalityCode} is named both "${name}" and "${r.municipalityFi}"`,
      );
    }
  }
  return [...names]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([code, name]) => ({ code, name }));
}

/** Check a municipality table's selection against the municipality list. */
export function joinMunicipalities(
  selection: Selection,
  table: MunicipalityTableSpec,
  municipalities: readonly Municipality[],
): { problems: string[]; report: MunicipalityJoinReport } {
  const id = table.id;
  const problems: string[] = [];
  const nameOf = new Map(selection.codes.map((c, i) => [c, selection.labels[i] ?? c]));

  const unmapped = selection.unmapped.map((u) => {
    const entry: MunicipalityJoinReport['unmapped'][number] = {
      code: u.code,
      name: nameOf.get(u.code) ?? u.code,
    };
    if (u.latestOk !== undefined) entry.latestOk = u.latestOk;
    if (table.merged !== undefined) {
      problems.push(
        `${id}: code ${u.code} (${entry.name}) is neither a municipality of the geometry nor in the merger map`,
      );
    } else if (u.okInLatest) {
      problems.push(
        `${id}: code ${u.code} (${entry.name}) is not a municipality of the geometry but has data in ${u.latestOk}`,
      );
    }
    return entry;
  });

  const covered = new Set(
    selection.codes.flatMap((c) => {
      const code = table.municipalityCode.exec(c)?.[1];
      return code === undefined ? [] : [code, ...(table.alsoFor?.[code] ?? [])];
    }),
  );
  const uncovered = municipalities.filter((m) => !covered.has(m.code));
  const report: MunicipalityJoinReport = { table: id, unmapped, uncovered };
  if (table.merged !== undefined) {
    const label = new Map(
      selection.codes.map((c, i) => [table.municipalityCode.exec(c)?.[1], selection.labels[i]]),
    );
    report.merged = selection.merged.map((m) => ({ ...m, name: label.get(m.code) ?? m.code }));
  }
  return { problems, report };
}

const LISTED = 20;

/** Report lines for the municipality tables. */
export function municipalityJoinLines(reports: readonly MunicipalityJoinReport[]): string[] {
  const lines: string[] = [];
  for (const r of reports) {
    for (const m of r.merged ?? []) {
      lines.push(
        `Merged into a current municipality: ${r.table} ${m.code} ${m.name} into ${m.into}`,
      );
    }
    for (const u of r.unmapped) {
      lines.push(
        `Not a current municipality: ${r.table} ${u.code} ${u.name}, latest data ${u.latestOk ?? 'none'}`,
      );
    }
    if (r.uncovered.length > 0) {
      const names = r.uncovered.map((m) => `${m.code} ${m.name}`);
      const shown = names.slice(0, LISTED).join(', ');
      const more = names.length > LISTED ? ` … (${names.length - LISTED} more)` : '';
      lines.push(
        `Municipalities without data in ${r.table}: ${r.uncovered.length}: ${shown}${more}`,
      );
    }
  }
  return lines;
}
