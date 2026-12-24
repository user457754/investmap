// The lock files of the distance layer releases. data/layers.lock.json names the current layer
// release, with every layer's places and zones, and pins its assets by size and SHA-256, so the
// site build can download and verify them. data/shops.lock.json is the older shop-only form,
// which the site build reads only while there is no layer lock file.

import type { LockedAsset } from '../locked-asset.ts';

export const LAYERS_LOCK = 'data/layers.lock.json';
export const SHOPS_LOCK = 'data/shops.lock.json';

const HEX64 = /^[0-9a-f]{64}$/;

export interface LayersLockAsset extends LockedAsset {
  name: string;
}

export interface LayersLock {
  tag: string;
  /** The OpenStreetMap replication timestamp of the extract. */
  osm: string;
  /** Number of places per layer id, in the release's layer order. */
  layers: Record<string, number>;
  /** The school register's statistics year, when the release has a school layer. */
  schoolYear?: number;
  /** The UTC date the daycares were read from PTV, when the release has them. */
  ptvRead?: string;
  /** SHA-256 over all assets' uncompressed contents, the basis of the tag. */
  contentSha256: string;
  assets: LayersLockAsset[];
}

/** The asset with a layer's places. */
export const pointsAssetName = (layer: string): string => `${layer}.points.geojson.gz`;
/** The asset with a layer's distance bands. */
export const zonesAssetName = (layer: string): string => `${layer}.zones.geojson.gz`;
export const SUMMARY_ASSET = 'summary.json';

/** `layers-<YYYY-MM-DD>-<first 8 hex digits of the content SHA-256>`, date in UTC. */
export function layersReleaseTag(now: Date, contentSha256: string): string {
  return `layers-${now.toISOString().slice(0, 10)}-${contentSha256.slice(0, 8)}`;
}

/** `Distance layers <YYYY-MM-DD>`, the date of the tag. */
export function layersReleaseTitle(tag: string): string {
  const date = /^layers-(\d{4}-\d{2}-\d{2})-/.exec(tag)?.[1] ?? tag;
  return `Distance layers ${date}`;
}

export function formatLayersLock(lock: LayersLock): string {
  return `${JSON.stringify(lock, null, 2)}\n`;
}

const isYear = (x: unknown): boolean =>
  typeof x === 'number' && Number.isInteger(x) && x >= 2000 && x < 2100;
const isDate = (x: unknown): boolean =>
  typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));

/** When the sources other than OpenStreetMap are from, for the layers the release has. */
export function lockedSources(
  layers: Readonly<Record<string, unknown>>,
  sources?: { schools: { year: number }; ptv: { readDate: string } },
): Pick<LayersLock, 'schoolYear' | 'ptvRead'> {
  if (!sources) return {};
  return {
    ...('school' in layers || 'upper' in layers ? { schoolYear: sources.schools.year } : {}),
    ...('daycare' in layers ? { ptvRead: sources.ptv.readDate } : {}),
  };
}

/** Parses and checks a layer lock file; fails naming `label` and the first problem. */
export function parseLayersLock(json: unknown, label: string): LayersLock {
  const fail = (what: string): never => {
    throw new Error(`${label}: ${what}`);
  };
  if (typeof json !== 'object' || json === null) return fail('not an object');
  const o = json as Record<string, unknown>;
  if (typeof o.tag !== 'string' || !/^layers-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/.test(o.tag))
    fail('bad tag');
  if (typeof o.osm !== 'string' || o.osm === '') fail('no OpenStreetMap timestamp');
  if (typeof o.layers !== 'object' || o.layers === null || Array.isArray(o.layers))
    fail('no layers');
  const layers: Record<string, number> = {};
  for (const [id, count] of Object.entries(o.layers as Record<string, unknown>)) {
    if (!/^[a-z]+$/.test(id)) fail(`bad layer id ${JSON.stringify(id)}`);
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0)
      fail(`bad count for layer ${id}`);
    layers[id] = count as number;
  }
  if (Object.keys(layers).length === 0) fail('no layers');
  const { schoolYear, ptvRead } = o;
  const hasSchools = 'school' in layers || 'upper' in layers;
  if (hasSchools ? !isYear(schoolYear) : schoolYear !== undefined) fail('bad school register year');
  if ('daycare' in layers ? !isDate(ptvRead) : ptvRead !== undefined) fail('bad PTV read date');
  if (typeof o.contentSha256 !== 'string' || !HEX64.test(o.contentSha256))
    fail('bad contentSha256');
  const assets = parseAssets(o.assets, fail);
  const names = new Set(assets.map((a) => a.name));
  for (const id of Object.keys(layers)) {
    for (const name of [pointsAssetName(id), zonesAssetName(id)]) {
      if (!names.has(name)) fail(`no asset ${name}`);
    }
  }
  if (!names.has(SUMMARY_ASSET)) fail(`no asset ${SUMMARY_ASSET}`);
  return {
    tag: o.tag as string,
    osm: o.osm as string,
    layers,
    ...(schoolYear === undefined ? {} : { schoolYear: schoolYear as number }),
    ...(ptvRead === undefined ? {} : { ptvRead: ptvRead as string }),
    contentSha256: o.contentSha256 as string,
    assets,
  };
}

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

/** Parses and checks a shop lock file; fails naming `label` and the first problem. */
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
  const assets = parseAssets(o.assets, fail);
  return {
    tag: o.tag as string,
    osm: o.osm as string,
    shops: o.shops as number,
    contentSha256: o.contentSha256 as string,
    assets,
  };
}

function parseAssets(value: unknown, fail: (what: string) => never): LayersLockAsset[] {
  if (!Array.isArray(value) || value.length === 0) fail('no assets');
  return (value as unknown[]).map((a, i) => {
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
      name: asset.name,
      url: asset.url,
      sha256: asset.sha256,
      bytes: asset.bytes,
    };
  });
}
