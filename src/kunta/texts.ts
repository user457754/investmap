// The count texts of the Kunta level, which count municipalities rather than areas: "308 / 308
// kuntaa". They replace the postal code level's texts in place while the Kunta level is shown, so
// the start-up code carries no level logic for them.

import { fi } from '../i18n/fi.ts';
import { fiFilters } from '../i18n/fi-filters.ts';
import { fiKuntaCounts, fiKuntaFilterCounts } from '../i18n/fi-kunta.ts';

type Table = Record<string, string>;

/** Each message table with the Kunta level's texts and its own texts of the same keys. */
const SWAPS = (
  [
    [fi, fiKuntaCounts],
    [fiFilters, fiKuntaFilterCounts],
  ] as [Table, Table][]
).map(([table, kunta]) => ({
  table,
  kunta,
  own: Object.fromEntries(Object.keys(kunta).map((k) => [k, table[k] ?? ''])),
}));

/** Uses the count texts of the Kunta level, or puts the postal code level's back. */
export function useCountTexts(kunta: boolean): void {
  for (const s of SWAPS) Object.assign(s.table, kunta ? s.kunta : s.own);
}
