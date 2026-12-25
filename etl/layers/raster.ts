// The zones as a raster in ETRS-TM35FIN: every cell centre within 300 m of a network point gets
// that point's road distance plus the straight line, and the cells are then cut into the bands of
// the layer's own distances, such as 500 m and every whole kilometre to 20 km. A band's byte code
// is its longest distance in quarter kilometres, so its label in km is code / 4. Every other cell
// inside Finland's boundary gets code 84, OUTSIDE_CODE, labelled 21, OUTSIDE_BAND, in every layer:
// no place within the layer's longest distance by road, or further than 300 m from a road. Written
// as a raw byte file with a GDAL VRT header for polygonising.

import { writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { Distances } from './distance.ts';
import type { Graph } from './graph.ts';

/** Finland's boundary polygon in osmium's poly format, from Geofabrik's extract definitions. */
export const FINLAND_POLY = join(import.meta.dirname, 'finland.poly');

export interface Grid {
  /** West edge, metres. */
  x0: number;
  /** North edge, metres. */
  y1: number;
  /** Cell size, metres. */
  cell: number;
  cols: number;
  rows: number;
}

export const BUFFER_METRES = 300;
export const SAMPLE_METRES = 50;
/** Distances are stored in units of 10 m; this marks a cell with none. */
export const NONE = 65535;
/** The label of the band of the cells inside the boundary that are in none of the others. */
export const OUTSIDE_BAND = 21;
/** The byte code of that band: its label in quarter kilometres. */
export const OUTSIDE_CODE = OUTSIDE_BAND * 4;

/** A band's label in km from its byte code: a quarter of the code. */
export const codeKm = (code: number): number => code / 4;

/** The distance raster in 10 m units, filled from every network point that has a distance. */
export function distanceRaster(grid: Grid, graph: Graph, distances: Distances): Uint16Array {
  const cells = new Uint16Array(grid.cols * grid.rows).fill(NONE);
  const { nodes, segA, segB, segLength, segCount } = graph;
  const { metres, limit } = distances;
  const reach = Math.ceil(BUFFER_METRES / grid.cell);
  const mark = (x: number, y: number, d: number): void => {
    const c0 = Math.floor((x - grid.x0) / grid.cell);
    const r0 = Math.floor((grid.y1 - y) / grid.cell);
    for (let r = Math.max(0, r0 - reach); r <= Math.min(grid.rows - 1, r0 + reach); r++) {
      const cy = grid.y1 - (r + 0.5) * grid.cell;
      for (let c = Math.max(0, c0 - reach); c <= Math.min(grid.cols - 1, c0 + reach); c++) {
        const cx = grid.x0 + (c + 0.5) * grid.cell;
        const off = Math.hypot(cx - x, cy - y);
        if (off > BUFFER_METRES) continue;
        const total = d + off;
        if (total > limit) continue;
        const units = Math.ceil(total / 10);
        const i = r * grid.cols + c;
        if (units < cells[i]!) cells[i] = units;
      }
    }
  };
  for (let s = 0; s < segCount; s++) {
    const a = segA[s]!;
    const b = segB[s]!;
    const da = metres[a]!;
    const db = metres[b]!;
    if (!Number.isFinite(da) && !Number.isFinite(db)) continue;
    const length = segLength[s]!;
    const steps = Math.max(1, Math.ceil(length / SAMPLE_METRES));
    const ax = nodes.x[a]!;
    const ay = nodes.y[a]!;
    const vx = nodes.x[b]! - ax;
    const vy = nodes.y[b]! - ay;
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      const d = Math.min(da + f * length, db + (1 - f) * length);
      if (d > limit) continue;
      mark(ax + f * vx, ay + f * vy, d);
    }
  }
  return cells;
}

/**
 * Band codes in quarter kilometres: each cell's is that of the shortest of `steps` (km, shortest
 * first) that reaches it, so 2 up to 0.5 km and 80 up to 20 km; 0 for none.
 */
export function bandRaster(distances: Uint16Array, steps: readonly number[]): Uint8Array {
  // The code for every distance in units of 10 m, up to the longest step.
  const codes = new Uint8Array(Math.round((steps.at(-1) ?? 0) * 100) + 1);
  let from = 0;
  for (const km of steps) {
    const to = Math.round(km * 100) + 1;
    codes.fill(km * 4, from, to);
    from = to;
  }
  const bands = new Uint8Array(distances.length);
  for (let i = 0; i < distances.length; i++) {
    bands[i] = codes[distances[i]!] ?? 0;
  }
  return bands;
}

/** GDAL VRT header for the raw band file: EPSG:3067, north-up, 0 as no data. */
export function vrt(grid: Grid, rawFile: string): string {
  return [
    `<VRTDataset rasterXSize="${grid.cols}" rasterYSize="${grid.rows}">`,
    '  <SRS dataAxisToSRSAxisMapping="1,2">EPSG:3067</SRS>',
    `  <GeoTransform>${grid.x0}, ${grid.cell}, 0, ${grid.y1}, 0, -${grid.cell}</GeoTransform>`,
    '  <VRTRasterBand dataType="Byte" band="1" subClass="VRTRawRasterBand">',
    '    <NoDataValue>0</NoDataValue>',
    `    <SourceFilename relativeToVRT="1">${basename(rawFile)}</SourceFilename>`,
    '    <ImageOffset>0</ImageOffset>',
    '    <PixelOffset>1</PixelOffset>',
    `    <LineOffset>${grid.cols}</LineOffset>`,
    '  </VRTRasterBand>',
    '</VRTDataset>',
    '',
  ].join('\n');
}

/** Writes `<base>.bin` and `<base>.vrt`; returns the VRT path. */
export function writeBands(grid: Grid, bands: Uint8Array, base: string): string {
  writeFileSync(`${base}.bin`, bands);
  writeFileSync(`${base}.vrt`, vrt(grid, `${base}.bin`));
  return `${base}.vrt`;
}

/** The labels in km of the bands that have at least one cell, in order. */
export function bandsPresent(bands: Uint8Array): number[] {
  const seen = new Uint8Array(256);
  for (const b of bands) seen[b] = 1;
  const present: number[] = [];
  for (let code = 1; code <= OUTSIDE_CODE; code++) if (seen[code]) present.push(codeKm(code));
  return present;
}

/** A ring of [x, y] points in the grid's metres; the last point joins the first. */
export type Ring = readonly (readonly [number, number])[];

/**
 * Which cells have their centre inside the rings, by the even-odd rule, so a hole ring cuts its
 * area out. One scan line per row: the crossings of the ring edges with the row's centre line,
 * sorted, fill the cells between each pair.
 */
export function insideMask(grid: Grid, rings: readonly Ring[]): Uint8Array {
  const mask = new Uint8Array(grid.cols * grid.rows);
  const crossings: number[] = [];
  for (let r = 0; r < grid.rows; r++) {
    const y = grid.y1 - (r + 0.5) * grid.cell;
    crossings.length = 0;
    for (const ring of rings) {
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i]!;
        const [bx, by] = ring[(i + 1) % ring.length]!;
        if (ay > y === by > y) continue;
        crossings.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      // Cells whose centre x0 + (c + 0.5) * cell lies in [from, to).
      const from = Math.max(0, Math.ceil((crossings[k]! - grid.x0) / grid.cell - 0.5));
      const to = Math.min(grid.cols, Math.ceil((crossings[k + 1]! - grid.x0) / grid.cell - 0.5));
      mask.fill(1, r * grid.cols + from, r * grid.cols + Math.max(from, to));
    }
  }
  return mask;
}

/** Puts OUTSIDE_CODE into every cell inside the mask that has no band; changes `bands` in place. */
export function fillOutside(bands: Uint8Array, inside: Uint8Array): Uint8Array {
  for (let i = 0; i < bands.length; i++) if (bands[i] === 0 && inside[i]) bands[i] = OUTSIDE_CODE;
  return bands;
}

/**
 * Reads an osmium polygon file (`.poly`): a name line, then rings of `x y` lines each ending
 * with `END`, holes named with a leading `!`, and a final `END`. Returns the rings as
 * [lon, lat] points; holes are rings like the others, for the even-odd rule.
 */
export function parsePoly(text: string): [number, number][][] {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const rings: [number, number][][] = [];
  let ring: [number, number][] | null = null;
  for (const line of lines.slice(1)) {
    if (line === '') continue;
    if (line === 'END') {
      if (ring) rings.push(ring);
      ring = null;
      continue;
    }
    if (ring === null) {
      ring = [];
      continue;
    }
    const [lon, lat] = line.split(/\s+/).map(Number);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error(`bad .poly line: ${line}`);
    ring.push([lon!, lat!]);
  }
  if (rings.length === 0) throw new Error('the .poly file has no rings');
  return rings;
}
