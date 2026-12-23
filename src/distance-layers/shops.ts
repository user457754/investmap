// The grocery shop layer: OpenStreetMap's grocery shops and the road distance zones around them,
// from the layer release. Loaded with the overlay.

import { ts } from '../i18n/fi-shops.ts';
import type { DistanceLayer } from './types.ts';

const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
/** Every layer's zones follow OpenStreetMap's roads. Our own text and a fixed link. */
export const OSM_ATTRIBUTION = `© <a href="${OSM_COPYRIGHT_URL}" target="_blank" rel="noopener">OpenStreetMap contributors</a>`;

/** A distance as the control and the legend show it: "500 m", or "N km" from 1 km. */
export const distanceText = (km: number): string =>
  km < 1 ? ts('shops.m', { m: Math.round(km * 1000) }) : ts('shops.km', { km });

export const shopsLayer: DistanceLayer = {
  id: 'shops',
  zonesLayer: 'zones',
  pointsLayer: 'shops',
  dotMinZoom: 8,
  listMinZoom: 9,
  dotShape: 'circle',
  dotColour: '#7a0177',
  // Shop names never go into the attribution.
  attribution: OSM_ATTRIBUTION,
  idField: 'id',
  titleField: 'name',
  detailField: 'chain',
  texts: {
    loading: ts('shops.loading'),
    distance: ts('shops.distance'),
    km: distanceText,
    within: (km) => ts('shops.within', { distance: distanceText(km) }),
    list: ts('shops.list'),
    listCount: (count) => ts('shops.listCount', { count }),
    listMore: (shown, total) => ts('shops.listMore', { shown, total }),
    zoomIn: ts('shops.zoomIn'),
    none: ts('shops.none'),
    countAnnounce: (count) => ts('shops.countAnnounce', { count }),
    unnamed: ts('shops.unnamed'),
    credit: () => ts('shops.credit'),
    close: ts('shops.close'),
  },
};
