// Geometry snapshot: fetches Statistics Finland's postal code areas (Paavo, shoreline-clipped
// layer postialue:pno_<year>) and the municipality names, validates them, and writes:
//   .cache/geometry/pno_<year>.<sha8>.geojson.gz   the raw layer, to be attached to a GitHub Release
//   data/geometry.lock.json                         where the build finds that asset, and its checksum
//   data/areas.csv                                  names and municipalities, reviewed in the PR
//
// Usage: npm run etl:geometry -- --year 2026 [--repo owner/name]

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';

import { formatAreasCsv } from './areas-csv.ts';
import { validateLayer, type AreaRecord, type LayerFeature } from './validate.ts';

export const USER_AGENT = 'investmap-etl';
const WFS = 'https://geo.stat.fi/geoserver/postialue/wfs';
const CLASSIFICATIONS =
  'https://api.stat.fi/classificationservice/open/api/classifications/v2/classifications';

export interface GeometryLock {
  vintage: number;
  layer: string;
  source: string;
  fetched: string;
  url: string;
  sha256: string;
  bytes: number;
}

export interface Snapshot {
  records: AreaRecord[];
  asset: { name: string; gz: Uint8Array };
  lock: GeometryLock;
  csv: string;
}

export interface SnapshotOptions {
  year: number;
  /** GitHub repository that hosts the Release, as `owner/name`. */
  repo: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

export function layerName(year: number): string {
  return `postialue:pno_${year}`;
}

export function layerUrl(year: number): string {
  const params = new URLSearchParams({
    service: 'WFS',
    version: '2.0.0',
    request: 'GetFeature',
    typeNames: layerName(year),
    srsName: 'EPSG:4326',
    outputFormat: 'application/json',
    propertyName: 'posti_alue,nimi,namn,kunta,geom',
  });
  return `${WFS}?${params.toString()}`;
}

export function municipalitiesUrl(year: number): string {
  const params = new URLSearchParams({ content: 'data', meta: 'min', lang: 'fi', format: 'json' });
  return `${CLASSIFICATIONS}/kunta_1_${year}0101/classificationItems?${params.toString()}`;
}

/** Fetches, validates and packages a snapshot. Nothing is written; throws on any problem. */
export async function createSnapshot(options: SnapshotOptions): Promise<Snapshot> {
  const { year, repo } = options;
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo))
    throw new Error(`repository must be owner/name, got ${repo}`);

  const source = layerUrl(year);
  const [layerBytes, municipalityJson] = await Promise.all([
    get(doFetch, source),
    get(doFetch, municipalitiesUrl(year)).then((b) => JSON.parse(text(b)) as unknown),
  ]);

  const layer = JSON.parse(text(layerBytes)) as { type?: unknown; features?: unknown };
  if (layer.type !== 'FeatureCollection' || !Array.isArray(layer.features)) {
    throw new Error(`${layerName(year)}: response is not a GeoJSON FeatureCollection`);
  }
  const records = validateLayer(
    layer.features as LayerFeature[],
    parseMunicipalities(municipalityJson),
  );

  // Deterministic gzip: Node writes no file name and a zero modification time.
  const gz = gzipSync(layerBytes, { level: 9 });
  const sha256 = createHash('sha256').update(gz).digest('hex');
  const name = `pno_${year}.${sha256.slice(0, 8)}.geojson.gz`;
  const lock: GeometryLock = {
    vintage: year,
    layer: layerName(year),
    source,
    fetched: now().toISOString().slice(0, 10),
    url: `https://github.com/${repo}/releases/download/${releaseTag(year)}/${name}`,
    sha256,
    bytes: gz.byteLength,
  };
  return { records, asset: { name, gz }, lock, csv: formatAreasCsv(records) };
}

export function releaseTag(year: number): string {
  return `geometry-${year}`;
}

/** Writes the snapshot's three outputs and returns the asset path. */
export function writeSnapshot(
  snapshot: Snapshot,
  dirs: { dataDir: string; cacheDir: string },
): string {
  const assetPath = join(dirs.cacheDir, snapshot.asset.name);
  mkdirSync(dirs.cacheDir, { recursive: true });
  mkdirSync(dirs.dataDir, { recursive: true });
  writeFileSync(assetPath, snapshot.asset.gz);
  writeFileSync(join(dirs.dataDir, 'areas.csv'), snapshot.csv);
  writeFileSync(
    join(dirs.dataDir, 'geometry.lock.json'),
    JSON.stringify(snapshot.lock, null, 2) + '\n',
  );
  return assetPath;
}

/** Creates a snapshot and writes it. On any fetch or validation problem nothing is written. */
export async function runSnapshot(
  options: SnapshotOptions,
  dirs: { dataDir: string; cacheDir: string },
): Promise<{ snapshot: Snapshot; assetPath: string }> {
  const snapshot = await createSnapshot(options);
  return { snapshot, assetPath: writeSnapshot(snapshot, dirs) };
}

export function releaseCommand(snapshot: Snapshot, assetPath: string, repo: string): string {
  const year = snapshot.lock.vintage;
  return [
    'gh release create',
    releaseTag(year),
    JSON.stringify(assetPath),
    `--repo ${repo}`,
    `--title "Postal code areas ${year}"`,
    `--notes "Statistics Finland, postal code areas ${year} (${snapshot.lock.layer}), CC BY 4.0. SHA-256 ${snapshot.lock.sha256}."`,
  ].join(' ');
}

function parseMunicipalities(json: unknown): Map<string, string> {
  if (!Array.isArray(json))
    throw new Error('municipality classification: expected a list of items');
  const names = new Map<string, string>();
  for (const item of json as {
    code?: unknown;
    classificationItemNames?: { lang?: unknown; name?: unknown }[];
  }[]) {
    const fi = item.classificationItemNames?.find((n) => n.lang === 'fi')?.name;
    if (typeof item.code === 'string' && typeof fi === 'string') names.set(item.code, fi);
  }
  if (names.size === 0) throw new Error('municipality classification: no municipalities found');
  return names;
}

async function get(doFetch: typeof fetch, url: string): Promise<Uint8Array> {
  const res = await doFetch(url, {
    headers: { 'user-agent': USER_AGENT },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

function text(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** `owner/name` of the GitHub `origin` remote. */
function originRepo(): string {
  const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  const m = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url);
  if (!m?.[1]) throw new Error(`origin is not a GitHub repository: ${url}`);
  return m[1];
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { year: { type: 'string' }, repo: { type: 'string' } } });
  const year = Number(values.year);
  if (!Number.isInteger(year) || year < 2015)
    throw new Error('give --year, for example --year 2026');
  const repo = values.repo ?? originRepo();
  const root = join(dirname(new URL(import.meta.url).pathname), '..', '..');

  const { snapshot, assetPath } = await runSnapshot(
    { year, repo },
    { dataDir: join(root, 'data'), cacheDir: join(root, '.cache', 'geometry') },
  );
  const rel = relative(process.cwd(), assetPath);
  console.log(`${snapshot.lock.layer}: ${snapshot.records.length} areas`);
  console.log(`asset   ${rel} (${snapshot.lock.bytes} bytes, sha256 ${snapshot.lock.sha256})`);
  console.log('written data/areas.csv, data/geometry.lock.json');
  console.log('\nReview the diff of data/, then publish the asset:\n');
  console.log(`  ${releaseCommand(snapshot, rel, repo)}\n`);
}

if (import.meta.main) {
  await main();
}
