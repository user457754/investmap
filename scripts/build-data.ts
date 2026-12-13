// Builds the published map data into dist/, after `vite build`:
//   dist/t/<hash>/{z}/{x}/{y}.pbf      postal code area tiles (layer `pno`, zoom 4-10, uncompressed)
//   dist/data/areas.<hash>.json        area index: codes, names and municipalities in postal code order
//   dist/data-manifest.json            tells the app the current file names
//
// The geometry comes only from the GitHub Release asset named in data/geometry.lock.json, checked
// against its SHA-256 and size. The build never contacts Statistics Finland.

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
import { basename, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';

import { parseAreasCsv } from '../etl/geometry/areas-csv.ts';
import type { AreaIndex } from '../src/core/area-index.ts';
import type { DataManifest } from '../src/core/data-manifest.ts';
import type { AreaRecord } from '../etl/geometry/validate.ts';
import type { GeometryLock } from '../etl/geometry/snapshot.ts';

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

/** Returns the path of the verified asset, downloading it into `cacheDir` unless a verified copy is there. */
export async function ensureAsset(
  lock: GeometryLock,
  cacheDir: string,
  doFetch: typeof fetch = fetch,
): Promise<string> {
  const path = join(cacheDir, basename(new URL(lock.url).pathname));
  if (existsSync(path) && sha256(readFileSync(path)) === lock.sha256) return path;

  const res = await doFetch(lock.url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${lock.url}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const actual = sha256(bytes);
  if (actual !== lock.sha256) {
    throw new Error(
      `geometry asset does not match the lock file: expected sha256 ${lock.sha256}, got ${actual}`,
    );
  }
  if (bytes.byteLength !== lock.bytes) {
    throw new Error(
      `geometry asset is ${bytes.byteLength} bytes, the lock file says ${lock.bytes}`,
    );
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(`${path}.part`, bytes);
  renameSync(`${path}.part`, path);
  return path;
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

/** Simplifies the raw layer and builds the tile directory into `outDir`. */
export async function buildTiles(
  rawGeoJsonPath: string,
  workDir: string,
  outDir: string,
  run: Run,
): Promise<void> {
  const simple = join(workDir, 'simplified.geojson');
  await run(process.execPath, [
    join(import.meta.dirname, '..', 'node_modules', 'mapshaper', 'bin', 'mapshaper'),
    '-i',
    rawGeoJsonPath,
    '-filter-fields',
    'posti_alue',
    '-each',
    'pno_id=Number(posti_alue)',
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
    TILE_LAYER,
    '--use-attribute-for-id=pno_id',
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
}

export async function buildData(options: BuildOptions): Promise<DataManifest> {
  const { root, distDir } = options;
  const run = options.run ?? runProcess;
  const now = options.now ?? (() => new Date());

  const lock = readLock(join(root, 'data', 'geometry.lock.json'));
  const areas = parseAreasCsv(readFileSync(join(root, 'data', 'areas.csv'), 'utf8'));
  await checkTippecanoe(run);

  const assetPath = await ensureAsset(lock, join(root, '.cache', 'geometry'), options.fetch);
  const raw = gunzipSync(readFileSync(assetPath));
  const layer = JSON.parse(raw.toString('utf8')) as {
    features: { properties: { posti_alue?: unknown } | null }[];
  };
  checkCodesMatch(
    layer.features.map((f) => String(f.properties?.posti_alue)),
    areas,
  );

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

    const manifest: DataManifest = {
      version: 1,
      generated: now().toISOString().slice(0, 10),
      areaVintage: lock.vintage,
      areas: indexName,
      tiles: `t/${tileHash}/{z}/{x}/{y}.pbf`,
    };
    writeFileSync(join(distDir, 'data-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    return manifest;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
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
  console.log(`areas ${manifest.areas}, ${tiles} tiles in ${manifest.tiles}`);
}
