// Finnish texts of the grocery shop layer and of the shop data in the "About the data" view.
// They load with that code, not at start-up; the switch's own texts are in fi.ts. Parameters are
// written as {name}. A future en-shops.ts must have exactly these keys.

import { format, type Params } from './index.ts';

export const fiShops = {
  'shops.loading': 'Ladataan…',
  'shops.distance': 'Etäisyys tietä pitkin',
  'shops.km': '{km} km',
  'shops.m': '{m} m',
  'shops.within': 'ruokakauppa alle {distance}',
  // The legend line of every distance layer; {places} joins the layers that are on.
  'layers.legend': 'Kirkas alue: {places} tietä pitkin',
  'layers.and': '{first} ja {last}',
  'shops.list': 'Näkyvät kaupat',
  'shops.listCount': 'Näkyvät kaupat ({count})',
  'shops.listMore': 'Näytetään {shown} / {total} kauppaa.',
  'shops.zoomIn': 'Lähennä nähdäksesi kaupat',
  'shops.none': 'Näkymässä ei ole kauppoja.',
  'shops.countAnnounce': '{count} kauppaa näkymässä',
  'shops.unnamed': 'Nimetön kauppa',
  'shops.credit': '© OpenStreetMap contributors',
  'shops.close': 'Sulje',
  'about.shops.heading': 'Ruokakaupat',
  // Without the distributor: the extract may come from a mirror, and the linked release names it.
  'about.shops.source':
    'Ruokakauppojen sijainnit ja tiet: OpenStreetMap, Suomen-aineisto {date}. Kauppoja on {count}.',
  'about.shops.licence': '© OpenStreetMap contributors, lisenssi ODbL 1.0.',
  'about.shops.release': 'Kauppa-aineiston julkaisu {tag}',
  'about.shops.limitsHeading': 'Kauppavyöhykkeiden rajoitukset',
  'about.shops.limit.roads':
    'Etäisyys on laskettu autolla ajettavia yleisiä teitä pitkin. Yksisuuntaisuutta ei ole otettu huomioon.',
  'about.shops.limit.ferries': 'Lautat lasketaan matkan pituuden mukaan ilman odotusaikaa.',
  'about.shops.limit.land':
    'Kirkkaina näkyvät vain alueet, jotka ovat enintään 300 metrin päässä tiestä; kauempana tiestä alue himmennetään.',
  'about.shops.limit.finland':
    'Mukana ovat vain Suomessa olevat kaupat. Rajan takana olevia kauppoja ei lasketa.',
  'about.shops.limit.osm':
    'OpenStreetMapista voi puuttua kauppoja, ja siinä voi vielä näkyä jo suljettuja kauppoja.',
} as const;

export type ShopMessageId = keyof typeof fiShops;

/** Returns the overlay's message with `{name}` placeholders replaced. */
export function ts(id: ShopMessageId, params: Params = {}): string {
  return format(fiShops[id], params);
}
