// The zones as a raster in ETRS-TM35FIN: every cell centre within 300 m of a network point gets
// that point's road distance plus the straight line, and the cells are then cut into whole
// kilometre bands 1–20. Written as a raw byte file with a GDAL VRT header for polygonising.

import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';

import { MAX_METRES, type Distances } from './distance.ts';
import type { Graph } from './graph.ts';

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
export const BANDS = 20;

/** The distance raster in 10 m units, filled from every network point that has a distance. */
export function distanceRaster(grid: Grid, graph: Graph, distances: Distances): Uint16Array {
  const cells = new Uint16Array(grid.cols * grid.rows).fill(NONE);
  const { nodes, segA, segB, segLength, segCount } = graph;
  const { metres } = distances;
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
        if (total > MAX_METRES) continue;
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
      if (d > MAX_METRES) continue;
      mark(ax + f * vx, ay + f * vy, d);
    }
  }
  return cells;
}

/** Whole kilometre bands: 1 for distances up to 1 km, …, 20 up to 20 km; 0 for none. */
export function bandRaster(distances: Uint16Array): Uint8Array {
  const bands = new Uint8Array(distances.length);
  for (let i = 0; i < distances.length; i++) {
    const units = distances[i]!;
    if (units === NONE) continue;
    bands[i] = Math.max(1, Math.ceil(units / 100));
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

/** Which of the bands 1–20 have at least one cell. */
export function bandsPresent(bands: Uint8Array): number[] {
  const seen = new Uint8Array(BANDS + 1);
  for (const b of bands) seen[b] = 1;
  const present: number[] = [];
  for (let b = 1; b <= BANDS; b++) if (seen[b]) present.push(b);
  return present;
}
