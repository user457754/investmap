// The distance layers' tiles (grocery shops, schools, daycares, stations, stops), one tile set per layer, built into
// dist/k/<hash>/{z}/{x}/{y}.pbf (zoom 4-10, uncompressed) from the release named in
// data/layers.lock.json:
//   layer `zones`: non-overlapping road distance bands, property `km` 0.5 and 1-20, and 21 for the
//                  rest of Finland (0.5 and 21 from releases that have them), cut along the postal code area borders,
//                  with each piece's area in `pno` (the area tiles' feature id) and its
//                  municipality in `kunta` (the municipality tiles' feature id), so that the map
//                  can outline a band only inside chosen areas or municipalities; pieces outside
//                  every area (sea) are dropped
//   layer `<id>`:  the layer's places with the release's fields (for shops `type`, `id`, `name`
//                  and `chain`), from zoom 8
// The assets are downloaded and checked against the lock file like the statistics bundle, and
// their content is checked before tiles are made. A layer the release does not have is left out.
// The build never contacts OpenStreetMap, the school register, PTV or the timetable sources.
//
// Every layer's zones derive from OpenStreetMap under ODbL 1.0, and so do the tiles.

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { ensureLockedAsset } from '../etl/locked-asset.ts';
import {
  LAYERS_LOCK,
  parseLayersLock,
  pointsAssetName,
  zonesAssetName,
  type LayersLockAsset,
} from '../etl/layers/lock.ts';
import type { Run } from './build-data.ts';
import type { LayerTiles } from '../src/core/data-manifest.ts';
import { LAYER_IDS, LAYER_STEPS, type LayerId } from '../src/core/distance-layers.ts';
import { releasePage, type PlacesSource, type TransitSource } from '../src/core/sources.ts';
import { LAT_RANGE, LON_RANGE } from '../src/core/link-state.ts';
import { shopsLayer } from '../src/distance-layers/shops.ts';
import { TILE_ZOOM } from '../src/distance-layers/style.ts';

/**
 * tippecanoe options. The zone bands share their edges, so shared borders are detected and
 * simplified alike, and features of one band in a tile are merged. Tiles over 190,000 bytes
 * (about 100 KB gzip) are made again with less detail, down to detail 7; no feature is dropped.
 * Simplification is stronger below the maximum zoom, where the 100 m raster steps do not show.
 */
export const LAYER_TILE_ARGS: readonly string[] = [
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

/** One layer of the locked release: its number of places and its two assets. */
export interface LockedLayer {
  id: LayerId;
  count: number;
  points: LayersLockAsset;
  zones: LayersLockAsset;
}

export interface LayerRelease {
  tag: string;
  /** The OpenStreetMap replication timestamp of the extract. */
  osm: string;
  /** The school register's year and the PTV read date, with the layers made from them. */
  schoolYear?: number;
  ptvRead?: string;
  /** The date the timetables were read, with the stations or stops. */
  transitRead?: string;
  /** The layers the release has, in the order of the switches. */
  layers: LockedLayer[];
}

/** The layer release locked in data/layers.lock.json; null when the project has no such file. */
export function readLayerRelease(root: string): LayerRelease | null {
  const path = join(root, LAYERS_LOCK);
  if (!existsSync(path)) return null;
  const lock = parseLayersLock(JSON.parse(readFileSync(path, 'utf8')), LAYERS_LOCK);
  const { tag, osm, layers, assets, schoolYear, ptvRead, transitRead } = lock;
  const asset = (name: string) => {
    const found = assets.find((a) => a.name === name);
    if (!found) throw new Error(`${LAYERS_LOCK} has no ${name}`);
    return found;
  };
  return {
    tag,
    osm,
    ...(schoolYear === undefined ? {} : { schoolYear }),
    ...(ptvRead === undefined ? {} : { ptvRead }),
    ...(transitRead === undefined ? {} : { transitRead }),
    layers: LAYER_IDS.flatMap((id) => {
      const count = layers[id];
      if (count === undefined) return [];
      return [{ id, count, points: asset(pointsAssetName(id)), zones: asset(zonesAssetName(id)) }];
    }),
  };
}

/** What the about view tells of the release's schools and daycares; undefined without either. */
export function placesSource(release: LayerRelease): PlacesSource | undefined {
  const { tag, osm, layers, schoolYear, ptvRead } = release;
  const count = (id: LayerId) => layers.find((l) => l.id === id)?.count;
  const [school, upper, daycare] = [count('school'), count('upper'), count('daycare')];
  const [first] = layers;
  if (!first || (schoolYear === undefined && ptvRead === undefined)) return undefined;
  return {
    tag,
    osm,
    url: releasePage(first.points.url),
    ...(schoolYear === undefined
      ? {}
      : { schools: { year: schoolYear, school: school ?? 0, upper: upper ?? 0 } }),
    ...(ptvRead === undefined ? {} : { daycares: { read: ptvRead, count: daycare ?? 0 } }),
  };
}

/** What the about view tells of the release's stations and stops; undefined without either. */
export function transitSource(release: LayerRelease): TransitSource | undefined {
  const { tag, osm, layers, transitRead } = release;
  const [rail, tram] = (['rail', 'tram'] as const).map((id) => layers.find((l) => l.id === id));
  const first = rail ?? tram;
  if (!first || transitRead === undefined) return undefined;
  return {
    tag,
    osm,
    url: releasePage(first.points.url),
    read: transitRead,
    ...(rail ? { rail: rail.count } : {}),
    ...(tram ? { tram: tram.count } : {}),
  };
}

/** The property that identifies a place in each layer's points asset. */
const ID_PROPERTY: Record<LayerId, string> = {
  shops: 'id',
  school: 'code',
  upper: 'code',
  daycare: 'source_id',
  rail: 'id',
  tram: 'id',
};

interface PlaceFeature {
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

/** The whole km every release has a band for, 1 to 20. */
const WHOLE_KM = LAYER_STEPS.filter((km) => Number.isInteger(km));
/** The steps shorter than 1 km, 0.5, which releases before it lack. */
const PART_KM = LAYER_STEPS.filter((km) => !Number.isInteger(km));
/** The band of the places beyond 20 km by road, or further than 300 m from a road. */
export const BEYOND_BAND = (WHOLE_KM.at(-1) ?? 20) + 1;

/** The `km` labels of the zone bands in the unpacked zones. */
export function zoneBands(zonesText: string): Set<number> {
  const bands = new Set<number>();
  for (const m of zonesText.matchAll(/"km":\s*(-?\d+(?:\.\d+)?)/g)) bands.add(Number(m[1]));
  return bands;
}

/** The shortest distance the zones have a band for: 0.5, or 1 for releases before band 0.5. */
export function layerMinKm(zonesText: string): number {
  const bands = zoneBands(zonesText);
  return LAYER_STEPS.find((km) => bands.has(km)) ?? 1;
}

/**
 * Checks a layer's unpacked data against the lock file: the number of places, every place a point
 * in Finland with an id, and a zone for every whole km from 1 to 20; the 500 m band and the band
 * beyond 20 km are optional. Returns the problems, each naming the layer; empty when it passes.
 */
export function checkLayerAssets(
  { id, count }: Pick<LockedLayer, 'id' | 'count'>,
  pointsText: string,
  zonesText: string,
): string[] {
  const problems: string[] = [];
  let features: PlaceFeature[];
  try {
    features = (JSON.parse(pointsText) as { features?: PlaceFeature[] }).features ?? [];
  } catch {
    return [`${id}: the places are not valid JSON`];
  }
  if (features.length !== count) {
    problems.push(`${id}: ${features.length} places, the lock file says ${count}`);
  }
  const bad = features.filter((f) => {
    const c = f.geometry?.coordinates;
    const own = f.properties?.[ID_PROPERTY[id]];
    return (
      f.geometry?.type !== 'Point' ||
      !Array.isArray(c) ||
      !inside(c[0], c[1]) ||
      (typeof own !== 'number' && (typeof own !== 'string' || own === ''))
    );
  });
  if (bad.length > 0) {
    problems.push(`${id}: ${bad.length} places are not points in Finland with an id`);
  }
  const bands = zoneBands(zonesText);
  const missing = WHOLE_KM.filter((km) => !bands.has(km));
  if (missing.length > 0)
    problems.push(`${id}: no zone for ${missing.map((km) => `${km} km`).join(', ')}`);
  // Band 21 covers the rest of Finland beyond 20 km; releases before it lack it, and then places
  // beyond 20 km are simply not dimmed. Releases before band 0.5 lack it too, and then the
  // distance control starts at 1 km.
  const known = new Set([...PART_KM, ...WHOLE_KM, BEYOND_BAND]);
  const extra = [...bands].filter((km) => !known.has(km));
  if (extra.length > 0)
    problems.push(`${id}: zones of unexpected distances: ${extra.join(', ')} km`);
  return problems;
}

/** The places with tippecanoe's per-feature minimum zoom, so dots are in the tiles from zoom 8. */
export function withMinZoom(pointsText: string): string {
  const json = JSON.parse(pointsText) as { features: Record<string, unknown>[] };
  for (const f of json.features) f['tippecanoe'] = { minzoom: shopsLayer.dotMinZoom };
  return JSON.stringify(json);
}

/**
 * The SQL that cuts the zone bands along the postal code area borders: each band and area that
 * meet give one piece, found through the areas' spatial index, with the codes of the area and its
 * municipality as numbers.
 */
export const SPLIT_SQL =
  'SELECT z.km AS km, CAST(a.posti_alue AS INTEGER) AS pno, CAST(a.kunta AS INTEGER) AS kunta, ' +
  'ST_Intersection(z.GEOMETRY, a.GEOMETRY) AS geometry ' +
  'FROM zones z JOIN areas a ON a.ROWID IN (' +
  "SELECT ROWID FROM SpatialIndex WHERE f_table_name = 'areas' AND search_frame = z.GEOMETRY) " +
  'WHERE ST_Intersects(z.GEOMETRY, a.GEOMETRY)';

/**
 * Cuts the zones in `zonesPath` along the areas in `areasPath` (GeoJSON with `posti_alue` and `kunta`) into
 * `outPath`, with GDAL's ogr2ogr and SpatiaLite: both are loaded into one database in `work`, and
 * the pieces written one part each, with 5 decimals (about 1 m).
 */
export async function splitZones(
  run: Run,
  zonesPath: string,
  areasPath: string,
  outPath: string,
  work: string,
): Promise<void> {
  const db = join(work, 'split.sqlite');
  rmSync(db, { force: true });
  await run('ogr2ogr', ['-f', 'SQLite', '-dsco', 'SPATIALITE=YES', '-nln', 'zones', db, zonesPath]);
  await run('ogr2ogr', ['-update', '-nln', 'areas', '-select', 'posti_alue,kunta', db, areasPath]);
  rmSync(outPath, { force: true });
  await run('ogr2ogr', [
    '-f',
    'GeoJSON',
    '-sql',
    SPLIT_SQL,
    '-nln',
    'zones',
    '-nlt',
    'MULTIPOLYGON',
    '-explodecollections',
    '-lco',
    'COORDINATE_PRECISION=5',
    outPath,
    db,
  ]);
  rmSync(db, { force: true });
}

/** Fails unless GDAL's ogr2ogr can be run. */
export async function checkOgr2ogr(run: Run): Promise<void> {
  try {
    await run('ogr2ogr', ['--version']);
  } catch {
    throw new Error('ogr2ogr (GDAL with SpatiaLite, Debian package gdal-bin) is required');
  }
}

export interface LayerTilesOptions {
  root: string;
  /** A fresh directory for the unpacked assets and the tiles before they are moved into place. */
  work: string;
  run: Run;
  fetch?: typeof fetch;
  /** Content hash of a directory, the same as the area tiles use. */
  hashDirectory: (dir: string) => string;
  distDir: string;
  /** The postal code areas (GeoJSON with `posti_alue` and `kunta`) the zones are cut along. */
  areasPath: string;
  /** Names the areas' version in the cache key of the cut zones, e.g. the geometry's SHA-256. */
  areasKey: string;
}

/** Cuts a layer's zones, or returns the kept result: cutting takes minutes. */
async function cutZones(
  options: LayerTilesOptions,
  { id, zones }: LockedLayer,
  splitDir: string,
): Promise<string> {
  // The result is kept for the same zones, areas and cut.
  const key = createHash('sha256')
    .update(`${zones.sha256} ${options.areasKey} ${SPLIT_SQL}`)
    .digest('hex')
    .slice(0, 16);
  const path = join(splitDir, `zones.${key}.geojson`);
  if (existsSync(path)) return path;
  await checkOgr2ogr(options.run);
  const tmp = join(options.work, `${id}.zones-split.geojson`);
  const zonesPath = join(options.work, `${id}.zones.geojson`);
  await splitZones(options.run, zonesPath, options.areasPath, tmp, options.work);
  renameSync(tmp, path);
  return path;
}

/**
 * Downloads and checks every layer of the locked release, then builds one tile set per layer into
 * dist/k/<hash>/. Returns the manifest entries by layer id, empty without a lock file.
 */
export async function buildLayerTiles(
  options: LayerTilesOptions,
): Promise<Partial<Record<LayerId, LayerTiles>>> {
  const { work, distDir } = options;
  const release = readLayerRelease(options.root);
  const out: Partial<Record<LayerId, LayerTiles>> = {};
  if (!release) return out;

  // Every layer is checked before any tiles are made.
  const problems: string[] = [];
  const minKm = new Map<LayerId, number>();
  for (const layer of release.layers) {
    const text = async (asset: LayersLockAsset): Promise<string> => {
      const cache = join(options.root, '.cache', 'layers-release');
      const label = `layer asset ${asset.name}`;
      const path = await ensureLockedAsset(asset, cache, label, options.fetch);
      return gunzipSync(readFileSync(path)).toString('utf8');
    };
    const points = await text(layer.points);
    const zones = await text(layer.zones);
    const own = checkLayerAssets(layer, points, zones);
    problems.push(...own);
    if (own.length > 0) continue;
    minKm.set(layer.id, layerMinKm(zones));
    writeFileSync(join(work, `${layer.id}.points.geojson`), withMinZoom(points));
    writeFileSync(join(work, `${layer.id}.zones.geojson`), zones);
  }
  if (problems.length > 0) {
    throw new Error(
      `layer release ${release.tag} fails ${problems.length} checks:\n- ${problems.join('\n- ')}`,
    );
  }

  const splitDir = join(options.root, '.cache', 'shop-split');
  mkdirSync(splitDir, { recursive: true });
  const kept = new Set<string>();
  rmSync(join(distDir, 'k'), { recursive: true, force: true });
  mkdirSync(join(distDir, 'k'), { recursive: true });
  for (const layer of release.layers) {
    const { id } = layer;
    const splitPath = await cutZones(options, layer, splitDir);
    kept.add(basename(splitPath));
    const tilesTmp = join(work, `${id}-tiles`);
    await options.run('tippecanoe', [
      ...LAYER_TILE_ARGS,
      '-e',
      tilesTmp,
      '-L',
      `zones:${splitPath}`,
      '-L',
      `${id}:${join(work, `${id}.points.geojson`)}`,
    ]);
    rmSync(join(tilesTmp, 'metadata.json'), { force: true });
    const hash = options.hashDirectory(tilesTmp).slice(0, 8);
    // Two layers with the same tiles share them.
    const dir = join(distDir, 'k', hash);
    if (!existsSync(dir)) renameSync(tilesTmp, dir);
    out[id] = { tiles: `k/${hash}/{z}/{x}/{y}.pbf`, minKm: minKm.get(id) ?? 1 };
  }
  // The cut zones of earlier releases are not needed any more.
  for (const file of readdirSync(splitDir)) {
    if (!kept.has(file)) rmSync(join(splitDir, file), { force: true });
  }
  return out;
}
