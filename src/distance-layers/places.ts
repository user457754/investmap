// The texts of a layer of places other than shops: the ones every layer shares, and its own.

import type { Params } from '../i18n/index.ts';
import { ts } from '../i18n/fi-shops.ts';
import { distanceText } from './shops.ts';
import type { DistanceLayerTexts } from './types.ts';

/** The texts each layer has of its own, by the last part of their message ids. */
export type PlaceTextKey =
  'within' | 'list' | 'listCount' | 'listMore' | 'zoomIn' | 'none' | 'countAnnounce' | 'unnamed';

export function placeTexts(
  own: (key: PlaceTextKey, params?: Params) => string,
  credit: DistanceLayerTexts['credit'],
): DistanceLayerTexts {
  return {
    loading: ts('shops.loading'),
    distance: ts('shops.distance'),
    km: distanceText,
    within: (km) => own('within', { distance: distanceText(km) }),
    list: own('list'),
    listCount: (count) => own('listCount', { count }),
    listMore: (shown, total) => own('listMore', { shown, total }),
    zoomIn: own('zoomIn'),
    none: own('none'),
    countAnnounce: (count) => own('countAnnounce', { count }),
    unnamed: own('unnamed'),
    credit,
    close: ts('shops.close'),
  };
}
