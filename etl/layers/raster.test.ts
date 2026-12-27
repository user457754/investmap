import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dataSteps } from '../../src/core/distance-layers.ts';
import { SegmentIndex, shopDistances } from './distance.ts';
import { GraphBuilder, NodeTable } from './graph.ts';
import {
  bandRaster,
  bandsPresent,
  distanceRaster,
  fillOutside,
  insideMask,
  NONE,
  OUTSIDE_BAND,
  OUTSIDE_CODE,
  parsePoly,
  vrt,
  type Grid,
  type Ring,
} from './raster.ts';
import { fromTm35 } from './tm35fin.ts';

const X0 = 400000;
const Y0 = 6900000;
const STEPS = dataSteps('shops');

/** A straight 12 km road east from a shop at (X0, Y0), and a grid around it. */
function setup(limit = 10_000) {
  const nodes = new NodeTable();
  for (let i = 0; i <= 12; i++) {
    const [lon, lat] = fromTm35(X0 + i * 1000, Y0);
    nodes.add(i + 1, lon, lat);
  }
  const builder = new GraphBuilder(nodes);
  builder.addWay({ highway: 'residential' }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  const graph = builder.build();
  const distances = shopDistances(graph, new SegmentIndex(graph), [{ x: X0, y: Y0 }], limit);
  // 100 m cells from 1 km west to 13 km east and 1 km either side of the road.
  const grid: Grid = { x0: X0 - 1000, y1: Y0 + 1000, cell: 100, cols: 140, rows: 20 };
  const cells = distanceRaster(grid, graph, distances);
  const cellAt = (x: number, y: number) =>
    Math.floor((Y0 + 1000 - y) / 100) * grid.cols + Math.floor((x - (X0 - 1000)) / 100);
  return { grid, cells, distances, bands: bandRaster(cells, STEPS), cellAt };
}

test('a cell 200 m from a road point 9.5 km from the shop has code 40, the 10 km band', () => {
  const { cells, bands, cellAt } = setup();
  // Cell centre (X0 + 9550, Y0 + 250), 250 m off the road. The smallest road distance plus straight
  // line comes from a road point a little back towards the shop, about 9.69 km in all: between the
  // exact minimum (9,684 m) and the point straight across (9,800 m).
  const i = cellAt(X0 + 9550, Y0 + 250);
  assert.ok(cells[i]! * 10 >= 9684 && cells[i]! * 10 <= 9800, String(cells[i]));
  assert.equal(bands[i], 40);
});

test('band codes count quarter kilometres', () => {
  // Distances in 10 m units: 0, 250, 260, 500 and 510 m, 5 km, 5.01 km, 10 km, and beyond it.
  const units = Uint16Array.from([0, 25, 26, 50, 51, 500, 501, 1000, 1001, NONE]);
  const bands = bandRaster(units, STEPS);
  assert.deepEqual([...bands], [1, 1, 2, 2, 4, 20, 40, 40, 0, 0]);
  // Beyond 10 km inside the boundary: the band beyond them, labelled 21.
  const filled = fillOutside(bands, new Uint8Array(units.length).fill(1));
  assert.deepEqual([...filled.slice(-2)], [OUTSIDE_CODE, OUTSIDE_CODE]);
  assert.equal(OUTSIDE_CODE, 84);
  assert.deepEqual(bandsPresent(filled), [0.25, 0.5, 1, 5, 10, OUTSIDE_BAND]);
});

test('a bus stop has the bands of a shop; a railway station starts at the 1 km band', () => {
  // 100 m, 300 m, 1 km, 1.01 km and 7 km.
  const units = Uint16Array.from([10, 30, 100, 101, 700]);
  assert.deepEqual([...bandRaster(units, dataSteps('bus'))], [1, 2, 4, 8, 40]);
  assert.deepEqual([...bandRaster(units, dataSteps('rail'))], [4, 4, 4, 8, 40]);
});

test('the road search and the raster stop at the limit', () => {
  const { cells, distances } = setup(5100);
  assert.deepEqual(
    [...distances.metres].map((m) => Number.isFinite(m)),
    Array.from({ length: 13 }, (_, i) => i <= 5),
  );
  assert.ok(cells.every((units) => units === NONE || units <= 510));
});

test('a cell 400 m from the road has no band', () => {
  const { cells, bands, cellAt } = setup();
  const i = cellAt(X0 + 5050, Y0 + 450);
  assert.equal(cells[i], NONE);
  assert.equal(bands[i], 0);
});

test('bands follow the distance and stop at 10 km; next to the shop is the 250 m band', () => {
  const { bands, cellAt } = setup();
  assert.equal(bands[cellAt(X0 + 50, Y0 + 50)], 1);
  assert.equal(bands[cellAt(X0 + 350, Y0 + 50)], 2);
  assert.equal(bands[cellAt(X0 + 750, Y0 + 50)], 4);
  assert.equal(bands[cellAt(X0 + 1950, Y0 - 50)], 8);
  assert.deepEqual(bandsPresent(bands), [0.25, 0.5, 1, 2, 3, 4, 5, 10]);
  // West of the shop the road does not continue: only the 300 m buffer around the shop's node.
  assert.equal(bands[cellAt(X0 - 450, Y0 + 50)], 0);
  assert.equal(bands[cellAt(X0 - 250, Y0 + 50)], 2);
});

test('the VRT header names the projection, the grid and the raw file', () => {
  const text = vrt(
    { x0: 50000, y1: 7800000, cell: 100, cols: 7200, rows: 12000 },
    '/tmp/x/bands.bin',
  );
  assert.match(text, /rasterXSize="7200" rasterYSize="12000"/);
  assert.match(text, /EPSG:3067/);
  assert.match(text, /<GeoTransform>50000, 100, 0, 7800000, 0, -100<\/GeoTransform>/);
  assert.match(text, /relativeToVRT="1">bands.bin</);
  assert.match(text, /<NoDataValue>0<\/NoDataValue>/);
});

test('cells inside the boundary without a band get band 21; cells outside it keep none', () => {
  const { grid, bands, cellAt } = setup();
  // The boundary covers the west half of the grid, with a 300 m square hole near the shop.
  const west: Ring = [
    [X0 - 1000, Y0 + 1000],
    [X0 + 6000, Y0 + 1000],
    [X0 + 6000, Y0 - 1000],
    [X0 - 1000, Y0 - 1000],
  ];
  const hole: Ring = [
    [X0 - 900, Y0 + 900],
    [X0 - 600, Y0 + 900],
    [X0 - 600, Y0 + 600],
    [X0 - 900, Y0 + 600],
  ];
  const mask = insideMask(grid, [west, hole]);
  const filled = fillOutside(bands.slice(), mask);
  // 400 m off the road, inside the boundary: beyond every band.
  assert.equal(filled[cellAt(X0 + 2050, Y0 + 450)], OUTSIDE_CODE);
  // The same distance off the road east of the boundary, and inside the hole: still none.
  assert.equal(filled[cellAt(X0 + 8050, Y0 + 450)], 0);
  assert.equal(filled[cellAt(X0 - 750, Y0 + 750)], 0);
  // A cell with a band keeps it.
  assert.equal(filled[cellAt(X0 + 50, Y0 + 50)], 1);
  assert.deepEqual(bandsPresent(filled).at(-1), OUTSIDE_BAND);
});

test('a .poly file is read as rings of longitude and latitude, holes included', () => {
  const rings = parsePoly(
    'finland\n1\n   2.0E+01   6.0E+01\n   2.1E+01   6.0E+01\n   2.1E+01   6.1E+01\nEND\n!2\n 20.2 60.2\n 20.3 60.2\n 20.3 60.3\nEND\nEND\n',
  );
  assert.deepEqual(rings, [
    [
      [20, 60],
      [21, 60],
      [21, 61],
    ],
    [
      [20.2, 60.2],
      [20.3, 60.2],
      [20.3, 60.3],
    ],
  ]);
  assert.throws(() => parsePoly('empty\nEND\n'), /no rings/);
});
