// Finnish texts of the railway station layer and of the metro and tram stop layer. They load with
// those layers and with the "About the data" view, not at start-up; the switches' own texts are in
// fi.ts, and the texts every layer shares are in fi-shops.ts. Parameters are written as {name}. A
// future en-rail.ts must have exactly these keys.

import { format, type Params } from './index.ts';

export const fiRail = {
  'rail.within': 'juna-asema alle {distance}',
  'rail.list': 'Näkyvät juna-asemat',
  'rail.listCount': 'Näkyvät juna-asemat ({count})',
  'rail.listMore': 'Näytetään {shown} / {total} juna-asemaa.',
  'rail.zoomIn': 'Lähennä nähdäksesi juna-asemat',
  'rail.none': 'Näkymässä ei ole juna-asemia.',
  'rail.countAnnounce': '{count} juna-asemaa näkymässä',
  'rail.unnamed': 'Nimetön juna-asema',
  'tram.within': 'metroasema tai raitiovaunupysäkki alle {distance}',
  'tram.list': 'Näkyvät metro- ja raitiovaunupysäkit',
  'tram.listCount': 'Näkyvät metro- ja raitiovaunupysäkit ({count})',
  'tram.listMore': 'Näytetään {shown} / {total} pysäkkiä.',
  'tram.zoomIn': 'Lähennä nähdäksesi metro- ja raitiovaunupysäkit',
  'tram.none': 'Näkymässä ei ole metro- tai raitiovaunupysäkkejä.',
  'tram.countAnnounce': '{count} pysäkkiä näkymässä',
  'tram.unnamed': 'Nimetön pysäkki',
  'transit.digitraffic': 'Fintraffic / digitraffic.fi',
  'transit.hsl': 'HSL',
  'transit.tampere': 'Tampereen kaupunki',
  'about.transit.heading': 'Juna-asemat sekä metro- ja raitiovaunupysäkit',
  'about.transit.rail':
    'Juna-asemat: Liikennetietojen lähde Fintraffic / digitraffic.fi, lisenssi CC 4.0 BY. Aikataulut luettu {read}. Juna-asemia on {count}.',
  'about.transit.tram':
    'Metro- ja raitiovaunupysäkit: © HSL ja Tampereen kaupunki, Tampereen joukkoliikenteen aikataulut ja reitit (GTFS), lisenssi CC BY 4.0. Aikataulut luettu {read}. Metroasemia ja raitiovaunupysäkkejä on yhteensä {count}.',
  'about.transit.roads':
    'Tiet: OpenStreetMap {osm}. © OpenStreetMap contributors, lisenssi ODbL 1.0.',
  'about.transit.licence': 'Lisenssi: Creative Commons Nimeä 4.0 (CC BY 4.0)',
  'about.transit.release': 'Etäisyysaineiston julkaisu {tag}',
  'about.transit.limitsHeading': 'Asemien ja pysäkkien rajoitukset',
  'about.transit.limit.service':
    'Mukana ovat asemat ja pysäkit, joilla on matkustajaliikennettä vähintään 8 päivänä aikataulujen lukemista seuraavista 30 päivästä.',
  'about.transit.limit.changes':
    'Avaukset, lakkautukset ja tilapäiset reittimuutokset näkyvät vasta seuraavan kuukausittaisen päivityksen jälkeen.',
  'about.transit.limit.cities':
    'Metro- ja raitiovaunupysäkit ovat Helsingin seudulta ja Tampereelta. Bussit eivät ole mukana.',
  'about.transit.limit.roads':
    'Etäisyys on laskettu autolla ajettavia yleisiä teitä pitkin, joten kävelyreitti voi olla lyhyempi.',
} as const;

export type RailMessageId = keyof typeof fiRail;

/** Returns the message with `{name}` placeholders replaced. */
export function tr(id: RailMessageId, params: Params = {}): string {
  return format(fiRail[id], params);
}
