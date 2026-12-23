import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import type { PipelineResult } from './pipeline.ts';
import { readPrevious, releaseNotes, reportLines } from './run.ts';

test('the release notes name the licence, the attribution, the timestamp and the files', () => {
  const notes = releaseNotes('2026-12-18T21:21:19Z', [
    'shops.geojson.gz',
    'zones.geojson.gz',
    'summary.json',
  ]);
  assert.match(notes, /Open Database License 1\.0/);
  assert.match(notes, /© OpenStreetMap contributors/);
  assert.match(notes, /OpenStreetMap data of 2026-12-18T21:21:19Z/);
  assert.match(notes, /Files: shops\.geojson\.gz, zones\.geojson\.gz, summary\.json\.$/);
});

test('the report gives the count and its change, what was left out, unsnapped shops and references', () => {
  const result = {
    summary: {
      source: { url: 'u', bytes: 781257596, sha256: 'abc', md5: 'm', osm: '2026-12-18T21:21:19Z' },
      licence: 'ODbL-1.0',
      attribution: '© OpenStreetMap contributors',
      tools: { osmium: '1.18.0', gdal: '3.10.3' },
      network: {
        roads: 1,
        excludedRoads: 2,
        roadKm: 3,
        ferries: 93,
        footFerries: 5,
        ferryKm: 2503,
        missingRefs: 0,
      },
      grid: { cellMetres: 100, bufferMetres: 300 },
      layers: {
        shops: {
          label: 'Ruokakaupat',
          total: 2850,
          unsnapped: [{ type: 'node', id: 104, name: 'Saaren kauppa' }],
          zones: { bands: [0.5, 1, 2, 21], features: 10 },
          byKind: { supermarket: 1230, grocery: 11, convenience: 1609 },
          byChain: { '(none)': 500, 'K-Market': 720 },
          excluded: { closed: 3, fuel: 20, brand: 40, kiosk: 30 },
          duplicatesRemoved: 12,
        },
      },
    },
    references: [
      {
        point: { name: 'Inari', lon: 27, lat: 68.9, km: 0.4, shop: 'K-Market' },
        km: 0.5,
        shop: 'K-Market',
      },
    ],
  } as unknown as PipelineResult;
  const lines = reportLines(result, {
    tag: 'shops-2026-11-19-0123abcd',
    layers: { shops: 2838 },
  }).join('\n');
  assert.match(lines, /Grocery shops: 2850 \(\+12 since shops-2026-11-19-0123abcd\)\./);
  assert.match(
    lines,
    /left out: closed 3, fuel station 20, brand not a grocery chain 40, kiosk-like name 30/,
  );
  assert.match(lines, /node\/104 Saaren kauppa/);
  assert.match(lines, /Zones: bands 0\.5, 1, 2 km, and 21 beyond 20 km, 10 polygons\./);
  assert.match(lines, /- Inari: 0\.5 km \/ 0\.4 km, nearest shop K-Market/);
  assert.match(reportLines(result, undefined).join('\n'), /2850 \(first release\)/);
});

test('the previous counts come from the layer lock, else from the shop lock', () => {
  const root = mkdtempSync(join(tmpdir(), 'layers-previous-'));
  try {
    mkdirSync(join(root, 'data'));
    assert.equal(readPrevious(root), undefined);
    const asset = (name: string) => ({
      name,
      url: `https://github.com/o/r/releases/download/t/${name}`,
      sha256: 'b'.repeat(64),
      bytes: 10,
    });
    writeFileSync(
      join(root, 'data', 'shops.lock.json'),
      JSON.stringify({
        tag: 'shops-2026-12-22-23047546',
        osm: 'x',
        shops: 2838,
        contentSha256: 'a'.repeat(64),
        assets: [asset('shops.geojson.gz')],
      }),
    );
    // A shop release gives the count, but never counts as unchanged.
    assert.deepEqual(readPrevious(root), {
      tag: 'shops-2026-12-22-23047546',
      layers: { shops: 2838 },
    });
    const layers = {
      tag: 'layers-2026-12-23-ab12cd34',
      osm: 'x',
      layers: { shops: 2850 },
      contentSha256: 'c'.repeat(64),
      assets: ['shops.points.geojson.gz', 'shops.zones.geojson.gz', 'summary.json'].map(asset),
    };
    writeFileSync(join(root, 'data', 'layers.lock.json'), JSON.stringify(layers));
    assert.deepEqual(readPrevious(root), { tag: layers.tag, layers: layers.layers, lock: layers });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
