// Compares a new bundle with the current release's bundle, for review in the data PR.

import type { Bundle } from './bundle.ts';
import type { SeriesData } from './select.ts';

export interface SeriesChange {
  /** The series id, with ` (kunta)` for a municipality series. */
  id: string;
  /**
   * Areas whose value or state differs in any period both bundles have, plus new areas. Zone
   * series count postal code areas; region context series count regions; municipality series
   * count municipalities.
   */
  changedAreas: number;
  addedPeriods: string[];
  removedPeriods: string[];
}

export interface ChangeReport {
  /** True when there was no current release to compare with. */
  first: boolean;
  addedSeries: string[];
  removedSeries: string[];
  /** One entry per series present in both bundles, in the new bundle's order. */
  series: SeriesChange[];
}

/** A series' name in the report: its id, with ` (kunta)` at the municipality level. */
export function reportName(s: Pick<SeriesData, 'id' | 'level'>): string {
  return s.level === 'kunta' ? `${s.id} (kunta)` : s.id;
}

export function compareBundles(previous: Bundle | undefined, next: Bundle): ChangeReport {
  const nextSeries = [...next.series, ...(next.municipalSeries ?? [])];
  if (!previous) {
    return { first: true, addedSeries: nextSeries.map(reportName), removedSeries: [], series: [] };
  }
  const previousSeries = [...previous.series, ...(previous.municipalSeries ?? [])];
  const oldByName = new Map(previousSeries.map((s) => [reportName(s), s]));
  const newNames = new Set(nextSeries.map(reportName));
  /** The keys a series is indexed by: area codes, municipality codes, or zone ids. */
  const keys = (s: SeriesData, b: Bundle): readonly string[] =>
    s.level === 'kunta'
      ? (b.municipalities ?? []).map((m) => m.code)
      : s.by === 'zone'
        ? (s.zones ?? []).map((z) => z.id)
        : b.areas;

  const report: ChangeReport = {
    first: false,
    addedSeries: nextSeries.filter((s) => !oldByName.has(reportName(s))).map(reportName),
    removedSeries: previousSeries.filter((s) => !newNames.has(reportName(s))).map(reportName),
    series: [],
  };

  for (const s of nextSeries) {
    const old = oldByName.get(reportName(s));
    if (!old) continue;
    const newKeys = keys(s, next);
    const oldKeys = keys(old, previous);
    const oldArea = new Map(oldKeys.map((a, i) => [a, i]));
    const A = newKeys.length;
    const OA = oldKeys.length;
    const oldPeriod = new Map(old.periods.map((p, i) => [p, i]));
    const common = s.periods.flatMap((p, i) => {
      const j = oldPeriod.get(p);
      return j === undefined ? [] : [[i, j] as const];
    });
    let changedAreas = 0;
    for (let a = 0; a < A; a++) {
      const oa = oldArea.get(newKeys[a] ?? '');
      if (oa === undefined) {
        changedAreas++;
        continue;
      }
      const differs = common.some(([p, op]) => {
        const k = p * A + a;
        const ok = op * OA + oa;
        if (s.states[k] !== old.states[ok]) return true;
        const v = s.values[k] ?? NaN;
        const ov = old.values[ok] ?? NaN;
        return !(v === ov || (Number.isNaN(v) && Number.isNaN(ov)));
      });
      if (differs) changedAreas++;
    }
    report.series.push({
      id: reportName(s),
      changedAreas,
      addedPeriods: s.periods.filter((p) => !oldPeriod.has(p)),
      removedPeriods: old.periods.filter((p) => !s.periods.includes(p)),
    });
  }
  return report;
}
