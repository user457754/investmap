// Finnish texts of the school and daycare layers. They load with those layers, not at start-up;
// the switches' own texts are in fi.ts, and the texts every layer shares are in fi-shops.ts.
// Parameters are written as {name}. A future en-places.ts must have exactly these keys.

import { format, type Params } from './index.ts';

export const fiPlaces = {
  'school.legend': 'Kirkas alue: peruskoulu alle {distance} tietä pitkin',
  'school.list': 'Näkyvät peruskoulut',
  'school.listCount': 'Näkyvät peruskoulut ({count})',
  'school.listMore': 'Näytetään {shown} / {total} peruskoulua.',
  'school.zoomIn': 'Lähennä nähdäksesi peruskoulut',
  'school.none': 'Näkymässä ei ole peruskouluja.',
  'school.countAnnounce': '{count} peruskoulua näkymässä',
  'school.unnamed': 'Nimetön koulu',
  'upper.legend': 'Kirkas alue: lukio alle {distance} tietä pitkin',
  'upper.list': 'Näkyvät lukiot',
  'upper.listCount': 'Näkyvät lukiot ({count})',
  'upper.listMore': 'Näytetään {shown} / {total} lukiota.',
  'upper.zoomIn': 'Lähennä nähdäksesi lukiot',
  'upper.none': 'Näkymässä ei ole lukioita.',
  'upper.countAnnounce': '{count} lukiota näkymässä',
  'upper.unnamed': 'Nimetön lukio',
  'daycare.legend': 'Kirkas alue: päiväkoti alle {distance} tietä pitkin',
  'daycare.list': 'Näkyvät päiväkodit',
  'daycare.listCount': 'Näkyvät päiväkodit ({count})',
  'daycare.listMore': 'Näytetään {shown} / {total} päiväkotia.',
  'daycare.zoomIn': 'Lähennä nähdäksesi päiväkodit',
  'daycare.none': 'Näkymässä ei ole päiväkoteja.',
  'daycare.countAnnounce': '{count} päiväkotia näkymässä',
  'daycare.unnamed': 'Nimetön päiväkoti',
  'daycare.kind': 'päiväkoti',
  'places.statfi': 'Tilastokeskus',
  'places.ptv': 'Suomi.fi-palvelutietovaranto',
} as const;

export type PlacesMessageId = keyof typeof fiPlaces;

/** Returns the message with `{name}` placeholders replaced. */
export function tp(id: PlacesMessageId, params: Params = {}): string {
  return format(fiPlaces[id], params);
}
