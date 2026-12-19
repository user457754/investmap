import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadOpl } from './load.ts';
import { removeDuplicates } from './select.ts';
import { buildSummary } from './summary.ts';

const lines = readFileSync(join(import.meta.dirname, 'fixtures', 'smoke.opl'), 'utf8').split('\n');

test('the fixture loads into a network, shops and the shops left out', async () => {
  const loaded = await loadOpl(lines);
  assert.equal(loaded.graph.nodes.count, 36);
  assert.deepEqual(
    {
      ...loaded.network,
      roadKm: Math.round(loaded.network.roadKm * 10) / 10,
      ferryKm: Math.round(loaded.network.ferryKm * 10) / 10,
    },
    {
      roads: 4,
      excludedRoads: 1,
      ferries: 1,
      footFerries: 1,
      roadKm: 9.8,
      ferryKm: 1.5,
      missingRefs: 0,
    },
  );
  assert.deepEqual(loaded.excluded, { closed: 0, fuel: 1, brand: 0, kiosk: 1 });
  assert.equal(loaded.withoutGeometry, 0);
  assert.deepEqual(
    loaded.shops.map((s) => `${s.type}/${s.id} ${s.kind} ${s.chain ?? '-'}`),
    [
      'node/100 supermarket S-market',
      'node/103 convenience -',
      'node/104 supermarket -',
      'node/105 convenience K-Market',
      'way/1100 convenience K-Market',
      'relation/2000 supermarket Lidl',
    ],
  );
  const lidl = loaded.shops.find((s) => s.type === 'relation')!;
  assert.ok(
    Math.abs(lidl.lon - 25.105) < 0.01 && Math.abs(lidl.lat - 62.218) < 0.01,
    `${lidl.lon},${lidl.lat}`,
  );
});

test('the summary counts the deduplicated shops by kind and chain', async () => {
  const loaded = await loadOpl(lines);
  const { shops, removed } = removeDuplicates(loaded.shops);
  const summary = buildSummary({
    source: { url: 'u', bytes: 1, sha256: 's', md5: 'm', osm: 't' },
    tools: { osmium: '1.18.0', gdal: '3.10.3' },
    shops,
    excluded: loaded.excluded,
    duplicatesRemoved: removed,
    unsnapped: [shops[2]!],
    network: loaded.network,
    zones: { cellMetres: 100, bufferMetres: 300, bands: [1, 2], features: 3 },
  });
  assert.equal(summary.shops.total, 5);
  assert.deepEqual(summary.shops.byKind, { supermarket: 3, grocery: 0, convenience: 2 });
  assert.deepEqual(Object.keys(summary.shops.byChain), ['(none)', 'K-Market', 'Lidl', 'S-market']);
  assert.deepEqual(summary.shops.unsnapped, [{ type: 'node', id: 104, name: 'Saaren kauppa' }]);
  assert.equal(summary.licence, 'ODbL-1.0');
  assert.equal(summary.network.ferryKm, 1.5);
});

test('objects out of order are rejected', async () => {
  await assert.rejects(loadOpl([lines.find((l) => l.startsWith('w'))!, lines[0]!]), /out of order/);
});
