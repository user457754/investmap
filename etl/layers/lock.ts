// data/shops.lock.json: names the current grocery shop release and pins its assets by size and
// SHA-256, so the site build can download and verify them.

import type { LockedAsset } from '../locked-asset.ts';

export const SHOPS_LOCK = 'data/shops.lock.json';

export interface ShopsLockAsset extends LockedAsset {
  name: string;
}

export interface ShopsLock {
  tag: string;
  /** The OpenStreetMap replication timestamp of the extract. */
  osm: string;
  /** Number of grocery shops in the release. */
  shops: number;
  /** SHA-256 over the assets' uncompressed contents, the basis of the tag. */
  contentSha256: string;
  assets: ShopsLockAsset[];
}

/** `shops-<YYYY-MM-DD>-<first 8 hex digits of the content SHA-256>`, date in UTC. */
export function shopsReleaseTag(now: Date, contentSha256: string): string {
  return `shops-${now.toISOString().slice(0, 10)}-${contentSha256.slice(0, 8)}`;
}

/** `Grocery shops <YYYY-MM-DD>`, the date of the tag. */
export function shopsReleaseTitle(tag: string): string {
  const date = /^shops-(\d{4}-\d{2}-\d{2})-/.exec(tag)?.[1] ?? tag;
  return `Grocery shops ${date}`;
}

export function formatShopsLock(lock: ShopsLock): string {
  return `${JSON.stringify(lock, null, 2)}\n`;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Parses and checks a lock file; fails naming `label` and the first problem. */
export function parseShopsLock(json: unknown, label: string): ShopsLock {
  const fail = (what: string): never => {
    throw new Error(`${label}: ${what}`);
  };
  if (typeof json !== 'object' || json === null) return fail('not an object');
  const o = json as Record<string, unknown>;
  if (typeof o.tag !== 'string' || !/^shops-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/.test(o.tag))
    fail('bad tag');
  if (typeof o.osm !== 'string' || o.osm === '') fail('no OpenStreetMap timestamp');
  if (typeof o.shops !== 'number' || !Number.isInteger(o.shops) || o.shops < 0)
    fail('bad shop count');
  if (typeof o.contentSha256 !== 'string' || !HEX64.test(o.contentSha256))
    fail('bad contentSha256');
  if (!Array.isArray(o.assets) || o.assets.length === 0) fail('no assets');
  const assets = (o.assets as unknown[]).map((a, i) => {
    const asset = a as Record<string, unknown>;
    if (typeof asset.name !== 'string' || asset.name === '') fail(`asset ${i}: no name`);
    if (typeof asset.url !== 'string' || !asset.url.startsWith('https://'))
      fail(`asset ${i}: bad url`);
    if (typeof asset.sha256 !== 'string' || !HEX64.test(asset.sha256))
      fail(`asset ${i}: bad sha256`);
    if (typeof asset.bytes !== 'number' || !Number.isInteger(asset.bytes) || asset.bytes <= 0) {
      fail(`asset ${i}: bad size`);
    }
    return {
      name: asset.name as string,
      url: asset.url as string,
      sha256: asset.sha256 as string,
      bytes: asset.bytes as number,
    };
  });
  return {
    tag: o.tag as string,
    osm: o.osm as string,
    shops: o.shops as number,
    contentSha256: o.contentSha256 as string,
    assets,
  };
}
