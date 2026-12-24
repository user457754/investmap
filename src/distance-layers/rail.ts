// The railway station layer and the metro and tram stop layer: the places with regular passenger
// service in the operators' timetables and the road distance zones around them. Loaded with the
// overlay.

import { tr } from '../i18n/fi-rail.ts';
import { placeTexts } from './places.ts';
import { OSM_ATTRIBUTION } from './shops.ts';
import type { DistanceLayer } from './types.ts';

const common = {
  zonesLayer: 'zones',
  dotMinZoom: 8,
  listMinZoom: 9,
  idField: 'id',
  titleField: 'name',
  detailField: 'kind',
} as const;

/** The credit of a place's own source, a code in the data. */
const credit = (source: string | null): string => {
  if (source === 'hsl') return tr('transit.hsl');
  if (source === 'tampere') return tr('transit.tampere');
  return tr('transit.digitraffic');
};

export const railLayer: DistanceLayer = {
  ...common,
  id: 'rail',
  pointsLayer: 'rail',
  dotShape: 'plus',
  dotColour: '#7a3e00',
  attribution: `Juna-asemat: Fintraffic / digitraffic.fi, CC BY 4.0 | ${OSM_ATTRIBUTION}`,
  texts: placeTexts((key, params) => tr(`rail.${key}`, params), credit),
};

export const tramLayer: DistanceLayer = {
  ...common,
  id: 'tram',
  pointsLayer: 'tram',
  dotShape: 'triangle-down',
  dotColour: '#08519c',
  attribution: `Metro ja raitiovaunut: HSL, Tampereen kaupunki, CC BY 4.0 | ${OSM_ATTRIBUTION}`,
  texts: placeTexts((key, params) => tr(`tram.${key}`, params), credit),
};
