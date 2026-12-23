// The texts of a school or daycare layer: the ones every layer shares, and its own by its id.

import { tp } from '../i18n/fi-places.ts';
import { ts } from '../i18n/fi-shops.ts';
import { distanceText } from './shops.ts';
import type { DistanceLayerTexts } from './types.ts';

export function placeTexts(
  id: 'school' | 'upper' | 'daycare',
  credit: DistanceLayerTexts['credit'],
): DistanceLayerTexts {
  return {
    loading: ts('shops.loading'),
    distance: ts('shops.distance'),
    km: distanceText,
    legend: (km) => tp(`${id}.legend`, { distance: distanceText(km) }),
    list: tp(`${id}.list`),
    listCount: (count) => tp(`${id}.listCount`, { count }),
    listMore: (shown, total) => tp(`${id}.listMore`, { shown, total }),
    zoomIn: tp(`${id}.zoomIn`),
    none: tp(`${id}.none`),
    countAnnounce: (count) => tp(`${id}.countAnnounce`, { count }),
    unnamed: tp(`${id}.unnamed`),
    credit,
    close: ts('shops.close'),
  };
}
