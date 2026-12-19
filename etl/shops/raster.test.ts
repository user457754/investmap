import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SegmentIndex, shopDistances } from './distance.ts';
import { GraphBuilder, NodeTable } from './graph.ts';
import { bandRaster, bandsPresent, distanceRaster, NONE, vrt, type Grid } from './raster.ts';
import { fromTm35 } from './tm35fin.ts';

const X0 = 400000;
const Y0 = 6900000;

/** A straight 12 km road east from a shop at (X0, Y0), and a grid around it. */
function setup() {
  const nodes = new NodeTable();
  for (let i = 0; i <= 12; i++) {
    const [lon, lat] = fromTm35(X0 + i * 1000, Y0);
    nodes.add(i + 1, lon, lat);
  }
  const builder = new GraphBuilder(nodes);
  builder.addWay({ highway: 'residential' }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  const graph = builder.build();
  const distances = shopDistances(graph, new SegmentIndex(graph), [{ x: X0, y: Y0 }]);
  // 100 m cells from 1 km west to 13 km east and 1 km either side of the road.
  const grid: Grid = { x0: X0 - 1000, y1: Y0 + 1000, cell: 100, cols: 140, rows: 20 };
  const cells = distanceRaster(grid, graph, distances);
  const cellAt = (x: number, y: number) =>
    Math.floor((Y0 + 1000 - y) / 100) * grid.cols + Math.floor((x - (X0 - 1000)) / 100);
  return { grid, cells, bands: bandRaster(cells), cellAt };
}

test('a cell 200 m from a road point 9.5 km from the shop is in band 10', () => {
  const { cells, bands, cellAt } = setup();
  // Cell centre (X0 + 9550, Y0 + 250), 250 m off the road. The smallest road distance plus straight
  // line comes from a road point a little back towards the shop, about 9.69 km in all: between the
  // exact minimum (9,684 m) and the point straight across (9,800 m).
  const i = cellAt(X0 + 9550, Y0 + 250);
  assert.ok(cells[i]! * 10 >= 9684 && cells[i]! * 10 <= 9800, String(cells[i]));
  assert.equal(bands[i], 10);
});

test('a cell 400 m from the road has no band', () => {
  const { cells, bands, cellAt } = setup();
  const i = cellAt(X0 + 5050, Y0 + 450);
  assert.equal(cells[i], NONE);
  assert.equal(bands[i], 0);
});

test('bands follow the distance and stop at 20 km; next to the shop is band 1', () => {
  const { bands, cellAt } = setup();
  assert.equal(bands[cellAt(X0 + 50, Y0 + 50)], 1);
  assert.equal(bands[cellAt(X0 + 1950, Y0 - 50)], 2);
  assert.deepEqual(bandsPresent(bands), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  // West of the shop the road does not continue: only the 300 m buffer around the shop's node.
  assert.equal(bands[cellAt(X0 - 450, Y0 + 50)], 0);
  assert.equal(bands[cellAt(X0 - 250, Y0 + 50)], 1);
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
