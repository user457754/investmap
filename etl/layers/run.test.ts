import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PipelineResult } from './pipeline.ts';
import { releaseNotes, reportLines } from './run.ts';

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
      shops: {
        total: 2850,
        byKind: { supermarket: 1230, grocery: 11, convenience: 1609 },
        byChain: { '(none)': 500, 'K-Market': 720 },
        excluded: { closed: 3, fuel: 20, brand: 40, kiosk: 30 },
        duplicatesRemoved: 12,
        unsnapped: [{ type: 'node', id: 104, name: 'Saaren kauppa' }],
      },
      network: {
        roads: 1,
        excludedRoads: 2,
        roadKm: 3,
        ferries: 93,
        footFerries: 5,
        ferryKm: 2503,
        missingRefs: 0,
      },
      zones: { cellMetres: 100, bufferMetres: 300, bands: [0.5, 1, 2, 21], features: 10 },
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
    osm: 'x',
    shops: 2838,
    contentSha256: '0'.repeat(64),
    assets: [],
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
