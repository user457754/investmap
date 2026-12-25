// Builds the published map data into dist/, after `vite build`:
//   dist/t/<hash>/{z}/{x}/{y}.pbf      postal code area tiles (layer `pno`, zoom 4-10, uncompressed)
//   dist/data/areas.<hash>.json        area index: codes, names and municipalities in postal code order
//   dist/data/m/<series>-<year>.<hash>.json
//                                      values and states of one map metric series and year,
//                                      in area index order
//   dist/data/r/<series>.<hash>.json   national and municipal medians of a series per year
//   dist/data/p/<series>-<year>.<hash>.json
//                                      national percentile of each area, in area index order
//   dist/data/s/<prefix>.<hash>.json  per two-digit postal code prefix, everything the area panel
//                                      shows for its areas (chart series, latest figures, context)
//   dist/data/search.<hash>.json       Swedish names and bounding boxes of the areas, for search
//   dist/data/sources.<hash>.json      the statistics release and its sources, and the layer and
//                                      building releases when there are any, for the about view
//   dist/k/<hash>/{z}/{x}/{y}.pbf      the distance layers' tile sets (tile layers `zones` and the
//                                      layer's id, such as `shops`; `rail`, `metro` and `tram`
//                                      share one set, with `<id>-zones` for each), when
//                                      data/layers.lock.json names a release
//   dist/data/kunta.<hash8>.json       the municipality index, when the release has municipality series
//   dist/data/km/<series>-<period>.<hash8>.json   municipality value files
//   dist/data/t-kunta-<hash8>/{z}/{x}/{y}.pbf
//                                      municipality tiles (layer `kunta`, zoom 4-10, uncompressed),
//                                      the postal code areas merged by municipality, with the
//                                      municipality index
//   dist/data-manifest.json            tells the app the current file names, metrics and default
//
// The geometry comes only from the GitHub Release asset named in data/geometry.lock.json, checked
// against its SHA-256 and size. The statistics bundle named in data/stats.lock.json is downloaded
// and checked the same way, and must pass the data tests before its map metrics are published.
// The derived figures (change % and shares) are then calculated from that bundle and must pass
// their own data tests before anything is written. The building bundle named in
// data/buildings.lock.json, when that file exists, is downloaded and checked the same way, must
// have the areas of the geometry's year, and must pass its own checks; its series then join the
// statistics. Without the file the build goes on without them. The distance layer release named in
// data/layers.lock.json, when that file exists, is downloaded and checked the same way before its
// tiles are made; a layer it lacks is left out. The build never contacts Statistics Finland, the
// building register, OpenStreetMap or PTV.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

import { checkBuildingSeries } from '../etl/buildings/check.ts';
import { packageDateOf } from '../etl/buildings/figures.ts';
import {
  BUILDINGS_LOCK,
  bundleAssetName,
  lockSeriesProblems,
  parseBuildingsLock,
  type BuildingsLock,
} from '../etl/buildings/lock.ts';
import { buildingSeries, type BuildingSeriesSpec } from '../etl/buildings/series.ts';
import { parseAreasCsv } from '../etl/geometry/areas-csv.ts';
import { ensureLockedAsset } from '../etl/locked-asset.ts';
import { parseBundle, type Bundle } from '../etl/normalise/bundle.ts';
import { CATALOGUE, type Catalogue } from '../etl/normalise/catalogue.ts';
import { checkMunicipalSeries, checkSeries } from '../etl/normalise/check.ts';
import { municipalityList } from '../etl/normalise/municipalities.ts';
import { parseLock, type StatsLock } from '../etl/normalise/lock.ts';
import type { AreaIndex } from '../src/core/area-index.ts';
import { MANIFEST_VERSION, type DataManifest } from '../src/core/data-manifest.ts';
import type { KuntaManifest } from '../src/core/kunta-manifest.ts';
import { BUILDING_SOURCE, MAP_METRICS, type MapMetric } from '../src/core/map-metrics.ts';
import { releasePage, sourcesFile } from '../src/core/sources.ts';
import { deriveForMap } from './derive.ts';
import { writeKuntaFiles } from './kunta-files.ts';
import { buildKuntaTiles, KUNTA_TILE_LAYER, type KuntaTilesOptions } from './kunta-tiles.ts';
import type { AreaRecord } from '../etl/geometry/validate.ts';
import type { GeometryLock } from '../etl/geometry/snapshot.ts';
import { checkAreaOrder, writeValueFiles } from './value-files.ts';
import { checkAreaSeries, writeAreaSeries } from './area-series.ts';
import { searchData } from './search-data.ts';
import { buildLayerTiles, placesSource, readLayerRelease, transitSource } from './layer-tiles.ts';

export const TIPPECANOE_VERSION = 'v2.53.0';
export const TILE_LAYER = 'pno';
export const ZOOM = { min: 4, max: 10 } as const;

/** Runs a program and returns its output. Replaced in tests. */
export type Run = (
  file: string,
  args: readonly string[],
) => Promise<{ stdout: string; stderr: string }>;

const execFileAsync = promisify(execFile);
export const runProcess: Run = async (file, args) =>
  execFileAsync(file, [...args], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' });

export function readLock(path: string): GeometryLock {
  const lock = JSON.parse(readFileSync(path, 'utf8')) as Partial<GeometryLock>;
  const ok =
    typeof lock.url === 'string' &&
    /^[0-9a-f]{64}$/.test(lock.sha256 ?? '') &&
    Number.isInteger(lock.bytes) &&
    Number.isInteger(lock.vintage) &&
    typeof lock.layer === 'string';
  if (!ok) throw new Error(`${path}: needs url, sha256, bytes, vintage and layer`);
  return lock as GeometryLock;
}

/** Fails when the snapshot's postal codes and the area list differ, naming the codes. */
export function checkCodesMatch(layerCodes: readonly string[], areas: readonly AreaRecord[]): void {
  const inLayer = new Set(layerCodes);
  const inList = new Set<string>(areas.map((a) => a.code));
  const onlyLayer = [...inLayer].filter((c) => !inList.has(c)).sort();
  const onlyList = [...inList].filter((c) => !inLayer.has(c)).sort();
  const problems = [
    onlyLayer.length ? `in the snapshot but not in data/areas.csv: ${onlyLayer.join(', ')}` : '',
    onlyList.length ? `in data/areas.csv but not in the snapshot: ${onlyList.join(', ')}` : '',
  ].filter(Boolean);
  if (problems.length) throw new Error(`postal codes differ – ${problems.join('; ')}`);
}

export function areaIndex(vintage: number, areas: readonly AreaRecord[]): AreaIndex {
  return {
    vintage,
    codes: areas.map((a) => a.code),
    names: areas.map((a) => a.nameFi),
    municipalities: areas.map((a) => a.municipalityFi),
  };
}

export async function checkTippecanoe(run: Run): Promise<void> {
  const { stdout, stderr } = await run('tippecanoe', ['--version']);
  const found = /v\d+\.\d+\.\d+/.exec(`${stdout} ${stderr}`)?.[0];
  if (found !== TIPPECANOE_VERSION) {
    throw new Error(`tippecanoe ${TIPPECANOE_VERSION} is required, found ${found ?? 'none'}`);
  }
}

/** A tiled layer: its name and the code property whose number becomes the feature id. */
export interface TileLayer {
  name: string;
  code: string;
}
export const PNO_LAYER: TileLayer = { name: TILE_LAYER, code: 'posti_alue' };
export const KUNTA_LAYER: TileLayer = { name: KUNTA_TILE_LAYER, code: 'kunta' };

/** Simplifies the raw layer and builds the tile directory into `outDir`. */
export async function buildTiles(
  rawGeoJsonPath: string,
  workDir: string,
  outDir: string,
  run: Run,
  layer: TileLayer = PNO_LAYER,
): Promise<void> {
  const simple = join(workDir, `simplified-${layer.name}.geojson`);
  await run(process.execPath, [
    join(import.meta.dirname, '..', 'node_modules', 'mapshaper', 'bin', 'mapshaper'),
    '-i',
    rawGeoJsonPath,
    '-filter-fields',
    layer.code,
    '-each',
    `${layer.name}_id=Number(${layer.code})`,
    '-simplify',
    'interval=20',
    'keep-shapes',
    '-o',
    simple,
    'precision=0.00001',
    'format=geojson',
    '-quiet',
  ]);
  await run('tippecanoe', [
    `-Z${ZOOM.min}`,
    `-z${ZOOM.max}`,
    '-l',
    layer.name,
    `--use-attribute-for-id=${layer.name}_id`,
    '--detect-shared-borders',
    '--no-tile-size-limit',
    '--low-detail=11',
    '--no-tile-compression',
    '--force',
    '--quiet',
    '-e',
    outDir,
    simple,
  ]);
  rmSync(join(outDir, 'metadata.json'), { force: true });
}

/** Content hash of a directory: sorted relative paths and file bytes. */
export function hashDirectory(dir: string): string {
  const hash = createHash('sha256');
  for (const file of listFiles(dir)) {
    hash.update(relative(dir, file).split(sep).join('/'));
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

export function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(path));
    else out.push(path);
  }
  return out.sort();
}

export interface BuildOptions {
  root: string;
  distDir: string;
  fetch?: typeof fetch;
  run?: Run;
  now?: () => Date;
  /** The statistics catalogue the bundle is checked against. */
  catalogue?: Catalogue;
  /** The building series definitions the building bundle is checked against. */
  buildingSeries?: (snapshotYear: number) => readonly BuildingSeriesSpec[];
  /** The map metrics that get value files; by default all, the building ones only with a release. */
  mapMetrics?: readonly MapMetric[];
}

/**
 * Downloads the statistics bundle named in data/stats.lock.json, verifies it against the lock
 * file and the geometry, and runs the data tests on it. Fails listing every problem. Returns the
 * lock file and the checked bundle.
 */
export async function checkStatistics(
  root: string,
  geometryVintage: number,
  areas: readonly string[],
  catalogue: Catalogue,
  doFetch?: typeof fetch,
): Promise<{ lock: StatsLock; bundle: Bundle }> {
  const lockPath = join(root, 'data', 'stats.lock.json');
  if (!existsSync(lockPath)) {
    throw new Error(
      'data/stats.lock.json not found: run npm run etl:normalise and publish the release',
    );
  }
  const lock = parseLock(JSON.parse(readFileSync(lockPath, 'utf8')), 'data/stats.lock.json');
  const path = await ensureLockedAsset(
    lock,
    join(root, '.cache', 'stats'),
    'statistics bundle',
    doFetch,
  );
  const content = gunzipSync(readFileSync(path));
  const contentSha = sha256(content);
  if (contentSha !== lock.contentSha256) {
    throw new Error(
      `statistics bundle content does not match the lock file: expected sha256 ${lock.contentSha256}, got ${contentSha}`,
    );
  }
  const bundle = parseBundle(content.toString('utf8'));
  if (bundle.vintage !== lock.vintage || bundle.vintage !== geometryVintage) {
    throw new Error(
      `statistics vintage ${bundle.vintage} (lock ${lock.vintage}) differs from the geometry vintage ${geometryVintage}`,
    );
  }
  checkAreaOrder(bundle.areas, areas);
  const problems = checkSeries(bundle.series, bundle.areas, areas, catalogue);
  // A bundle without municipality series (format 2, or before the first municipality data) has
  // no Kunta level; one with them must match the geometry's municipality list.
  if ((bundle.municipalSeries ?? []).length > 0) {
    const records = parseAreasCsv(readFileSync(join(root, 'data', 'areas.csv'), 'utf8'));
    const expected = municipalityList(records);
    const listed = bundle.municipalities ?? [];
    const named = new Map(expected.map((m) => [m.code, m.name]));
    for (const m of listed) {
      const name = named.get(m.code);
      if (name !== undefined && name !== m.name) {
        problems.push(`municipalities: ${m.code} is "${m.name}", data/areas.csv says "${name}"`);
      }
    }
    problems.push(
      ...checkMunicipalSeries(
        bundle.municipalSeries ?? [],
        listed.map((m) => m.code),
        expected.map((m) => m.code),
        catalogue,
      ),
    );
  }
  if (problems.length > 0) {
    throw new Error(
      `statistics bundle ${lock.tag} fails ${problems.length} data tests:\n- ${problems.join('\n- ')}`,
    );
  }
  return { lock, bundle };
}

/**
 * Downloads the building bundle named in data/buildings.lock.json and verifies it like the
 * statistics bundle: size, SHA-256 and content SHA-256 against the lock file, the geometry
 * vintage, the area order and the building data tests. A building series must not share an id
 * with a statistics series. Without a lock file there is no building release yet: returns null.
 */
export async function checkBuildings(
  root: string,
  geometryVintage: number,
  areas: readonly string[],
  statisticsSeries: readonly string[],
  doFetch?: typeof fetch,
  seriesOf: (snapshotYear: number) => readonly BuildingSeriesSpec[] = buildingSeries,
): Promise<{ lock: BuildingsLock; bundle: Bundle } | null> {
  const lockPath = join(root, BUILDINGS_LOCK);
  if (!existsSync(lockPath)) return null;
  const lock = parseBuildingsLock(JSON.parse(readFileSync(lockPath, 'utf8')), BUILDINGS_LOCK);
  if (lock.vintage !== geometryVintage) {
    throw new Error(
      `building release ${lock.tag} has the postal code areas of ${lock.vintage}, the geometry is of ${geometryVintage}: rerun the building update (npm run etl:buildings) and publish its release`,
    );
  }
  const name = bundleAssetName(lock.contentSha256);
  const asset = lock.assets.find((a) => a.name === name);
  if (asset === undefined) throw new Error(`${BUILDINGS_LOCK}: no asset ${name}`);
  const path = await ensureLockedAsset(
    asset,
    join(root, '.cache', 'buildings'),
    'building bundle',
    doFetch,
  );
  const content = gunzipSync(readFileSync(path));
  const contentSha = sha256(content);
  if (contentSha !== lock.contentSha256) {
    throw new Error(
      `building bundle content does not match the lock file: expected sha256 ${lock.contentSha256}, got ${contentSha}`,
    );
  }
  const bundle = parseBundle(content.toString('utf8'));
  if (bundle.vintage !== lock.vintage) {
    throw new Error(
      `building bundle vintage ${bundle.vintage} differs from its lock file's ${lock.vintage}`,
    );
  }
  checkAreaOrder(bundle.areas, areas);
  const specs = seriesOf(Number(packageDateOf(lock.package.lastModified).slice(0, 4)));
  const problems = [
    ...lockSeriesProblems(
      lock,
      specs.map((spec) => spec.id),
    ),
    ...checkBuildingSeries(bundle, specs),
  ];
  const taken = new Set(statisticsSeries);
  for (const s of bundle.series) {
    if (taken.has(s.id)) problems.push(`${s.id}: also a statistics series`);
  }
  if (problems.length > 0) {
    throw new Error(
      `building bundle ${lock.tag} fails ${problems.length} data tests:\n- ${problems.join('\n- ')}`,
    );
  }
  return { lock, bundle };
}

/** The written manifest, with the Kunta section as the build made it. */
export interface BuiltManifest extends DataManifest {
  kunta?: KuntaManifest;
}

export async function buildData(options: BuildOptions): Promise<BuiltManifest> {
  const { root, distDir } = options;
  const run = options.run ?? runProcess;
  const now = options.now ?? (() => new Date());

  const lock = readLock(join(root, 'data', 'geometry.lock.json'));
  const areas = parseAreasCsv(readFileSync(join(root, 'data', 'areas.csv'), 'utf8'));
  await checkTippecanoe(run);

  const assetPath = await ensureLockedAsset(
    lock,
    join(root, '.cache', 'geometry'),
    'geometry asset',
    options.fetch,
  );
  const raw = gunzipSync(readFileSync(assetPath));
  const layer = JSON.parse(raw.toString('utf8')) as Parameters<typeof searchData>[1];
  checkCodesMatch(
    layer.features.map((f) => String(f.properties?.posti_alue)),
    areas,
  );
  const codes = areas.map((a) => a.code);
  const { lock: statsLock, bundle: statistics } = await checkStatistics(
    root,
    lock.vintage,
    codes,
    options.catalogue ?? CATALOGUE,
    options.fetch,
  );
  const buildings = await checkBuildings(
    root,
    lock.vintage,
    codes,
    statistics.series.map((s) => s.id),
    options.fetch,
    options.buildingSeries,
  );
  // The building series join the statistics as ordinary area series, before the derived figures.
  const bundle: Bundle =
    buildings === null
      ? statistics
      : { ...statistics, series: [...statistics.series, ...buildings.bundle.series] };
  // Without a building release its metrics have no series; the app offers only what the manifest has.
  const metrics = (options.mapMetrics ?? MAP_METRICS).filter(
    (m) => buildings !== null || m.sources.year !== BUILDING_SOURCE,
  );
  const municipalityOf = areas.map((a) => a.municipalityCode);
  const figures = deriveForMap(bundle, metrics, codes, municipalityOf);

  mkdirSync(join(root, '.cache'), { recursive: true });
  const work = mkdtempSync(join(root, '.cache', 'build-data-'));
  try {
    const rawPath = join(work, 'layer.geojson');
    writeFileSync(rawPath, raw);
    const tilesTmp = join(work, 'tiles');
    await buildTiles(rawPath, work, tilesTmp, run);

    const tileHash = hashDirectory(tilesTmp).slice(0, 8);
    const tilesDir = join(distDir, 't', tileHash);
    rmSync(join(distDir, 't'), { recursive: true, force: true });
    mkdirSync(join(distDir, 't'), { recursive: true });
    // A rename, not a copy: the work directory is on the same file system, and copying keeps
    // file modes, which some shared folders refuse.
    renameSync(tilesTmp, tilesDir);

    const indexJson = JSON.stringify(areaIndex(lock.vintage, areas));
    const indexName = `data/areas.${sha256(Buffer.from(indexJson)).slice(0, 8)}.json`;
    mkdirSync(join(distDir, 'data'), { recursive: true });
    writeFileSync(join(distDir, indexName), indexJson);
    const values = writeValueFiles(figures.bundle, codes, distDir, metrics, figures.panel);
    const kuntaFiles = writeKuntaFiles(figures.bundle, distDir);
    const kunta = kuntaFiles && {
      ...kuntaFiles.manifest,
      tiles: await publishKuntaTiles({
        run,
        work,
        areas: layer,
        areasPath: rawPath,
        codes: (figures.bundle.municipalities ?? []).map((m) => m.code),
        distDir,
      }),
    };
    if (!kunta) removeKuntaTiles(distDir);
    const areaSeries = writeAreaSeries(
      { bundle: figures.bundle, municipalityOf, metrics: values.metrics, panel: figures.panel },
      distDir,
    );
    const problems = checkAreaSeries({
      codes,
      municipalityOf,
      metrics: values.metrics,
      series: areaSeries.series,
      read: readPublished(distDir),
    });
    if (problems.length > 0) {
      throw new Error(
        `area series files fail ${problems.length} data tests:\n- ${problems.slice(0, 50).join('\n- ')}`,
      );
    }
    const searchJson = JSON.stringify(searchData(areas, layer));
    const searchName = `data/search.${sha256(Buffer.from(searchJson)).slice(0, 8)}.json`;
    writeFileSync(join(distDir, searchName), searchJson);
    const release = readLayerRelease(root);
    const shops = release?.layers.find((l) => l.id === 'shops');
    const shopSource = release &&
      shops && {
        tag: release.tag,
        osm: release.osm,
        count: shops.count,
        url: releasePage(shops.points.url),
      };
    const buildingSource = buildings && {
      tag: buildings.lock.tag,
      date: packageDateOf(buildings.lock.package.lastModified),
      url: releasePage(buildings.lock.assets[0]?.url ?? ''),
    };
    const places = release && placesSource(release);
    const transit = release && transitSource(release);
    const sourcesJson = JSON.stringify(
      sourcesFile(statsLock.tag, statsLock.sources, {
        ...(shopSource ? { shops: shopSource } : {}),
        ...(places ? { places } : {}),
        ...(transit ? { transit } : {}),
        ...(buildingSource ? { buildings: buildingSource } : {}),
      }),
    );
    const sourcesName = `data/sources.${sha256(Buffer.from(sourcesJson)).slice(0, 8)}.json`;
    writeFileSync(join(distDir, sourcesName), sourcesJson);

    const layerTiles = await buildLayerTiles({
      root,
      work,
      run,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      hashDirectory,
      distDir,
      areasPath: rawPath,
      areasKey: lock.sha256,
    });

    const manifest: BuiltManifest = {
      version: MANIFEST_VERSION,
      generated: now().toISOString().slice(0, 10),
      areaVintage: lock.vintage,
      areas: indexName,
      tiles: `t/${tileHash}/{z}/{x}/{y}.pbf`,
      metrics: values.metrics,
      default: values.default,
      search: searchName,
      sources: sourcesName,
      series: areaSeries.series,
      ...layerTiles,
      ...(kunta ? { kunta } : {}),
    };
    writeFileSync(join(distDir, 'data-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const KUNTA_TILE_DIR = /^t-kunta-[0-9a-f]{8}$/;

/** Removes the municipality tiles of earlier builds. */
function removeKuntaTiles(distDir: string): void {
  const dataDir = join(distDir, 'data');
  if (!existsSync(dataDir)) return;
  for (const name of readdirSync(dataDir)) {
    if (KUNTA_TILE_DIR.test(name)) rmSync(join(dataDir, name), { recursive: true, force: true });
  }
}

/** Builds the municipality tiles into dist/data/t-kunta-<hash8>/ and returns their URL template. */
async function publishKuntaTiles(
  options: Omit<KuntaTilesOptions, 'tile'> & { distDir: string },
): Promise<string> {
  const { distDir, ...rest } = options;
  const tilesTmp = await buildKuntaTiles({
    ...rest,
    tile: (input, outDir) => buildTiles(input, rest.work, outDir, rest.run, KUNTA_LAYER),
  });
  const dir = `data/t-kunta-${hashDirectory(tilesTmp).slice(0, 8)}`;
  removeKuntaTiles(distDir);
  renameSync(tilesTmp, join(distDir, dir));
  return `${dir}/{z}/{x}/{y}.pbf`;
}

/** Reads published JSON files from `distDir` by path, each once; undefined when absent. */
export function readPublished(distDir: string): (path: string) => unknown {
  const cache = new Map<string, unknown>();
  return (path) => {
    if (!cache.has(path)) {
      const file = join(distDir, path);
      cache.set(path, existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined);
    }
    return cache.get(path);
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

if (import.meta.main) {
  const root = join(import.meta.dirname, '..');
  const distDir = join(root, 'dist');
  if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
    throw new Error('dist/ not found: run `vite build` first (npm run build does both)');
  }
  const manifest = await buildData({ root, distDir });
  const tiles = listFiles(join(distDir, manifest.tiles.split('/{z}')[0] ?? 't')).length;
  const count = (sub: string) => listFiles(join(distDir, 'data', sub)).length;
  console.log(
    `areas ${manifest.areas}, ${tiles} tiles in ${manifest.tiles}, ${count('m')} value files, ` +
      `${count('r')} reference files, ${count('p')} percentile files, ` +
      `${count('z')} area assignment files, ${count('s')} area series files, ` +
      `default ${manifest.default.metric} ${manifest.default.dwellingType} ${manifest.default.period}`,
  );
  if (manifest.kunta) {
    console.log(
      `kunta ${manifest.kunta.areas}: ${count('km')} value files, ` +
        `${listFiles(join(distDir, manifest.kunta.tiles.split('/{z}')[0] ?? '')).length} tiles in ${manifest.kunta.tiles}, ` +
        `${Object.keys(manifest.kunta.metrics).length} statistics`,
    );
  } else {
    console.log('kunta: the statistics release has no municipality series');
  }
  const release = readLayerRelease(root);
  for (const { id, count } of release?.layers ?? []) {
    const tiles = manifest[id]?.tiles;
    if (!tiles) continue;
    const files = listFiles(join(distDir, tiles.split('/{z}')[0] ?? 'k')).length;
    console.log(`${id} ${release?.tag}: ${count} places, ${files} tiles in ${tiles}`);
  }
}
