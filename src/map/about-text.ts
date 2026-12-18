// Texts of the "About the data" view. Pure, so they can be tested without a DOM.

import { latestUpdated, sourceNameKey, type SourcesFile } from '../core/sources.ts';
import { fi } from '../i18n/fi.ts';
import { t, type MessageId } from '../i18n/index.ts';

/** An ISO date or date-time in Finnish date format: `2026-07-01T17:44:10` → `1.7.2026`. */
export function finnishDate(iso: string): string {
  const [y = '', m = '', d = ''] = iso.slice(0, 10).split('-');
  return `${Number(d)}.${Number(m)}.${y}`;
}

/** The Finnish name of a source, or undefined when the texts have none. */
export function sourceName(id: string): string | undefined {
  const key = `source.${sourceNameKey(id)}`;
  return Object.hasOwn(fi, key) ? t(key as MessageId) : undefined;
}

/** One line of the source list: the name and the id with the update date of a table. */
export interface SourceRow {
  name: string;
  detail: string;
}

/** The source list in file order. A source without a name shows its id. */
export function sourceRows(file: SourcesFile): SourceRow[] {
  return file.sources.map((s) => ({
    name: sourceName(s.id) ?? s.id,
    detail:
      s.kind === 'table' && s.updated !== undefined
        ? t('about.table', { id: s.id, date: finnishDate(s.updated) })
        : t('about.classification', { id: s.id }),
  }));
}

/** The update lines: when the release was published on the site and the newest table update. */
export function dateLines(file: SourcesFile): string[] {
  const latest = latestUpdated(file);
  return [
    t('about.released', { date: finnishDate(file.release.date) }),
    ...(latest !== undefined ? [t('about.latestUpdate', { date: finnishDate(latest) })] : []),
  ];
}

/** The limitations as heading and paragraph, in display order. */
export const LIMITATIONS: readonly [heading: MessageId, text: MessageId][] = [
  ['about.limit.suppressed', 'about.limit.suppressed.text'],
  ['about.limit.coverage', 'about.limit.coverage.text'],
  ['about.limit.fewSales', 'about.limit.fewSales.text'],
  ['about.limit.noPrice', 'about.limit.noPrice.text'],
  ['about.limit.quarterly', 'about.limit.quarterly.text'],
  ['about.limit.rents', 'about.limit.rents.text'],
  ['about.limit.statistical', 'about.limit.statistical.text'],
  ['about.limit.changing', 'about.limit.changing.text'],
];
