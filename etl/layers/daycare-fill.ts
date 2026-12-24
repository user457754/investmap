// The daycare layer's places: the PTV daycares, filled with OpenStreetMap kindergartens that PTV
// lacks. A kindergarten is added only when no PTV daycare lies within 75 m of it, measured in
// ETRS-TM35FIN metres; names are not compared, because the two sources spell them differently.
// Closed kindergartens are left out by the same rule as closed shops.
import type { DaycarePoint } from './daycares.ts';
import type { Kindergarten } from './load.ts';
import { isClosed } from './select.ts';
import { toTm35 } from './tm35fin.ts';

/** An OpenStreetMap kindergarten within this many metres of a PTV daycare is the same place. */
export const SAME_DAYCARE_METRES = 75;

export interface Daycare {
  source: 'ptv' | 'osm';
  /** The PTV channel id, or the OpenStreetMap object as `node/123`, `way/45` or `relation/6`. */
  sourceId: string;
  name: string;
  /** WGS84. */
  lon: number;
  lat: number;
  /** The PTV municipality code; null for OpenStreetMap places. */
  municipality: string | null;
}

export interface DaycareFill {
  /** PTV daycares, then the added kindergartens, each group sorted by source id. */
  daycares: Daycare[];
  /** Kindergartens in the extract. */
  seen: number;
  closed: number;
  /** Kindergartens within 75 m of a PTV daycare. */
  duplicates: number;
  added: number;
}

const CELL = SAME_DAYCARE_METRES;

const byId = (a: Daycare, b: Daycare): number =>
  a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0;

/** `node/123`, `way/45`, `relation/6`: the OpenStreetMap object's type and id. */
export function osmSourceId(kindergarten: Pick<Kindergarten, 'type' | 'id'>): string {
  return `${kindergarten.type}/${kindergarten.id}`;
}

export function fillDaycares(
  ptv: readonly DaycarePoint[],
  kindergartens: readonly Kindergarten[],
): DaycareFill {
  // PTV daycares in 75 m cells, so each kindergarten checks only its own and the eight neighbours.
  const grid = new Map<string, [number, number][]>();
  for (const p of ptv) {
    const [x, y] = toTm35(p.lon, p.lat);
    const key = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
    const list = grid.get(key);
    if (list === undefined) grid.set(key, [[x, y]]);
    else list.push([x, y]);
  }
  const nearPtv = (x: number, y: number): boolean => {
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const [px, py] of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (Math.hypot(px - x, py - y) <= SAME_DAYCARE_METRES) return true;
        }
      }
    }
    return false;
  };

  const fromPtv: Daycare[] = ptv.map((p) => ({
    source: 'ptv',
    sourceId: p.id,
    name: p.name,
    lon: p.lon,
    lat: p.lat,
    municipality: p.municipality,
  }));
  const fromOsm: Daycare[] = [];
  let closed = 0;
  let duplicates = 0;
  for (const k of kindergartens) {
    if (isClosed(k.tags)) {
      closed += 1;
      continue;
    }
    const [x, y] = toTm35(k.lon, k.lat);
    if (nearPtv(x, y)) {
      duplicates += 1;
      continue;
    }
    fromOsm.push({
      source: 'osm',
      sourceId: osmSourceId(k),
      name: k.tags.name ?? '',
      lon: k.lon,
      lat: k.lat,
      municipality: null,
    });
  }
  return {
    daycares: [...fromPtv.sort(byId), ...fromOsm.sort(byId)],
    seen: kindergartens.length,
    closed,
    duplicates,
    added: fromOsm.length,
  };
}
