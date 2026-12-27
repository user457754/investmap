// The distance layers' tiles (grocery shops, schools, daycares, stations, stops), built into
// dist/k/<hash>/{z}/{x}/{y}.pbf (zoom 4-10, uncompressed) from the release named in
// data/layers.lock.json. The railway stations, metro stations and tram stops share one tile set,
// since the site can hold only so many files; every other layer has its own. Each layer has:
//   layer `zones`: (`<id>-zones` in the shared tiles) non-overlapping road distance bands,
//                  property `km` with the distances the map offers, and 21 for the rest of
//                  Finland. The bands within the longest distance are cut along the postal code
//                  area borders, with each piece's area in `pno` (the area tiles' feature id) and
//                  its municipality in `kunta` (the municipality tiles' feature id), so that the
//                  map can outline a band only inside chosen areas or municipalities. The rest is
//                  never outlined: it is cut along the municipalities only, without `pno`, which
//                  keeps the far zooms' tiles within the size limit. Pieces outside every area
//                  (sea) are dropped
//   layer `<id>`:  the layer's places with the release's fields (for shops `type`, `id`, `name`
//                  and `chain`), from zoom 8, the bus stops from zoom 10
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
  comparableCounts,
  LAYERS_LOCK,
  parseLayersLock,
  pointsAssetName,
  zonesAssetName,
  type LayersLockAsset,
} from '../etl/layers/lock.ts';
import type { Run } from './build-data.ts';
import { MERGE_SQL } from './kunta-tiles.ts';
import type { LayerTiles } from '../src/core/data-manifest.ts';
import {
  dataSteps,
  DISTANCE_STEPS,
  LAYER_IDS,
  TRANSIT_IDS,
  type LayerId,
} from '../src/core/distance-layers.ts';
import { releasePage, type PlacesSource, type TransitSource } from '../src/core/sources.ts';
import { LAT_RANGE, LON_RANGE } from '../src/core/link-state.ts';
import { busLayer } from '../src/distance-layers/rail.ts';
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

/**
 * The size from which a tile of the shared set is made again with less detail. The three layers
 * repeat the postal code areas beyond their zones, and such tiles compress less: about 184,000
 * bytes are 105 KB gzip. Stronger simplification does not make them smaller.
 */
export const SHARED_TILE_BYTES = '--maximum-tile-bytes=170000';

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

/**
 * The layer release locked in data/layers.lock.json; null when the project has no such file. The
 * `tram` layer of releases without `metro` holds the metro stations too, so it is left out.
 */
export function readLayerRelease(root: string): LayerRelease | null {
  const path = join(root, LAYERS_LOCK);
  if (!existsSync(path)) return null;
  const lock = parseLayersLock(JSON.parse(readFileSync(path, 'utf8')), LAYERS_LOCK);
  const { tag, osm, assets, schoolYear, ptvRead, transitRead } = lock;
  const layers = comparableCounts(lock.layers);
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
  const own = TRANSIT_IDS.flatMap((id) => layers.find((l) => l.id === id) ?? []);
  const [first] = own;
  if (!first || transitRead === undefined) return undefined;
  return {
    tag,
    osm,
    url: releasePage(first.points.url),
    read: transitRead,
    ...Object.fromEntries(own.map(({ id, count }) => [id, count])),
  };
}

/** The property that identifies a place in each layer's points asset. */
const ID_PROPERTY: Record<LayerId, string> = {
  shops: 'id',
  school: 'code',
  upper: 'code',
  daycare: 'source_id',
  rail: 'id',
  metro: 'id',
  tram: 'id',
  bus: 'id',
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

/** The band of the places beyond the layer's longest distance, or further than 300 m from a road. */
export const BEYOND_BAND = 21;
/**
 * Every distance a release may have a band for: the shared list, and the whole kilometres to 20 of
 * releases from before it, of which the map uses the ones it offers.
 */
const KNOWN_BANDS = new Set([
  ...DISTANCE_STEPS,
  ...Array.from({ length: 20 }, (_, i) => i + 1),
  BEYOND_BAND,
]);

/**
 * The bands every release has for a layer. Those below 1 km came later, and so did the 10 km band
 * of the public transport layers.
 */
const requiredBands = (id: LayerId): number[] => {
  const longest = TRANSIT_IDS.some((t) => t === id) ? 5 : 10;
  return dataSteps(id).filter((km) => km >= 1 && km <= longest);
};

/** The `km` labels of the zone bands in the unpacked zones. */
export function zoneBands(zonesText: string): Set<number> {
  const bands = new Set<number>();
  for (const m of zonesText.matchAll(/"km":\s*(-?\d+(?:\.\d+)?)/g)) bands.add(Number(m[1]));
  return bands;
}

/** The shortest and the longest of the offered distances that the zones have a band for. */
export function layerRange(zonesText: string): { minKm: number; maxKm: number } {
  const bands = zoneBands(zonesText);
  const covered = DISTANCE_STEPS.filter((km) => bands.has(km));
  return { minKm: covered[0] ?? 1, maxKm: covered.at(-1) ?? 1 };
}

/**
 * Checks a layer's unpacked data against the lock file: the number of places, every place a point
 * in Finland with an id, and a zone for every distance that all releases have; the band beyond the
 * last distance is optional. Returns the problems, each naming the layer; empty when it passes.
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
  const missing = requiredBands(id).filter((km) => !bands.has(km));
  if (missing.length > 0)
    problems.push(`${id}: no zone for ${missing.map((km) => `${km} km`).join(', ')}`);
  // Band 21 covers the rest of Finland; releases before it lack it, and then places beyond the
  // last distance are simply not dimmed. Without the shortest bands the distance control starts
  // at the first one there is.
  const extra = [...bands].filter((km) => !KNOWN_BANDS.has(km));
  if (extra.length > 0)
    problems.push(`${id}: zones of unexpected distances: ${extra.join(', ')} km`);
  return problems;
}

/**
 * The places with tippecanoe's per-feature minimum zoom: dots are in the tiles from zoom 8, and
 * the bus stops, ten times as many as any other layer's places, from zoom 10.
 */
export function withMinZoom(id: LayerId, pointsText: string): string {
  const { dotMinZoom } = id === 'bus' ? busLayer : shopsLayer;
  const json = JSON.parse(pointsText) as { features: Record<string, unknown>[] };
  for (const f of json.features) f['tippecanoe'] = { minzoom: dotMinZoom };
  return JSON.stringify(json);
}

/** Cuts the zones that meet `bands` along the shapes of `table`, one piece per `band` and shape. */
const cutSql = (table: string, band: string, pno: string, bands: string): string =>
  `SELECT ${band} AS km, ${pno} AS pno, CAST(a.kunta AS INTEGER) AS kunta, ` +
  'ST_Union(ST_Intersection(z.GEOMETRY, a.GEOMETRY)) AS geometry ' +
  `FROM zones z JOIN ${table} a ON a.ROWID IN (` +
  `SELECT ROWID FROM SpatialIndex WHERE f_table_name = '${table}' AND search_frame = z.GEOMETRY) ` +
  `WHERE ${bands} AND ST_Intersects(z.GEOMETRY, a.GEOMETRY) GROUP BY 1, a.ROWID`;

const LONGEST_STEP = Math.max(...DISTANCE_STEPS);

/**
 * The SQL that cuts the zone bands, found through the shapes' spatial index. The bands up to the
 * longest distance are cut along the postal code areas, one piece per distance the map offers, with
 * the codes of the area and its municipality as numbers. Everything beyond it only fades, whatever
 * area it is in, so it is one band cut along the municipalities. Fewer and larger pieces keep the
 * tiles small; in a tile that is too big, the small pieces are lost and leave gaps.
 */
export const SPLIT_SQL =
  cutSql(
    'areas',
    `CAST(CASE ${DISTANCE_STEPS.map((km) => `WHEN z.km <= ${km} THEN ${km}`).join(' ')} END AS REAL)`,
    'CAST(a.posti_alue AS INTEGER)',
    `z.km <= ${LONGEST_STEP}`,
  ) +
  ' UNION ALL ' +
  cutSql('municipalities', `CAST(${BEYOND_BAND} AS REAL)`, 'NULL', `z.km > ${LONGEST_STEP}`);

/**
 * Cuts the zones in `zonesPath` along the areas in `areasPath` (GeoJSON with `posti_alue` and `kunta`)
 * and their municipalities into `outPath`, with GDAL's ogr2ogr and SpatiaLite: all are loaded into
 * one database in `work`, and the pieces written one part each, with 5 decimals (about 1 m).
 */
export async function splitZones(
  run: Run,
  zonesPath: string,
  areasPath: string,
  outPath: string,
  work: string,
): Promise<void> {
  const db = join(work, 'split.sqlite');
  const municipalities = join(work, 'municipalities.geojson');
  const polygons = ['-nlt', 'MULTIPOLYGON'];
  rmSync(db, { force: true });
  rmSync(outPath, { force: true });
  rmSync(municipalities, { force: true });
  await run('ogr2ogr', ['-f', 'SQLite', '-dsco', 'SPATIALITE=YES', '-nln', 'zones', db, zonesPath]);
  await run('ogr2ogr', ['-update', '-nln', 'areas', '-select', 'posti_alue,kunta', db, areasPath]);
  await run('ogr2ogr', ['-f', 'GeoJSON', '-sql', MERGE_SQL, ...polygons, municipalities, db]);
  await run('ogr2ogr', ['-update', '-nln', 'municipalities', ...polygons, db, municipalities]);
  await run('ogr2ogr', [
    '-f',
    'GeoJSON',
    '-sql',
    SPLIT_SQL,
    '-nln',
    'zones',
    ...polygons,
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

/** The layers that share one tile set. They are small, and a tile set is about 2,000 files. */
const SHARED: readonly LayerId[] = ['rail', 'metro', 'tram'];

/** The layers of each tile set, in the order of the switches. */
function tileSets(layers: readonly LockedLayer[]): LockedLayer[][] {
  const shared = layers.filter((l) => SHARED.includes(l.id));
  return layers.flatMap((l) => (l === shared[0] ? [shared] : shared.includes(l) ? [] : [[l]]));
}

/**
 * Downloads and checks every layer of the locked release, then builds its tile sets into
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
  const ranges = new Map<LayerId, ReturnType<typeof layerRange>>();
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
    ranges.set(layer.id, layerRange(zones));
    writeFileSync(join(work, `${layer.id}.points.geojson`), withMinZoom(layer.id, points));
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
  for (const layers of tileSets(release.layers)) {
    const inputs: string[] = [];
    // The zones' tile layer: with several layers in one set, each needs a name of its own.
    const zonesName = (id: LayerId): string => (SHARED.includes(id) ? `${id}-zones` : 'zones');
    for (const layer of layers) {
      const { id } = layer;
      const splitPath = await cutZones(options, layer, splitDir);
      kept.add(basename(splitPath));
      inputs.push('-L', `${zonesName(id)}:${splitPath}`);
      inputs.push('-L', `${id}:${join(work, `${id}.points.geojson`)}`);
    }
    const tilesTmp = join(work, `${layers[0]?.id}-tiles`);
    // Of an option given twice, tippecanoe uses the last.
    const limit = layers.length > 1 ? [SHARED_TILE_BYTES] : [];
    await options.run('tippecanoe', [...LAYER_TILE_ARGS, ...limit, '-e', tilesTmp, ...inputs]);
    rmSync(join(tilesTmp, 'metadata.json'), { force: true });
    const hash = options.hashDirectory(tilesTmp).slice(0, 8);
    // Two layers with the same tiles share them.
    const dir = join(distDir, 'k', hash);
    if (!existsSync(dir)) renameSync(tilesTmp, dir);
    for (const { id } of layers) {
      out[id] = {
        tiles: `k/${hash}/{z}/{x}/{y}.pbf`,
        ...(ranges.get(id) ?? { minKm: 1, maxKm: 5 }),
        ...(SHARED.includes(id) ? { zones: zonesName(id) } : {}),
      };
    }
  }
  // The cut zones of earlier releases are not needed any more.
  for (const file of readdirSync(splitDir)) {
    if (!kept.has(file)) rmSync(join(splitDir, file), { force: true });
  }
  return out;
}
