// The grocery shop layer: OpenStreetMap's grocery shops and the road distance zones around them,
// from the shop release named in data/shops.lock.json. Loaded with the overlay.

import { ts } from '../i18n/fi-shops.ts';
import type { DistanceLayer } from './types.ts';

const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

export const shopsLayer: DistanceLayer = {
  id: 'shops',
  zonesLayer: 'zones',
  pointsLayer: 'shops',
  dotMinZoom: 8,
  listMinZoom: 9,
  dotColour: '#7a0177',
  // Our own text and a fixed link; shop names never go into the attribution.
  attribution: `© <a href="${OSM_COPYRIGHT_URL}" target="_blank" rel="noopener">OpenStreetMap contributors</a>`,
  titleField: 'name',
  detailField: 'chain',
  texts: {
    loading: ts('shops.loading'),
    distance: ts('shops.distance'),
    km: (km) => ts('shops.km', { km }),
    legend: (km) => ts('shops.legend', { km }),
    list: ts('shops.list'),
    listCount: (count) => ts('shops.listCount', { count }),
    listMore: (shown, total) => ts('shops.listMore', { shown, total }),
    zoomIn: ts('shops.zoomIn'),
    none: ts('shops.none'),
    countAnnounce: (count) => ts('shops.countAnnounce', { count }),
    unnamed: ts('shops.unnamed'),
    credit: ts('shops.credit'),
    close: ts('shops.close'),
  },
};
