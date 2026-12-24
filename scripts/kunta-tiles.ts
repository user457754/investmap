// The municipality tiles, built into dist/data/t-kunta-<hash8>/{z}/{x}/{y}.pbf (layer `kunta`,
// zoom 4-10, uncompressed) when the statistics release has municipality series. Each
// municipality's shape is the union of the snapshot's postal code areas with its municipality
// code, merged with GDAL's ogr2ogr and SpatiaLite, so its borders follow the postal code borders
// exactly. The merged shapes are checked before they are simplified and tiled like the postal
// code areas.

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import type { Run } from './build-data.ts';
import { checkOgr2ogr } from './layer-tiles.ts';

export const KUNTA_TILE_LAYER = 'kunta';
/** Largest allowed difference between a municipality's area and its postal code areas' sum. */
export const AREA_TOLERANCE = 0.001;

/** The SQL that merges the postal code areas by municipality code. */
export const MERGE_SQL =
  'SELECT kunta, ST_Union(GEOMETRY) AS geometry FROM areas GROUP BY kunta ORDER BY kunta';

interface Geometry {
  type?: unknown;
  coordinates?: unknown;
}
interface Feature {
  properties?: Record<string, unknown> | null;
  geometry?: Geometry | null;
}
export interface Layer {
  features: Feature[];
}

type Ring = readonly (readonly number[])[];
const EARTH_RADIUS = 6_378_137;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Area of a ring on the sphere in m² (unsigned), as in GeoJSON's spherical area. */
function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    const [x1 = 0, y1 = 0] = ring[i] ?? [];
    const [x2 = 0, y2 = 0] = ring[i + 1] ?? [];
    sum += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
  }
  return Math.abs((sum * EARTH_RADIUS * EARTH_RADIUS) / 2);
}

const polygonArea = (rings: readonly Ring[]): number =>
  rings.reduce((sum, ring, i) => sum + (i === 0 ? ringArea(ring) : -ringArea(ring)), 0);

/** Area of a polygon or multipolygon in m²; 0 for any other geometry. */
export function geometryArea(geometry: Geometry | null | undefined): number {
  if (geometry?.type === 'Polygon') return polygonArea(geometry.coordinates as Ring[]);
  if (geometry?.type === 'MultiPolygon') {
    return (geometry.coordinates as Ring[][]).reduce((sum, p) => sum + polygonArea(p), 0);
  }
  return 0;
}

/**
 * Checks the merged municipalities against the postal code areas they were merged from: exactly
 * one polygon or multipolygon per code of `codes` (the municipality index) and no other, each
 * with an area within 0.1 % of the sum of its postal code areas. Returns the problems, empty
 * when it passes.
 */
export function checkMunicipalityShapes(
  areas: Layer,
  merged: Layer,
  codes: readonly string[],
): string[] {
  const problems: string[] = [];
  const sums = new Map<string, number>();
  for (const f of areas.features) {
    const code = String(f.properties?.['kunta']);
    sums.set(code, (sums.get(code) ?? 0) + geometryArea(f.geometry));
  }
  const seen = new Set<string>();
  const wanted = new Set(codes);
  for (const f of merged.features) {
    const code = String(f.properties?.['kunta']);
    if (seen.has(code)) {
      problems.push(`municipality ${code} has more than one shape`);
      continue;
    }
    seen.add(code);
    if (!wanted.has(code)) {
      problems.push(`municipality ${code} is not in the municipality index`);
      continue;
    }
    const type = f.geometry?.type;
    if (type !== 'Polygon' && type !== 'MultiPolygon') {
      problems.push(`municipality ${code} is a ${String(type)}, not a polygon`);
      continue;
    }
    const sum = sums.get(code) ?? 0;
    const area = geometryArea(f.geometry);
    if (sum <= 0 || Math.abs(area / sum - 1) > AREA_TOLERANCE) {
      const km2 = (m2: number) => (m2 / 1e6).toFixed(3);
      problems.push(
        `municipality ${code} is ${km2(area)} km², its postal code areas ${km2(sum)} km²`,
      );
    }
  }
  const missing = codes.filter((c) => !seen.has(c));
  if (missing.length > 0) problems.push(`no shape for municipalities ${missing.join(', ')}`);
  return problems;
}

/**
 * Merges the postal code areas in `areasPath` (GeoJSON with `kunta`) by municipality into
 * `outPath`, with both steps in a SpatiaLite database in `work`.
 */
export async function mergeMunicipalities(
  run: Run,
  areasPath: string,
  outPath: string,
  work: string,
): Promise<void> {
  const db = join(work, 'kunta.sqlite');
  rmSync(db, { force: true });
  await run('ogr2ogr', [
    '-f',
    'SQLite',
    '-dsco',
    'SPATIALITE=YES',
    '-nln',
    'areas',
    '-select',
    'kunta',
    db,
    areasPath,
  ]);
  rmSync(outPath, { force: true });
  await run('ogr2ogr', [
    '-f',
    'GeoJSON',
    '-sql',
    MERGE_SQL,
    '-nln',
    KUNTA_TILE_LAYER,
    '-nlt',
    'MULTIPOLYGON',
    outPath,
    db,
  ]);
  rmSync(db, { force: true });
}

export interface KuntaTilesOptions {
  run: Run;
  /** A fresh directory for the merged shapes and the tiles before they are moved into place. */
  work: string;
  /** The postal code areas (GeoJSON with `kunta`), as parsed and as a file. */
  areas: Layer;
  areasPath: string;
  /** The municipality index's codes. */
  codes: readonly string[];
  /** Simplifies a layer and tiles it, the same way as the postal code areas. */
  tile: (inputPath: string, outDir: string) => Promise<void>;
}

/** Merges and checks the municipalities, and tiles them into `options.work`; returns the directory. */
export async function buildKuntaTiles(options: KuntaTilesOptions): Promise<string> {
  await checkOgr2ogr(options.run);
  const mergedPath = join(options.work, 'kunta.geojson');
  await mergeMunicipalities(options.run, options.areasPath, mergedPath, options.work);
  const merged = JSON.parse(readFileSync(mergedPath, 'utf8')) as Layer;
  const problems = checkMunicipalityShapes(options.areas, merged, options.codes);
  if (problems.length > 0) {
    throw new Error(
      `municipality shapes fail ${problems.length} checks:\n- ${problems.slice(0, 50).join('\n- ')}`,
    );
  }
  const outDir = join(options.work, 'kunta-tiles');
  await options.tile(mergedPath, outDir);
  return outDir;
}
