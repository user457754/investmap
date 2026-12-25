// The public transport layers: the railway stations, metro stations, tram stops and bus stops with
// regular passenger service in the timetables, and the road distance zones around them. Loaded
// with the overlay.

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
  if (source === 'fintraffic') return tr('transit.fintraffic');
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

export const metroLayer: DistanceLayer = {
  ...common,
  id: 'metro',
  pointsLayer: 'metro',
  dotShape: 'star',
  dotColour: '#d94801',
  attribution: `Metroasemat: HSL, CC BY 4.0 | ${OSM_ATTRIBUTION}`,
  texts: placeTexts((key, params) => tr(`metro.${key}`, params), credit),
};

export const tramLayer: DistanceLayer = {
  ...common,
  id: 'tram',
  pointsLayer: 'tram',
  dotShape: 'triangle-down',
  dotColour: '#08519c',
  attribution: `Raitiovaunupysäkit: HSL, Tampereen kaupunki, CC BY 4.0 | ${OSM_ATTRIBUTION}`,
  texts: placeTexts((key, params) => tr(`tram.${key}`, params), credit),
};

/** Ten times as many places as in any other layer, so they show only closer in. */
export const busLayer: DistanceLayer = {
  ...common,
  id: 'bus',
  pointsLayer: 'bus',
  dotMinZoom: 10,
  listMinZoom: 11,
  dotShape: 'bar',
  dotColour: '#00707e',
  attribution: `Bussipysäkit: Fintraffic, CC BY 4.0 | ${OSM_ATTRIBUTION}`,
  texts: placeTexts((key, params) => tr(`bus.${key}`, params), credit),
};
