// Texts of the selected area's details. Pure, so they can be tested without a DOM.

import type { Area } from '../core/area-index.ts';
import { t } from '../i18n/index.ts';

/** A municipality: "Jyväskylä (179)". */
const kunta = (area: Area) => `${area.name} (${area.code})`;

/** Label and value lines of the details, in display order. */
export function detailsRows(area: Area): [label: string, value: string][] {
  if (area.code.length === 3) return [[t('details.municipality'), kunta(area)]];
  return [
    [t('details.postalCode'), area.code],
    [t('details.name'), area.name],
    [t('details.municipality'), area.municipality],
  ];
}

/** The sentence a screen reader announces when the selection changes. */
export function announcement(area: Area): string {
  if (area.code.length === 3) return kunta(area);
  return `${area.code} ${area.name}, ${area.municipality}`;
}
