// Which OpenStreetMap objects count as grocery shops, their points, and duplicate removal.

import { chainOf, looksLikeKioskOrFuel } from './chains.ts';
import { toTm35 } from './tm35fin.ts';

export type ShopKind = 'supermarket' | 'grocery' | 'convenience';
export type OsmType = 'node' | 'way' | 'relation';

export type Exclusion = 'closed' | 'fuel' | 'brand' | 'kiosk';

export type Verdict =
  | { counts: true; kind: ShopKind; chain: string | undefined }
  | { counts: false; reason: Exclusion | 'not a shop' };

const KINDS: ReadonlySet<string> = new Set(['supermarket', 'grocery', 'convenience']);

function hasKeyPrefix(tags: Readonly<Record<string, string>>, prefix: string): boolean {
  for (const key in tags) if (key.startsWith(prefix)) return true;
  return false;
}

/** Whether a place is closed: `disused:*` or `was:*` tags, or `opening_hours=closed`. */
export function isClosed(tags: Readonly<Record<string, string>>): boolean {
  return (
    hasKeyPrefix(tags, 'disused:') || hasKeyPrefix(tags, 'was:') || tags.opening_hours === 'closed'
  );
}

/** Whether an object with these tags counts as a grocery shop, and why not when it does not. */
export function classifyShop(tags: Readonly<Record<string, string>>): Verdict {
  const kind = tags.shop;
  if (kind === undefined || !KINDS.has(kind)) return { counts: false, reason: 'not a shop' };
  if (isClosed(tags)) return { counts: false, reason: 'closed' };
  if (tags.amenity === 'fuel' || hasKeyPrefix(tags, 'fuel:'))
    return { counts: false, reason: 'fuel' };
  const listed = chainOf(tags);
  const shopKind = kind as ShopKind;
  if (shopKind !== 'convenience') {
    return { counts: true, kind: shopKind, chain: listed?.name ?? tags.brand };
  }
  if (listed) return { counts: true, kind: shopKind, chain: listed.name };
  if (tags.brand !== undefined || tags['brand:wikidata'] !== undefined) {
    return { counts: false, reason: 'brand' };
  }
  if (looksLikeKioskOrFuel(tags.name)) return { counts: false, reason: 'kiosk' };
  return { counts: true, kind: shopKind, chain: undefined };
}

export interface Shop {
  type: OsmType;
  id: number;
  kind: ShopKind;
  name: string | undefined;
  chain: string | undefined;
  lon: number;
  lat: number;
}

/** The mean of a ring's points, leaving out the closing point that repeats the first. */
export function ringCentre(points: readonly (readonly [number, number])[]): [number, number] {
  const first = points[0];
  const last = points[points.length - 1];
  const closed = points.length > 1 && first && last && first[0] === last[0] && first[1] === last[1];
  const used = closed ? points.slice(0, -1) : points;
  if (used.length === 0) throw new Error('a ring without points');
  let lon = 0;
  let lat = 0;
  for (const [x, y] of used) {
    lon += x;
    lat += y;
  }
  return [lon / used.length, lat / used.length];
}

const TYPE_ORDER: Record<OsmType, number> = { node: 0, way: 1, relation: 2 };

export function compareShops(a: Shop, b: Shop): number {
  return TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.id - b.id;
}

function normalisedName(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const n = name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  return n === '' ? undefined : n;
}

/** Metres between two shops within which a node and a building are the same shop. */
export const DUPLICATE_METRES = 75;

/**
 * Removes a way or relation that is the same shop as a node: the same kind, within 75 m, and the
 * same chain or the same name. The node is kept. Returns the shops sorted by type and id, and the
 * number removed.
 */
export function removeDuplicates(shops: readonly Shop[]): { shops: Shop[]; removed: number } {
  const cell = 100;
  const grid = new Map<string, { shop: Shop; x: number; y: number }[]>();
  const nodes = shops.filter((s) => s.type === 'node');
  for (const shop of nodes) {
    const [x, y] = toTm35(shop.lon, shop.lat);
    const key = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    let list = grid.get(key);
    if (!list) grid.set(key, (list = []));
    list.push({ shop, x, y });
  }
  const kept: Shop[] = [...nodes];
  let removed = 0;
  for (const shop of shops) {
    if (shop.type === 'node') continue;
    const [x, y] = toTm35(shop.lon, shop.lat);
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    const name = normalisedName(shop.name);
    let duplicate = false;
    for (let dx = -1; dx <= 1 && !duplicate; dx++) {
      for (let dy = -1; dy <= 1 && !duplicate; dy++) {
        for (const other of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (other.shop.kind !== shop.kind) continue;
          if (Math.hypot(other.x - x, other.y - y) > DUPLICATE_METRES) continue;
          const sameChain = shop.chain !== undefined && shop.chain === other.shop.chain;
          const sameName = name !== undefined && name === normalisedName(other.shop.name);
          if (sameChain || sameName) {
            duplicate = true;
            break;
          }
        }
      }
    }
    if (duplicate) removed++;
    else kept.push(shop);
  }
  return { shops: kept.sort(compareShops), removed };
}
