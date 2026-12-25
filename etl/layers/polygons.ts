// From the band raster to the release's GeoJSON: GDAL turns the bands into polygons, simplifies
// them by 15 m in ETRS-TM35FIN and writes them in WGS84 with 5 decimals; Node then sorts every
// feature into a fixed order and writes the shops beside them. The same input gives byte-identical
// files, gzipped without a name or time.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { createInterface } from 'node:readline';
import { createGzip, gzipSync } from 'node:zlib';

import { SUMMARY_ASSET } from './lock.ts';
import { codeKm, OUTSIDE_BAND } from './raster.ts';
import type { Shop } from './select.ts';

export const SIMPLIFY_METRES = 15;
export const DECIMALS = 5;

/** Runs a command-line tool; fails naming the tool and how to install it when it is missing. */
export function runTool(command: string, args: readonly string[], install: string): string {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error && (result.error as NodeJS.ErrnoException).code === 'ENOENT') {
    throw new Error(`${command} not found: install ${install}`);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed with status ${result.status}:\n${(result.stderr || result.stdout).trim()}`,
    );
  }
  return result.stdout;
}

/** `gdal_polygonize.py`, or the plain `gdal_polygonize` some installs have instead. */
function polygonizeCommand(): string {
  for (const command of ['gdal_polygonize.py', 'gdal_polygonize']) {
    const probe = spawnSync(command, ['--help'], { encoding: 'utf8' });
    if (!probe.error) return command;
  }
  throw new Error('gdal_polygonize not found: install GDAL (the gdal-bin package)');
}

/**
 * Polygonises `<work>/bands.vrt` into `<work>/zones.geojsonl`: one GeoJSON feature per line with
 * the property `km` holding the band's byte code, in WGS84; `writeZones` turns it into km.
 */
export function polygonize(vrtPath: string, work: string): string {
  const raw = `${work}/zones-3067.gpkg`;
  const simple = `${work}/zones-3067-simple.gpkg`;
  const out = `${work}/zones.geojsonl`;
  for (const path of [raw, simple, out]) rmSync(path, { force: true });
  runTool(
    polygonizeCommand(),
    ['-q', '-8', '-b', '1', '-of', 'GPKG', vrtPath, raw, 'zones', 'km'],
    'GDAL (the gdal-bin package)',
  );
  runTool(
    'ogr2ogr',
    ['-f', 'GPKG', '-simplify', String(SIMPLIFY_METRES), '-nln', 'zones', simple, raw, 'zones'],
    'GDAL (the gdal-bin package)',
  );
  runTool(
    'ogr2ogr',
    [
      '-f',
      'GeoJSONSeq',
      '-t_srs',
      'EPSG:4326',
      '-lco',
      `COORDINATE_PRECISION=${DECIMALS}`,
      '-select',
      'km',
      out,
      simple,
      'zones',
    ],
    'GDAL (the gdal-bin package)',
  );
  rmSync(raw, { force: true });
  rmSync(simple, { force: true });
  return out;
}

export interface Asset {
  name: string;
  /** Where the published file was written. */
  path: string;
  /** SHA-256 of the uncompressed content, which the tag is built from. */
  contentSha256: string;
  /** SHA-256 and size of the file as published (gzipped for GeoJSON). */
  sha256: string;
  bytes: number;
}

const sha256 = (data: Uint8Array | string): string =>
  createHash('sha256').update(data).digest('hex');

function fileAsset(name: string, path: string, contentSha256: string): Asset {
  const bytes = readFileSync(path);
  return { name, path, contentSha256, sha256: sha256(bytes), bytes: bytes.byteLength };
}

/** Writes `text` gzipped; no file name, and Node writes mtime 0, so the bytes are reproducible. */
function writeGzip(path: string, text: string): void {
  writeFileSync(path, gzipSync(Buffer.from(text, 'utf8'), { level: 9 }));
}

function featureCollection(lines: readonly string[]): string {
  return lines.length === 0
    ? '{"type":"FeatureCollection","features":[]}\n'
    : `{"type":"FeatureCollection","features":[\n${lines.join(',\n')}\n]}\n`;
}

const round = (v: number): number => Number(v.toFixed(DECIMALS));

/** Writes the shops as `<dir>/<name>`, one feature per line, in the order given. */
/**
 * Writes places gzipped as GeoJSON points, each with the properties `props` gives, in the given
 * order. Coordinates are rounded like the shops'.
 */
export function writePoints<P extends { lon: number; lat: number }>(
  dir: string,
  name: string,
  points: readonly P[],
  props: (point: P) => Record<string, unknown>,
): Asset {
  const lines = points.map((p) =>
    JSON.stringify({
      type: 'Feature',
      properties: props(p),
      geometry: { type: 'Point', coordinates: [round(p.lon), round(p.lat)] },
    }),
  );
  const text = featureCollection(lines);
  const path = `${dir}/${name}`;
  writeGzip(path, text);
  return fileAsset(name, path, sha256(text));
}

export function writeShops(dir: string, name: string, shops: readonly Shop[]): Asset {
  const lines = shops.map((s) =>
    JSON.stringify({
      type: 'Feature',
      properties: { type: s.type, id: s.id, kind: s.kind, name: s.name, chain: s.chain },
      geometry: { type: 'Point', coordinates: [round(s.lon), round(s.lat)] },
    }),
  );
  const text = featureCollection(lines);
  const path = `${dir}/${name}`;
  writeGzip(path, text);
  return fileAsset(name, path, sha256(text));
}

/**
 * A band's label in km from its byte code in GDAL's `km` field: one of the layer's `steps`, or 21
 * for the band beyond; undefined for any other code.
 */
export function zoneKm(code: unknown, steps: readonly number[]): number | undefined {
  if (typeof code !== 'number' || !Number.isInteger(code)) return undefined;
  const km = codeKm(code);
  return km === OUTSIDE_BAND || steps.includes(km) ? km : undefined;
}

interface ZoneLine {
  km: number;
  first: [number, number];
  line: string;
}

function firstVertex(geometry: { type: string; coordinates: unknown }): [number, number] {
  let c: unknown = geometry.coordinates;
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
  if (Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number') return [c[0], c[1]];
  throw new Error(`zone geometry without coordinates: ${geometry.type}`);
}

/**
 * Reads GDAL's GeoJSON sequence, rewrites each feature canonically, sorts them by band and first
 * vertex and streams them to `<dir>/<name>`, so no single string holds the whole file.
 */
export async function writeZones(
  dir: string,
  name: string,
  geojsonl: string,
  steps: readonly number[],
): Promise<Asset & { features: number; bounds: [number, number, number, number] | undefined }> {
  const zones: ZoneLine[] = [];
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const extend = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number' && typeof c[1] === 'number') {
      box[0] = Math.min(box[0]!, c[0]);
      box[1] = Math.min(box[1]!, c[1]);
      box[2] = Math.max(box[2]!, c[0]);
      box[3] = Math.max(box[3]!, c[1]);
      return;
    }
    for (const inner of c) extend(inner);
  };
  const input = createInterface({ input: createReadStream(geojsonl), crlfDelay: Infinity });
  for await (const raw of input) {
    // GDAL writes one feature per line, without record separators (RS=NO).
    const text = raw.trim();
    if (text === '') continue;
    const feature = JSON.parse(text) as {
      properties?: { km?: unknown };
      geometry?: { type: string; coordinates: unknown };
    };
    const km = zoneKm(feature.properties?.km, steps);
    if (km === undefined || !feature.geometry) {
      throw new Error(`zone feature without a band code or geometry: ${text.slice(0, 120)}`);
    }
    const line = JSON.stringify({
      type: 'Feature',
      properties: { km },
      geometry: feature.geometry,
    });
    extend(feature.geometry.coordinates);
    zones.push({ km, first: firstVertex(feature.geometry), line });
  }
  zones.sort(
    (a, b) =>
      a.km - b.km ||
      a.first[0] - b.first[0] ||
      a.first[1] - b.first[1] ||
      (a.line < b.line ? -1 : a.line > b.line ? 1 : 0),
  );
  const path = `${dir}/${name}`;
  const hash = createHash('sha256');
  const gz = createGzip({ level: 9 });
  const done = pipeline(gz, createWriteStream(path));
  const write = async (chunk: string): Promise<void> => {
    hash.update(chunk);
    if (!gz.write(chunk)) await once(gz, 'drain');
  };
  if (zones.length === 0) await write('{"type":"FeatureCollection","features":[]}\n');
  else {
    await write('{"type":"FeatureCollection","features":[\n');
    for (let i = 0; i < zones.length; i++) await write(`${i === 0 ? '' : ',\n'}${zones[i]!.line}`);
    await write('\n]}\n');
  }
  gz.end();
  await done;
  const bounds =
    zones.length === 0
      ? undefined
      : ([box[0]!, box[1]!, box[2]!, box[3]!] as [number, number, number, number]);
  return {
    ...fileAsset(name, path, hash.digest('hex')),
    features: zones.length,
    bounds,
  };
}

/** Writes the summary as pretty-printed `<dir>/summary.json`, published as is. */
export function writeSummary(dir: string, summary: unknown): Asset {
  const text = `${JSON.stringify(summary, null, 2)}\n`;
  const path = `${dir}/${SUMMARY_ASSET}`;
  writeFileSync(path, text);
  return fileAsset(SUMMARY_ASSET, path, sha256(text));
}

/** SHA-256 over the assets' content hashes, in the given order: the basis of the release tag. */
export function contentSha256(assets: readonly Asset[]): string {
  return sha256(assets.map((a) => `${a.name} ${a.contentSha256}`).join('\n'));
}
