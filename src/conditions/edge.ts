// The parts of the all-met outline that need no map: which pixels are the edge, where a point falls
// on the canvas, and which zone pieces are drawn. See outline.ts.

import type { ExpressionSpecification } from 'maplibre-gl';

import type { LayerDistances } from '../core/distance-layers.ts';
import type { Level } from '../core/level.ts';
import { withinFilter } from '../distance-layers/style.ts';

/** The longest canvas side: a tilted map has more ground in view than the screen has pixels. */
const MAX_SIDE = 4096;

/** What to outline: the places within every layer's distance, in the areas `allMet` of `level`. */
export interface OutlineMode {
  distances: LayerDistances;
  allMet: readonly number[];
  level: Level;
}

export interface ZoneOutline {
  /**
   * Outlines `mode` whenever the map comes to rest; null for no outline. The outline of other
   * conditions goes at once, so a wrong edge is never shown.
   */
  set(mode: OutlineMode | null): void;
}

/** Alpha below this is unmet: a pixel only partly covered, but not the seam between two pieces. */
const MET_ALPHA = 90;

/**
 * 1 for each covered pixel, else 0. `pixels` are a canvas's, each as one number, whose highest
 * byte is the alpha on every little-endian machine. Signed, as an opaque colour is then a small
 * integer, which the loops handle several times faster.
 */
export function metPixels(pixels: Int32Array): Uint8Array {
  const met = new Uint8Array(pixels.length);
  for (let i = 0; i < met.length; i++) if ((pixels[i] ?? 0) >>> 24 >= MET_ALPHA) met[i] = 1;
  return met;
}

/** Makes the marked pixels `colour` and the others transparent. */
export function paintPixels(pixels: Int32Array, marked: Uint8Array, colour: number): void {
  pixels.fill(0);
  for (let i = 0; i < marked.length; i++) if (marked[i]) pixels[i] = colour;
}

/**
 * The edge of the met pixels (1 in `met`, row by row): those with an unmet pixel at most `width`
 * pixels away along the rows and the columns. Pixels outside the grid count as met, so no edge
 * runs along the grid's own border.
 */
export function edgePixels(met: Uint8Array, columns: number, width: number): Uint8Array {
  const inRow = new Uint8Array(met.length);
  const edge = new Uint8Array(met.length);
  const far = width + 1;
  // Pixels since the last unmet one along each row, both ways.
  for (let start = 0; start < met.length; start += columns) {
    let since = far;
    for (let i = start; i < start + columns; i++) {
      since = met[i] ? since + 1 : 0;
      if (since <= width) inRow[i] = 1;
    }
    since = far;
    for (let i = start + columns - 1; i >= start; i--) {
      since = met[i] ? since + 1 : 0;
      if (since <= width) inRow[i] = 1;
    }
  }
  // Then along the columns, all of them a row at a time: far faster than one after another.
  const since = new Int32Array(columns);
  const row = (start: number) => {
    for (let x = 0; x < columns; x++) {
      const n = inRow[start + x] ? 0 : (since[x] ?? 0) + 1;
      since[x] = n;
      if (n <= width && met[start + x]) edge[start + x] = 1;
    }
  };
  since.fill(far);
  for (let start = 0; start < met.length; start += columns) row(start);
  since.fill(far);
  for (let start = met.length - columns; start >= 0 && columns > 0; start -= columns) row(start);
  return edge;
}

/** Web Mercator, both axes from 0 to 1, y growing to the south. */
export const mercator = (lon: number, lat: number): [x: number, y: number] => [
  (lon + 180) / 360,
  (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
];

export interface Box {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** The canvas over `box` at `scale` pixels per world width, and where a point falls on it. */
export function frame(box: Box, scale: number) {
  const [x0, y0] = mercator(box.west, box.north);
  const [x1, y1] = mercator(box.east, box.south);
  const fit = Math.min(scale, MAX_SIDE / Math.max(x1 - x0, y1 - y0));
  const width = Math.max(1, Math.round((x1 - x0) * fit));
  const height = Math.max(1, Math.round((y1 - y0) * fit));
  const kx = width / (x1 - x0);
  const ky = height / (y1 - y0);
  return {
    width,
    height,
    /** The part of the scale that is left after the limit on the canvas's size. */
    share: fit / scale,
    at: (lon: number, lat: number): [number, number] => {
      const [x, y] = mercator(lon, lat);
      return [(x - x0) * kx, (y - y0) * ky];
    },
  };
}

/** The zone pieces of `level`'s areas in `allMet` within `km`. */
export const pieceFilter = (
  km: number,
  allMet: readonly number[],
  level: Level,
): ExpressionSpecification => [
  'all',
  withinFilter(km),
  ['match', ['get', level], [...allMet], true, false],
];
