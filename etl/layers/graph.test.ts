import assert from 'node:assert/strict';
import { test } from 'node:test';

import { distanceAt, SegmentIndex, shopDistances } from './distance.ts';
import { GraphBuilder, NodeTable, wayRole } from './graph.ts';
import { fromTm35, toTm35 } from './tm35fin.ts';

// Test networks are laid out in TM35FIN metres around a point in central Finland.
const X0 = 400000;
const Y0 = 6900000;

function network(
  points: Record<number, [number, number]>,
  ways: { tags: Record<string, string>; refs: number[] }[],
) {
  const nodes = new NodeTable();
  for (const id of Object.keys(points)
    .map(Number)
    .sort((a, b) => a - b)) {
    const [dx, dy] = points[id]!;
    const [lon, lat] = fromTm35(X0 + dx, Y0 + dy);
    nodes.add(id, lon, lat);
  }
  const builder = new GraphBuilder(nodes);
  for (const way of ways) builder.addWay(way.tags, way.refs);
  const graph = builder.build();
  return { graph, index: new SegmentIndex(graph), counts: builder.counts, nodes };
}

const at = (dx: number, dy: number) => ({ x: X0 + dx, y: Y0 + dy });
const near = (a: number, b: number, tolerance = 0.01) => Math.abs(a - b) < tolerance;

test('way roles: car roads, closed roads, car and foot ferries', () => {
  assert.equal(wayRole({ highway: 'residential' }), 'road');
  assert.equal(wayRole({ highway: 'service', access: 'private' }), 'excluded road');
  assert.equal(wayRole({ highway: 'track' }), undefined);
  assert.equal(wayRole({ highway: 'footway' }), undefined);
  assert.equal(wayRole({ highway: 'primary', motor_vehicle: 'no' }), 'excluded road');
  assert.equal(wayRole({ highway: 'primary', motorcar: 'private' }), 'excluded road');
  assert.equal(wayRole({ route: 'ferry', motor_vehicle: 'yes' }), 'ferry');
  assert.equal(wayRole({ route: 'ferry', motorcar: 'yes' }), 'ferry');
  assert.equal(wayRole({ route: 'ferry', foot: 'yes' }), 'foot ferry');
});

test('distances along a straight road from a shop by the road', () => {
  const { graph, index } = network({ 1: [0, 0], 2: [1000, 0], 3: [3000, 0] }, [
    { tags: { highway: 'residential' }, refs: [1, 2, 3] },
  ]);
  const d = shopDistances(graph, index, [at(0, 100)], 20_000);
  assert.deepEqual(d.unsnapped, []);
  assert.ok(near(d.metres[0]!, 100));
  assert.ok(near(d.metres[1]!, 1100));
  assert.ok(near(d.metres[2]!, 3100));
  // A point halfway between nodes 2 and 3, 50 m off the road.
  const p = distanceAt(graph, index, d, X0 + 2000, Y0 - 50);
  assert.ok(p && near(p.metres, 50 + 2000 + 100), JSON.stringify(p));
  assert.equal(p?.shop, 0);
});

test('a shop beside the middle of a segment seeds both ends exactly', () => {
  const { graph, index } = network({ 1: [0, 0], 2: [1000, 0] }, [
    { tags: { highway: 'tertiary' }, refs: [1, 2] },
  ]);
  const d = shopDistances(graph, index, [at(250, 30)], 20_000);
  assert.ok(near(d.metres[0]!, 30 + 250));
  assert.ok(near(d.metres[1]!, 30 + 750));
});

test('the nearest of two shops wins, and the result names it', () => {
  const { graph, index } = network({ 1: [0, 0], 2: [5000, 0], 3: [10000, 0] }, [
    { tags: { highway: 'primary' }, refs: [1, 2, 3] },
  ]);
  const d = shopDistances(graph, index, [at(0, 0), at(10000, 0)], 20_000);
  assert.equal(d.shop[0], 0);
  assert.equal(d.shop[2], 1);
  assert.ok(near(d.metres[1]!, 5000));
});

test('a private road carries no distance', () => {
  const { graph, index, counts } = network({ 1: [0, 0], 2: [1000, 0], 3: [2000, 0] }, [
    { tags: { highway: 'residential' }, refs: [1, 2] },
    { tags: { highway: 'service', access: 'private' }, refs: [2, 3] },
  ]);
  const d = shopDistances(graph, index, [at(0, 0)], 20_000);
  assert.ok(near(d.metres[1]!, 1000));
  assert.equal(d.metres[2], Infinity);
  assert.equal(counts.excludedRoads, 1);
});

test('a car ferry carries distance by its length, a foot ferry does not', () => {
  const points: Record<number, [number, number]> = {
    1: [0, 0],
    2: [1000, 0],
    3: [4000, 0],
    4: [5000, 0],
  };
  const road = (refs: number[]) => ({ tags: { highway: 'unclassified' }, refs });
  const car = network(points, [
    road([1, 2]),
    { tags: { route: 'ferry', motor_vehicle: 'yes' }, refs: [2, 3] },
    road([3, 4]),
  ]);
  const dc = shopDistances(car.graph, car.index, [at(0, 0)], 20_000);
  assert.ok(near(dc.metres[3]!, 5000));
  assert.equal(car.counts.ferries, 1);
  assert.ok(near(car.counts.ferryKm, 3));
  const foot = network(points, [
    road([1, 2]),
    { tags: { route: 'ferry', foot: 'yes' }, refs: [2, 3] },
    road([3, 4]),
  ]);
  const df = shopDistances(foot.graph, foot.index, [at(0, 0)], 20_000);
  assert.equal(df.metres[3], Infinity);
  assert.equal(foot.counts.footFerries, 1);
});

test('a disconnected island without a shop has no distance anywhere', () => {
  const { graph, index } = network(
    { 1: [0, 0], 2: [1000, 0], 10: [9000, 9000], 11: [9500, 9000] },
    [
      { tags: { highway: 'residential' }, refs: [1, 2] },
      { tags: { highway: 'residential' }, refs: [10, 11] },
    ],
  );
  const d = shopDistances(graph, index, [at(0, 0)], 20_000);
  assert.equal(d.metres[2], Infinity);
  assert.equal(d.metres[3], Infinity);
  assert.equal(distanceAt(graph, index, d, X0 + 9200, Y0 + 9000), undefined);
});

test('a place beside a cut-off yard road is joined to the connected network, not to the yard', () => {
  const { graph, index } = network({ 1: [0, 0], 2: [12000, 0], 10: [5000, 60], 11: [5070, 60] }, [
    { tags: { highway: 'residential' }, refs: [1, 2] },
    { tags: { highway: 'service' }, refs: [10, 11] },
  ]);
  const d = shopDistances(graph, index, [at(5030, 80)], 20_000);
  assert.ok(near(d.metres[0]!, 80 + 5030));
  assert.equal(d.metres[2], Infinity);
  // The distance at a point is joined by the same rule.
  const p = distanceAt(graph, index, d, X0 + 5030, Y0 + 80);
  assert.ok(p && p.shop === 0, JSON.stringify(p));
});

test('a place on a small island is joined to its road when no connected network is within 500 m', () => {
  const { graph, index } = network({ 1: [0, 0], 2: [12000, 0], 10: [5000, 700], 11: [6000, 700] }, [
    { tags: { highway: 'residential' }, refs: [1, 2] },
    { tags: { highway: 'unclassified' }, refs: [10, 11] },
  ]);
  const d = shopDistances(graph, index, [at(5000, 720)], 20_000);
  assert.deepEqual(d.unsnapped, []);
  assert.ok(near(d.metres[2]!, 20));
  assert.ok(near(d.metres[3]!, 1020));
  assert.equal(d.metres[0], Infinity);
});

test('a shop more than 500 m from every road is reported and seeds nothing', () => {
  const { graph, index } = network({ 1: [0, 0], 2: [1000, 0] }, [
    { tags: { highway: 'residential' }, refs: [1, 2] },
  ]);
  const d = shopDistances(graph, index, [at(0, 600), at(500, 400)], 20_000);
  assert.deepEqual(d.unsnapped, [0]);
  assert.equal(d.shop[0], 1);
});

test('the search stops at 20 km and keeps full precision on a long chain', () => {
  // 30 km of road in 7 m steps: with Float32 distances the search would stop early.
  const points: Record<number, [number, number]> = {};
  const refs: number[] = [];
  for (let i = 0; i <= 4300; i++) {
    points[i + 1] = [i * 7, 0];
    refs.push(i + 1);
  }
  const { graph, index } = network(points, [{ tags: { highway: 'residential' }, refs }]);
  const d = shopDistances(graph, index, [at(0, 0)], 20_000);
  assert.ok(near(d.metres[2857]!, 19999, 0.05));
  assert.equal(d.metres[2858], Infinity);
  let reached = 0;
  for (const m of d.metres) if (Number.isFinite(m)) reached++;
  assert.equal(reached, 2858);
});

test('nodes added out of order are rejected, and missing references are counted', () => {
  const nodes = new NodeTable();
  nodes.add(5, 25, 62);
  assert.throws(() => nodes.add(4, 25, 62), /out of order/);
  const builder = new GraphBuilder(nodes);
  builder.addWay({ highway: 'residential' }, [5, 99]);
  assert.equal(builder.counts.missingRefs, 1);
  const [x] = toTm35(25, 62);
  assert.ok(near(nodes.x[0]!, x));
});
