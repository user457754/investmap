// The grocery shop layer: the shops OpenStreetMap maps as supermarkets, grocery shops and
// convenience stores, with fuel station shops, kiosks and closed shops left out and a node and
// its building counted once.

import { checkShopPoints } from './check.ts';
import type { Layer, LayerPoint } from './layer.ts';
import { writeShops } from './polygons.ts';
import { removeDuplicates, type Shop } from './select.ts';

/** [west, south, east, north] of the points, or undefined when there are none. */
export function pointBounds(
  points: readonly LayerPoint[],
): [number, number, number, number] | undefined {
  if (points.length === 0) return undefined;
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    box[0] = Math.min(box[0], p.lon);
    box[1] = Math.min(box[1], p.lat);
    box[2] = Math.max(box[2], p.lon);
    box[3] = Math.max(box[3], p.lat);
  }
  return box;
}

export const shopLayer: Layer<Shop> = {
  id: 'shops',
  label: 'Ruokakaupat',
  points: ({ loaded }) => removeDuplicates(loaded.shops).shops,
  check: (points, previous) =>
    checkShopPoints({
      shopCount: points.length,
      previousCount: previous,
      shopBounds: pointBounds(points),
    }),
  nameOf: (shop) => shop.name ?? shop.chain,
  write: writeShops,
};
