import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OSMIUM_FILTER, parseToolVersions } from './pipeline.ts';

test('tool versions: GDAL before and from 3.12, and osmium', () => {
  assert.deepEqual(
    parseToolVersions(
      'osmium version 1.18.0\nlibosmium version 2.22.0\n',
      'GDAL 3.10.3, released 2025/04/01\n',
    ),
    { osmium: '1.18.0', gdal: '3.10.3' },
  );
  assert.deepEqual(
    parseToolVersions('osmium version 1.19.0\n', 'GDAL 3.12.2 "Chicoutimi", released 2026/02/03\n'),
    { osmium: '1.19.0', gdal: '3.12.2' },
  );
  assert.throws(() => parseToolVersions('', 'GDAL 3.12.2'), /osmium or GDAL version/);
});

test('the osmium filter keeps roads, ferries, the three shop kinds and kindergartens', () => {
  assert.deepEqual(OSMIUM_FILTER, [
    'w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified,residential,living_street,service,road',
    'w/route=ferry',
    'nwr/shop=supermarket,grocery,convenience',
    'nwr/amenity=kindergarten',
  ]);
});
