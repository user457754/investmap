// Finnish texts of the public transport layers. They load with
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
  'metro.within': 'metroasema alle {distance}',
  'metro.list': 'Näkyvät metroasemat',
  'metro.listCount': 'Näkyvät metroasemat ({count})',
  'metro.listMore': 'Näytetään {shown} / {total} metroasemaa.',
  'metro.zoomIn': 'Lähennä nähdäksesi metroasemat',
  'metro.none': 'Näkymässä ei ole metroasemia.',
  'metro.countAnnounce': '{count} metroasemaa näkymässä',
  'metro.unnamed': 'Nimetön metroasema',
  'tram.within': 'raitiovaunupysäkki alle {distance}',
  'tram.list': 'Näkyvät raitiovaunupysäkit',
  'tram.listCount': 'Näkyvät raitiovaunupysäkit ({count})',
  'tram.listMore': 'Näytetään {shown} / {total} raitiovaunupysäkkiä.',
  'tram.zoomIn': 'Lähennä nähdäksesi raitiovaunupysäkit',
  'tram.none': 'Näkymässä ei ole raitiovaunupysäkkejä.',
  'tram.countAnnounce': '{count} raitiovaunupysäkkiä näkymässä',
  'tram.unnamed': 'Nimetön raitiovaunupysäkki',
  'bus.within': 'bussipysäkki alle {distance}',
  'bus.list': 'Näkyvät bussipysäkit',
  'bus.listCount': 'Näkyvät bussipysäkit ({count})',
  'bus.listMore': 'Näytetään {shown} / {total} bussipysäkkiä.',
  'bus.zoomIn': 'Lähennä nähdäksesi bussipysäkit',
  'bus.none': 'Näkymässä ei ole bussipysäkkejä.',
  'bus.countAnnounce': '{count} bussipysäkkiä näkymässä',
  'bus.unnamed': 'Nimetön bussipysäkki',
  'transit.digitraffic': 'Fintraffic / digitraffic.fi',
  'transit.hsl': 'HSL',
  'transit.tampere': 'Tampereen kaupunki',
  'transit.fintraffic': 'Fintraffic',
  'about.transit.heading': 'Julkinen liikenne: asemat ja pysäkit',
  'about.transit.rail':
    'Juna-asemat: Liikennetietojen lähde Fintraffic / digitraffic.fi, lisenssi CC 4.0 BY. Aikataulut luettu {read}. Juna-asemia on {count}.',
  'about.transit.metro':
    'Metroasemat: © HSL, aikataulut (GTFS), lisenssi CC BY 4.0. Aikataulut luettu {read}. Metroasemia on {count}.',
  'about.transit.tram':
    'Raitiovaunupysäkit: © HSL ja Tampereen kaupunki, Tampereen joukkoliikenteen aikataulut ja reitit (GTFS), lisenssi CC BY 4.0. Aikataulut luettu {read}. Raitiovaunupysäkkejä on {count}.',
  'about.transit.bus':
    'Bussipysäkit: Fintraffic, koko maan aikatauluaineisto (GTFS), lisenssi CC BY 4.0. Aikataulut luettu {read}. Bussipysäkkejä on {count}, kun pysäkin eri suunnat lasketaan yhdeksi.',
  'about.transit.roads':
    'Tiet: OpenStreetMap {osm}. © OpenStreetMap contributors, lisenssi ODbL 1.0.',
  'about.transit.licence': 'Lisenssi: Creative Commons Nimeä 4.0 (CC BY 4.0)',
  'about.transit.release': 'Etäisyysaineiston julkaisu {tag}',
  'about.transit.limitsHeading': 'Asemien ja pysäkkien rajoitukset',
  'about.transit.limit.service':
    'Mukana ovat asemat ja pysäkit, joilla on matkustajaliikennettä vähintään 8 päivänä aikataulujen lukemista seuraavista 30 päivästä.',
  'about.transit.limit.frequency':
    'Pysäkki, jolta kulkee muutama bussi päivässä, näkyy samanlaisena kuin vilkas pysäkki.',
  'about.transit.limit.buses':
    'Koulubussit ja kutsuohjattu liikenne eivät ole mukana. Yksittäisiä bussipysäkkejä voi puuttua.',
  'about.transit.limit.changes':
    'Avaukset, lakkautukset ja tilapäiset reittimuutokset näkyvät vasta seuraavan kuukausittaisen päivityksen jälkeen.',
  'about.transit.limit.cities':
    'Metroasemat ovat Helsingin seudulta ja raitiovaunupysäkit Helsingin seudulta ja Tampereelta.',
  'about.transit.limit.roads':
    'Etäisyys on laskettu autolla ajettavia yleisiä teitä pitkin, joten kävelyreitti voi olla lyhyempi. Alueen reuna on noin 100 metrin tarkkuudella oikein.',
} as const;

export type RailMessageId = keyof typeof fiRail;

/** Returns the message with `{name}` placeholders replaced. */
export function tr(id: RailMessageId, params: Params = {}): string {
  return format(fiRail[id], params);
}
