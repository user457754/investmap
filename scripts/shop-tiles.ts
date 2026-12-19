// The grocery shop overlay's tiles, built into dist/k/<hash>/{z}/{x}/{y}.pbf (zoom 4-10,
// uncompressed) from the shop release named in data/shops.lock.json:
//   layer `zones`: non-overlapping road distance bands, property `km` 1-20, and 21 for the rest of
//                  Finland (from releases that have it)
//   layer `shops`: the shop points with `type`, `id`, `name` and `chain`, from zoom 8
// The assets are downloaded and checked against the lock file like the statistics bundle, and
// their content is checked before tiles are made. The build never contacts OpenStreetMap.
//
// The shop data is a derived database of OpenStreetMap under ODbL 1.0, and so are the tiles.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { ensureLockedAsset } from '../etl/locked-asset.ts';
import { parseShopsLock, SHOPS_LOCK, type ShopsLock } from '../etl/shops/lock.ts';
import type { Run } from './build-data.ts';
import type { ShopsManifest } from '../src/core/data-manifest.ts';
import { distanceLayer } from '../src/core/distance-layers.ts';
import { LAT_RANGE, LON_RANGE } from '../src/core/link-state.ts';
import { shopsLayer } from '../src/distance-layers/shops.ts';
import { TILE_ZOOM } from '../src/distance-layers/style.ts';

/**
 * tippecanoe options. The zone bands share their edges, so shared borders are detected and
 * simplified alike, and features of one band in a tile are merged. Tiles over 190,000 bytes
 * (about 100 KB gzip) are made again with less detail, down to detail 7; no feature is dropped.
 * Simplification is stronger below the maximum zoom, where the 100 m raster steps do not show.
 */
export const SHOP_TILE_ARGS: readonly string[] = [
  `-Z${TILE_ZOOM.min}`,
  `-z${TILE_ZOOM.max}`,
  '--detect-shared-borders',
  '--coalesce',
  '--simplification=20',
  '--simplification-at-maximum-zoom=4',
  '--low-detail=10',
  '--minimum-detail=7',
  '--maximum-tile-bytes=190000',
  '--no-tile-compression',
  '--force',
  '--quiet',
];

export const SHOP_ASSETS = ['shops.geojson.gz', 'zones.geojson.gz'] as const;

/** Reads data/shops.lock.json, or returns null when the project has no shop release yet. */
export function readShopsLock(root: string): ShopsLock | null {
  const path = join(root, SHOPS_LOCK);
  if (!existsSync(path)) return null;
  return parseShopsLock(JSON.parse(readFileSync(path, 'utf8')), SHOPS_LOCK);
}

interface ShopFeature {
  type?: unknown;
  properties?: Record<string, unknown> | null;
  geometry?: { type?: unknown; coordinates?: unknown } | null;
}

const inside = (lon: unknown, lat: unknown): boolean =>
  typeof lon === 'number' &&
  typeof lat === 'number' &&
  lon >= LON_RANGE[0] &&
  lon <= LON_RANGE[1] &&
  lat >= LAT_RANGE[0] &&
  lat <= LAT_RANGE[1];

const SHOP_KM_MIN = distanceLayer('shops')?.min ?? 1;
const SHOP_KM_MAX = distanceLayer('shops')?.max ?? 20;
/** The band of the places beyond 20 km by road, or further than 300 m from a road. */
export const BEYOND_BAND = SHOP_KM_MAX + 1;

/**
 * Checks the unpacked shop data against the lock file: the shop count, every shop a point in
 * Finland with an id, and a zone for every whole km; the band beyond 20 km is optional. Returns the problems, empty when it passes.
 */
export function checkShopAssets(lock: ShopsLock, shopsText: string, zonesText: string): string[] {
  const problems: string[] = [];
  let features: ShopFeature[];
  try {
    features = (JSON.parse(shopsText) as { features?: ShopFeature[] }).features ?? [];
  } catch {
    return ['shops.geojson is not valid JSON'];
  }
  if (features.length !== lock.shops) {
    problems.push(`shops.geojson has ${features.length} shops, the lock file says ${lock.shops}`);
  }
  const bad = features.filter((f) => {
    const c = f.geometry?.coordinates;
    const id = f.properties?.['id'];
    return (
      f.geometry?.type !== 'Point' ||
      !Array.isArray(c) ||
      !inside(c[0], c[1]) ||
      (typeof id !== 'number' && typeof id !== 'string')
    );
  });
  if (bad.length > 0) {
    problems.push(`${bad.length} shops are not points in Finland with an id`);
  }
  const bands = new Set<number>();
  for (const m of zonesText.matchAll(/"km":\s*(\d+)/g)) bands.add(Number(m[1]));
  const missing: number[] = [];
  for (let km = SHOP_KM_MIN; km <= SHOP_KM_MAX; km++) if (!bands.has(km)) missing.push(km);
  if (missing.length > 0)
    problems.push(`no zone for ${missing.map((km) => `${km} km`).join(', ')}`);
  // Band 21 covers the rest of Finland beyond 20 km; releases before it lack it, and then places
  // beyond 20 km are simply not dimmed.
  const extra = [...bands].filter((km) => km < SHOP_KM_MIN || km > BEYOND_BAND);
  if (extra.length > 0) problems.push(`zones of unexpected distances: ${extra.join(', ')} km`);
  return problems;
}

/** The shops with tippecanoe's per-feature minimum zoom, so dots are in the tiles from zoom 8. */
export function shopsWithMinZoom(shopsText: string): string {
  const json = JSON.parse(shopsText) as { features: Record<string, unknown>[] };
  for (const f of json.features) f['tippecanoe'] = { minzoom: shopsLayer.dotMinZoom };
  return JSON.stringify(json);
}

export interface ShopTilesOptions {
  root: string;
  /** A fresh directory for the unpacked assets and the tiles before they are moved into place. */
  work: string;
  run: Run;
  fetch?: typeof fetch;
  /** Content hash of a directory, the same as the area tiles use. */
  hashDirectory: (dir: string) => string;
  distDir: string;
}

/**
 * Downloads and checks the locked shop assets and builds the tiles into dist/k/<hash>/. Returns
 * the manifest entry, or undefined when the project has no shop lock file.
 */
export async function buildShopTiles(
  options: ShopTilesOptions,
): Promise<ShopsManifest | undefined> {
  const lock = readShopsLock(options.root);
  if (!lock) return undefined;
  const texts: Record<string, string> = {};
  for (const name of SHOP_ASSETS) {
    const asset = lock.assets.find((a) => a.name === name);
    if (!asset) throw new Error(`${SHOPS_LOCK} has no ${name}`);
    const path = await ensureLockedAsset(
      asset,
      join(options.root, '.cache', 'shops-release'),
      `shop asset ${name}`,
      options.fetch,
    );
    texts[name] = gunzipSync(readFileSync(path)).toString('utf8');
  }
  const shopsText = texts['shops.geojson.gz'] ?? '';
  const zonesText = texts['zones.geojson.gz'] ?? '';
  const problems = checkShopAssets(lock, shopsText, zonesText);
  if (problems.length > 0) {
    throw new Error(
      `shop release ${lock.tag} fails ${problems.length} checks:\n- ${problems.join('\n- ')}`,
    );
  }

  const shopsPath = join(options.work, 'shops.geojson');
  const zonesPath = join(options.work, 'zones.geojson');
  writeFileSync(shopsPath, shopsWithMinZoom(shopsText));
  writeFileSync(zonesPath, zonesText);
  const tilesTmp = join(options.work, 'shop-tiles');
  await options.run('tippecanoe', [
    ...SHOP_TILE_ARGS,
    '-e',
    tilesTmp,
    '-L',
    `zones:${zonesPath}`,
    '-L',
    `shops:${shopsPath}`,
  ]);
  rmSync(join(tilesTmp, 'metadata.json'), { force: true });

  const hash = options.hashDirectory(tilesTmp).slice(0, 8);
  rmSync(join(options.distDir, 'k'), { recursive: true, force: true });
  mkdirSync(join(options.distDir, 'k'), { recursive: true });
  renameSync(tilesTmp, join(options.distDir, 'k', hash));
  return { tiles: `k/${hash}/{z}/{x}/{y}.pbf` };
}
