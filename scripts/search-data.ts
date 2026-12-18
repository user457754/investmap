// The search file: what search needs beyond the area index. For every area, in area index order,
// its Swedish name (empty when it is the same as the Finnish one) and its bounding box from the
// geometry layer, so that choosing a search result can move the map to the whole area.

import type { AreaRecord } from '../etl/geometry/validate.ts';
import type { SearchData } from '../src/core/data-manifest.ts';

interface LayerFeature {
  geometry: { type: string; coordinates: unknown } | null;
  properties: { posti_alue?: unknown } | null;
}

/** Coordinates are rounded to 4 decimals, about 10 m. */
const round = (x: number) => Math.round(x * 1e4) / 1e4;

/** Visits every [lon, lat] position of a Polygon or MultiPolygon. */
function positions(coordinates: unknown, visit: (lon: number, lat: number) => void): void {
  if (!Array.isArray(coordinates)) return;
  const [lon, lat] = coordinates as unknown[];
  if (typeof lon === 'number' && typeof lat === 'number') {
    visit(lon, lat);
    return;
  }
  for (const inner of coordinates) positions(inner, visit);
}

function bbox(feature: LayerFeature, code: string): [number, number, number, number] {
  const type = feature.geometry?.type;
  if (type !== 'Polygon' && type !== 'MultiPolygon') {
    throw new Error(`search data: area ${code} has no polygon geometry`);
  }
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  positions(feature.geometry?.coordinates, (lon, lat) => {
    w = Math.min(w, lon);
    s = Math.min(s, lat);
    e = Math.max(e, lon);
    n = Math.max(n, lat);
  });
  if (!Number.isFinite(w) || !Number.isFinite(s)) {
    throw new Error(`search data: area ${code} has no coordinates`);
  }
  return [round(w), round(s), round(e), round(n)];
}

/**
 * Builds the search file for `areas` (area index order) from the raw geometry layer. Fails naming
 * the code when an area has no feature or a feature has no area.
 */
export function searchData(
  areas: readonly AreaRecord[],
  layer: { features: LayerFeature[] },
): SearchData {
  const byCode = new Map<string, LayerFeature>();
  for (const feature of layer.features) {
    const code = String(feature.properties?.posti_alue);
    if (byCode.has(code)) throw new Error(`search data: area ${code} has two features`);
    byCode.set(code, feature);
  }
  const known = new Set<string>(areas.map((a) => a.code));
  for (const code of byCode.keys()) {
    if (!known.has(code)) throw new Error(`search data: feature ${code} has no area`);
  }
  return {
    sv: areas.map((a) => (a.nameSv === a.nameFi ? '' : a.nameSv)),
    bbox: areas.map((a) => {
      const feature = byCode.get(a.code);
      if (!feature) throw new Error(`search data: area ${a.code} has no feature`);
      return bbox(feature, a.code);
    }),
  };
}
