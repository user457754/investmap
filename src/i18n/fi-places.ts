// Finnish texts of the school and daycare layers. They load with those layers, not at start-up;
// the switches' own texts are in fi.ts, and the texts every layer shares are in fi-shops.ts.
// Parameters are written as {name}. A future en-places.ts must have exactly these keys.

import { format, type Params } from './index.ts';

export const fiPlaces = {
  'school.within': 'peruskoulu alle {distance}',
  'school.list': 'Näkyvät peruskoulut',
  'school.listCount': 'Näkyvät peruskoulut ({count})',
  'school.listMore': 'Näytetään {shown} / {total} peruskoulua.',
  'school.zoomIn': 'Lähennä nähdäksesi peruskoulut',
  'school.none': 'Näkymässä ei ole peruskouluja.',
  'school.countAnnounce': '{count} peruskoulua näkymässä',
  'school.unnamed': 'Nimetön koulu',
  'upper.within': 'lukio alle {distance}',
  'upper.list': 'Näkyvät lukiot',
  'upper.listCount': 'Näkyvät lukiot ({count})',
  'upper.listMore': 'Näytetään {shown} / {total} lukiota.',
  'upper.zoomIn': 'Lähennä nähdäksesi lukiot',
  'upper.none': 'Näkymässä ei ole lukioita.',
  'upper.countAnnounce': '{count} lukiota näkymässä',
  'upper.unnamed': 'Nimetön lukio',
  'daycare.within': 'päiväkoti alle {distance}',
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
  'about.places.heading': 'Koulut ja päiväkodit',
  'about.places.schools':
    'Koulut: Tilastokeskus, oppilaitosrekisteri {year}, CC BY 4.0. Peruskouluja on {school} ja lukioita {upper}; koulu, jossa on molemmat, on mukana kummassakin.',
  'about.places.daycares':
    'Päiväkodit: Suomi.fi-palvelutietovaranto, luettu {read}, CC0, ja OpenStreetMap {osm}. Päiväkoteja on {count}.',
  'about.places.roads':
    'Tiet: OpenStreetMap {osm}. © OpenStreetMap contributors, lisenssi ODbL 1.0.',
  'about.places.release': 'Etäisyysaineiston julkaisu {tag}',
  'about.places.limitsHeading': 'Koulujen ja päiväkotien rajoitukset',
  'about.places.limit.schools':
    'Mukana ovat toiminnassa olevat peruskoulut ja lukiot, eivät erityiskoulut.',
  'about.places.limit.daycares':
    'Päiväkotien kattavuus palvelutietovarannossa riippuu kunnasta, ja yksityisiä päiväkoteja voi puuttua. Puutteita on täydennetty OpenStreetMapista.',
  'about.places.limit.roads':
    'Etäisyys on laskettu autolla ajettavia yleisiä teitä pitkin samoin kuin ruokakauppoihin.',
} as const;

export type PlacesMessageId = keyof typeof fiPlaces;

/** Returns the message with `{name}` placeholders replaced. */
export function tp(id: PlacesMessageId, params: Params = {}): string {
  return format(fiPlaces[id], params);
}
