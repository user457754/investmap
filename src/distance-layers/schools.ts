// The comprehensive and upper secondary school layers: the schools of Statistics Finland's register
// of educational institutions and the road distance zones around them. A school that teaches both
// is in both layers. Loaded with the overlay.

import { tp } from '../i18n/fi-places.ts';
import { placeTexts } from './places.ts';
import { OSM_ATTRIBUTION } from './shops.ts';
import type { DistanceLayer } from './types.ts';

const common = {
  zonesLayer: 'zones',
  dotMinZoom: 8,
  listMinZoom: 9,
  attribution: `Koulut: Tilastokeskus | ${OSM_ATTRIBUTION}`,
  idField: 'code',
  titleField: 'name',
  detailField: 'kind',
} as const;
const credit = () => tp('places.statfi');

export const schoolLayer: DistanceLayer = {
  ...common,
  id: 'school',
  pointsLayer: 'school',
  dotShape: 'square',
  dotColour: '#b10026',
  texts: placeTexts((key, params) => tp(`school.${key}`, params), credit),
};

export const upperLayer: DistanceLayer = {
  ...common,
  id: 'upper',
  pointsLayer: 'upper',
  dotShape: 'diamond',
  dotColour: '#1a1a1a',
  texts: placeTexts((key, params) => tp(`upper.${key}`, params), credit),
};
