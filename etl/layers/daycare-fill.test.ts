import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fillDaycares, osmSourceId, SAME_DAYCARE_METRES } from './daycare-fill.ts';
import type { DaycarePoint } from './daycares.ts';
import { type Kindergarten, loadOpl } from './load.ts';
import { fromTm35, toTm35 } from './tm35fin.ts';

// A PTV daycare in central Jyväskylä, and places at given metres east of it.
const [E, N] = [434970, 6902048];
const at = (east: number, north = 0): [number, number] => fromTm35(E + east, N + north);

const ptv = (id: string, east = 0): DaycarePoint => {
  const [lon, lat] = at(east);
  return { id, name: `PTV ${id}`, lon, lat, municipality: '179', source: 'ptv' };
};

const kindergarten = (
  id: number,
  east: number,
  tags: Record<string, string> = {},
): Kindergarten => {
  const [lon, lat] = at(east);
  return {
    type: 'node',
    id,
    tags: { amenity: 'kindergarten', name: `OSM ${id}`, ...tags },
    lon,
    lat,
  };
};

test('a kindergarten 60 m from a PTV daycare is dropped, one 90 m away is added', () => {
  const fill = fillDaycares([ptv('a')], [kindergarten(1, 60), kindergarten(2, 90)]);
  assert.deepEqual(
    fill.daycares.map((d) => `${d.source} ${d.sourceId}`),
    ['ptv a', 'osm node/2'],
  );
  assert.equal(fill.duplicates, 1);
  assert.equal(fill.added, 1);
  assert.equal(fill.seen, 2);
});

test('exactly 75 m is within reach, so a duplicate; just over is not', () => {
  const fill = fillDaycares(
    [ptv('a')],
    [kindergarten(1, SAME_DAYCARE_METRES - 0.01), kindergarten(2, SAME_DAYCARE_METRES + 0.5)],
  );
  assert.deepEqual(
    fill.daycares.filter((d) => d.source === 'osm').map((d) => d.sourceId),
    ['node/2'],
  );
  // The distance is measured in TM35FIN metres, across the 75 m grid cells.
  const [x] = toTm35(...at(SAME_DAYCARE_METRES));
  assert.ok(Math.abs(x - E - SAME_DAYCARE_METRES) < 0.01);
});

test('a kindergarten near a PTV daycare in a neighbouring grid cell is still found', () => {
  const fill = fillDaycares([ptv('a', 74)], [kindergarten(1, 0), kindergarten(2, 148)]);
  assert.equal(fill.duplicates, 2);
  assert.equal(fill.added, 0);
});

test('a closed kindergarten is left out', () => {
  const fill = fillDaycares(
    [],
    [
      kindergarten(1, 500, { 'disused:amenity': 'kindergarten' }),
      kindergarten(2, 900, { opening_hours: 'closed' }),
      kindergarten(3, 1300),
    ],
  );
  assert.equal(fill.closed, 2);
  assert.deepEqual(
    fill.daycares.map((d) => d.sourceId),
    ['node/3'],
  );
});

test('a way kindergarten is placed at its centre and keeps its source id', async () => {
  const loaded = await loadOpl([
    'n1 v1 dV c1 t i1 u T x25.0 y62.0',
    'n2 v1 dV c1 t i1 u T x25.2 y62.0',
    'n3 v1 dV c1 t i1 u T x25.2 y62.2',
    'w10 v1 dV c1 t i1 u Tamenity=kindergarten,name=Päiväkoti%20%Ruusu,building=yes Nn1,n2,n3,n1',
  ]);
  const fill = fillDaycares([], loaded.kindergartens);
  assert.equal(fill.daycares.length, 1);
  const [way] = fill.daycares;
  assert.equal(way?.source, 'osm');
  assert.equal(way?.sourceId, 'way/10');
  assert.equal(way?.name, 'Päiväkoti Ruusu');
  assert.equal(way?.municipality, null);
  // The centre of the triangle's three corners.
  assert.ok(Math.abs((way?.lon ?? 0) - 25.1333) < 0.001, String(way?.lon));
  assert.ok(Math.abs((way?.lat ?? 0) - 62.0667) < 0.001, String(way?.lat));
});

test('the PTV daycares come first, each source sorted by id, and keep their fields', () => {
  const fill = fillDaycares(
    [ptv('c'), ptv('a', 2000)],
    [kindergarten(20, 5000), kindergarten(3, 9000, { name: '' })],
  );
  assert.deepEqual(
    fill.daycares.map((d) => d.sourceId),
    ['a', 'c', 'node/20', 'node/3'],
  );
  assert.equal(fill.daycares[0]?.municipality, '179');
  assert.equal(fill.daycares[0]?.name, 'PTV a');
  assert.equal(fill.daycares[3]?.name, '');
  assert.equal(osmSourceId({ type: 'relation', id: 6 }), 'relation/6');
});
