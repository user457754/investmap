// Places points in postal code areas with a point-in-polygon test against the locked postal code
// geometry (WGS84 polygons and multipolygons, with holes). A uniform grid over the areas' bounding
// boxes keeps the candidates per point to a few, so millions of points stay fast.
//
// A point exactly on an edge between two areas lands in one of them, always the same one: the
// crossing test counts an edge for `y` in [y1, y2) and `x` strictly left of it.

import { fromTm35 } from '../layers/tm35fin.ts';

type Position = readonly number[];
type Ring = readonly Position[];

interface Geometry {
  type: string;
  coordinates?: unknown;
}

export interface AreaFeature {
  properties: Record<string, unknown> | null;
  geometry: Geometry | null;
}

interface Part {
  /** Index into `codes`. */
  area: number;
  /** Rings as flat [x0, y0, x1, y1, …], outer first, then holes. */
  rings: Float64Array[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface AreaIndex {
  /** The area codes in input order. */
  codes: readonly string[];
  /** The code of the area that contains the point, or null when it is in none. */
  locate(lon: number, lat: number): string | null;
}

/** Degrees per grid cell; about 2.8 km north–south in Finland. */
const DEFAULT_CELL = 0.025;

function flatRing(ring: Ring, where: string): Float64Array {
  if (!Array.isArray(ring) || ring.length < 4)
    throw new Error(`${where}: a ring needs 4 positions`);
  const flat = new Float64Array(ring.length * 2);
  ring.forEach((position: Position, i) => {
    const x: unknown = position[0];
    const y: unknown = position[1];
    if (typeof x !== 'number' || typeof y !== 'number') throw new Error(`${where}: bad position`);
    flat[i * 2] = x;
    flat[i * 2 + 1] = y;
  });
  return flat;
}

function polygonsOf(geometry: Geometry | null, where: string): Ring[][] {
  if (geometry?.type === 'Polygon') return [geometry.coordinates as Ring[]];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates as Ring[][];
  throw new Error(`${where}: geometry is ${geometry?.type ?? 'missing'}, not a (multi)polygon`);
}

/** Even–odd crossing test over all rings, so holes are outside. */
function inside(part: Part, x: number, y: number): boolean {
  let odd = false;
  for (const ring of part.rings) {
    const n = ring.length;
    let x1 = ring[n - 2] as number;
    let y1 = ring[n - 1] as number;
    for (let i = 0; i < n; i += 2) {
      const x2 = ring[i] as number;
      const y2 = ring[i + 1] as number;
      if (y1 > y !== y2 > y && x < x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)) odd = !odd;
      x1 = x2;
      y1 = y2;
    }
  }
  return odd;
}

/**
 * Builds the index from the areas' features. `codeProperty` names the property holding the area
 * code (`posti_alue` in the locked geometry). Fails on a missing code, a repeated code or a
 * geometry that is not a polygon or multipolygon.
 */
export function buildAreaIndex(
  features: readonly AreaFeature[],
  codeProperty = 'posti_alue',
  cell = DEFAULT_CELL,
): AreaIndex {
  const codes: string[] = [];
  const parts: Part[] = [];
  for (const feature of features) {
    const code = feature.properties?.[codeProperty];
    if (typeof code !== 'string' || code === '') {
      throw new Error(`area ${codes.length + 1}: no ${codeProperty}`);
    }
    if (codes.includes(code)) throw new Error(`area ${code} appears twice`);
    const area = codes.push(code) - 1;
    for (const polygon of polygonsOf(feature.geometry, `area ${code}`)) {
      const rings = polygon.map((ring) => flatRing(ring, `area ${code}`));
      const outer = rings[0];
      if (outer === undefined) throw new Error(`area ${code}: a polygon without rings`);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < outer.length; i += 2) {
        const x = outer[i] as number;
        const y = outer[i + 1] as number;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      parts.push({ area, rings, minX, minY, maxX, maxY });
    }
  }

  const originX = Math.min(...parts.map((p) => p.minX));
  const originY = Math.min(...parts.map((p) => p.minY));
  const columns = Math.max(
    1,
    Math.ceil((Math.max(...parts.map((p) => p.maxX)) - originX) / cell) + 1,
  );
  const rows = Math.max(1, Math.ceil((Math.max(...parts.map((p) => p.maxY)) - originY) / cell) + 1);
  const grid = new Map<number, number[]>();
  parts.forEach((part, index) => {
    const c0 = Math.floor((part.minX - originX) / cell);
    const c1 = Math.floor((part.maxX - originX) / cell);
    const r0 = Math.floor((part.minY - originY) / cell);
    const r1 = Math.floor((part.maxY - originY) / cell);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const key = r * columns + c;
        const list = grid.get(key);
        if (list === undefined) grid.set(key, [index]);
        else list.push(index);
      }
    }
  });

  // Cells that no ring edge touches lie wholly inside one part or outside all of them, so one
  // test at the cell centre answers for every point in the cell. Each edge marks the cells of its
  // bounding box, which covers every cell it crosses.
  const crossed = new Set<number>();
  for (const part of parts) {
    for (const ring of part.rings) {
      for (let i = 2; i < ring.length; i += 2) {
        const xa = ring[i - 2] as number;
        const ya = ring[i - 1] as number;
        const xb = ring[i] as number;
        const yb = ring[i + 1] as number;
        const c0 = Math.floor((Math.min(xa, xb) - originX) / cell);
        const c1 = Math.floor((Math.max(xa, xb) - originX) / cell);
        const r0 = Math.floor((Math.min(ya, yb) - originY) / cell);
        const r1 = Math.floor((Math.max(ya, yb) - originY) / cell);
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) crossed.add(r * columns + c);
        }
      }
    }
  }
  const whole = new Map<number, string | null>();

  const test = (key: number, lon: number, lat: number): string | null => {
    for (const index of grid.get(key) ?? []) {
      const part = parts[index] as Part;
      if (lon < part.minX || lon > part.maxX || lat < part.minY || lat > part.maxY) continue;
      if (inside(part, lon, lat)) return codes[part.area] ?? null;
    }
    return null;
  };

  return {
    codes,
    locate(lon, lat) {
      const c = Math.floor((lon - originX) / cell);
      const r = Math.floor((lat - originY) / cell);
      if (c < 0 || r < 0 || c >= columns || r >= rows) return null;
      const key = r * columns + c;
      if (crossed.has(key)) return test(key, lon, lat);
      let answer = whole.get(key);
      if (answer === undefined) {
        answer = test(key, originX + (c + 0.5) * cell, originY + (r + 0.5) * cell);
        whole.set(key, answer);
      }
      return answer;
    },
  };
}

/**
 * The area of an ETRS-TM35FIN (EPSG:3067) point, as the building package gives it, converted to
 * WGS84 first. Permit points are already WGS84 and go to `locate` directly.
 */
export function locateTm35(index: AreaIndex, easting: number, northing: number): string | null {
  const [lon, lat] = fromTm35(easting, northing);
  return index.locate(lon, lat);
}
