// The daycare layer: the daycares of the Suomi.fi service register, filled with OpenStreetMap's
// kindergartens where the register lacks them, and the road distance zones around them. Loaded
// with the overlay.

import { tp } from '../i18n/fi-places.ts';
import { ts } from '../i18n/fi-shops.ts';
import { placeTexts } from './places.ts';
import { OSM_ATTRIBUTION } from './shops.ts';
import type { DistanceLayer } from './types.ts';

export const daycareLayer: DistanceLayer = {
  id: 'daycare',
  zonesLayer: 'zones',
  pointsLayer: 'daycare',
  dotMinZoom: 8,
  listMinZoom: 9,
  dotShape: 'triangle',
  dotColour: '#00682f',
  attribution: `Päiväkodit: Suomi.fi-palvelutietovaranto | ${OSM_ATTRIBUTION}`,
  idField: 'source_id',
  titleField: 'name',
  kind: tp('daycare.kind'),
  texts: placeTexts(
    (key, params) => tp(`daycare.${key}`, params),
    (source) => (source === 'osm' ? ts('shops.credit') : tp('places.ptv')),
  ),
};
