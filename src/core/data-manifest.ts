// data-manifest.json: written by the data build, read first by the app. It names the current
// content-hashed data files. The app validates it, since it arrives over the network.

import type { AreaIndex } from './area-index.ts';

export interface DataManifest {
  version: 1;
  /** Build date, YYYY-MM-DD. */
  generated: string;
  /** Year of the postal code area division. */
  areaVintage: number;
  /** Path of the area index, relative to the site root, e.g. `data/areas.e1278019.json`. */
  areas: string;
  /** Tile URL template relative to the site root, e.g. `t/c3a03fbb/{z}/{x}/{y}.pbf`. */
  tiles: string;
}

const AREAS_PATH = /^data\/areas\.[0-9a-f]{8}\.json$/;
const TILES_PATH = /^t\/[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/;

export function parseManifest(json: unknown): DataManifest {
  const m = json as Partial<DataManifest> | null;
  if (
    typeof m !== 'object' ||
    m === null ||
    m.version !== 1 ||
    typeof m.generated !== 'string' ||
    !Number.isInteger(m.areaVintage) ||
    typeof m.areas !== 'string' ||
    !AREAS_PATH.test(m.areas) ||
    typeof m.tiles !== 'string' ||
    !TILES_PATH.test(m.tiles)
  ) {
    throw new Error('data manifest is not valid');
  }
  return m as DataManifest;
}

export function parseAreaIndex(json: unknown): AreaIndex {
  const x = json as Partial<AreaIndex> | null;
  const strings = (a: unknown): a is string[] =>
    Array.isArray(a) && a.every((s) => typeof s === 'string');
  if (
    typeof x !== 'object' ||
    x === null ||
    !Number.isInteger(x.vintage) ||
    !strings(x.codes) ||
    !strings(x.names) ||
    !strings(x.municipalities) ||
    x.names.length !== x.codes.length ||
    x.municipalities.length !== x.codes.length
  ) {
    throw new Error('area index is not valid');
  }
  return x as AreaIndex;
}
