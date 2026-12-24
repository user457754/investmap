// The municipality of a point: the postal code area of the locked geometry that contains it,
// mapped to its municipality through data/areas.csv. Used for the OpenStreetMap kindergartens of
// the daycare layer, which carry no municipality of their own. A few thousand points against
// about 3,000 areas: each area's bounding box rules most areas out before the even-odd test.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { parseAreasCsv } from '../geometry/areas-csv.ts';
import { ensureLockedAsset, type LockedAsset } from '../locked-asset.ts';

type Ring = readonly (readonly number[])[];

/** A postal code area as the geometry snapshot gives it: WGS84 GeoJSON. */
export interface AreaFeature {
  properties: Record<string, unknown> | null;
  geometry: { type: string; coordinates?: unknown } | null;
}

interface Part {
  municipality: string;
  /** Outer ring first, then holes; all count for the even-odd rule. */
  rings: Ring[];
  box: [number, number, number, number];
}

/** Whether (x, y) is inside the rings by the even-odd rule, so holes are outside. */
export function insideRings(rings: readonly Ring[], x: number, y: number): boolean {
  let odd = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i]![0]!;
      const yi = ring[i]![1]!;
      const xj = ring[j]![0]!;
      const yj = ring[j]![1]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
    }
  }
  return odd;
}

function polygonsOf(feature: AreaFeature, code: string): Ring[][] {
  const g = feature.geometry;
  if (g?.type === 'Polygon') return [g.coordinates as Ring[]];
  if (g?.type === 'MultiPolygon') return g.coordinates as Ring[][];
  throw new Error(`postal code area ${code}: geometry is ${g?.type ?? 'missing'}`);
}

/**
 * A lookup from WGS84 points to municipality codes. `municipalityOfArea` maps each postal code
 * (`posti_alue`) to its municipality; an area without one fails, so the two files must agree.
 */
export function municipalityLookup(
  features: readonly AreaFeature[],
  municipalityOfArea: ReadonlyMap<string, string>,
): (lon: number, lat: number) => string | null {
  const parts: Part[] = [];
  for (const feature of features) {
    const code = feature.properties?.posti_alue;
    if (typeof code !== 'string' || code === '') throw new Error('postal code area without a code');
    const municipality = municipalityOfArea.get(code);
    if (municipality === undefined) {
      throw new Error(`postal code area ${code} is not in data/areas.csv`);
    }
    for (const rings of polygonsOf(feature, code)) {
      const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of rings[0] ?? []) {
        box[0] = Math.min(box[0], x!);
        box[1] = Math.min(box[1], y!);
        box[2] = Math.max(box[2], x!);
        box[3] = Math.max(box[3], y!);
      }
      parts.push({ municipality, rings, box });
    }
  }
  return (lon, lat) => {
    for (const { municipality, rings, box } of parts) {
      if (lon < box[0] || lat < box[1] || lon > box[2] || lat > box[3]) continue;
      if (insideRings(rings, lon, lat)) return municipality;
    }
    return null;
  };
}

/**
 * The lookup over the locked postal code geometry, downloaded and checked like the site build
 * does, and data/areas.csv.
 */
export async function loadMunicipalityLookup(
  root: string,
  doFetch: typeof fetch,
): Promise<(lon: number, lat: number) => string | null> {
  const lockPath = join(root, 'data', 'geometry.lock.json');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<LockedAsset>;
  if (
    typeof lock.url !== 'string' ||
    typeof lock.sha256 !== 'string' ||
    typeof lock.bytes !== 'number'
  ) {
    throw new Error(`${lockPath}: needs url, sha256 and bytes`);
  }
  const path = await ensureLockedAsset(
    { url: lock.url, sha256: lock.sha256, bytes: lock.bytes },
    join(root, '.cache', 'geometry'),
    'geometry asset',
    doFetch,
  );
  const layer = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as {
    features: AreaFeature[];
  };
  const areas = parseAreasCsv(readFileSync(join(root, 'data', 'areas.csv'), 'utf8'));
  return municipalityLookup(
    layer.features,
    new Map(areas.map((a) => [a.code, a.municipalityCode])),
  );
}
