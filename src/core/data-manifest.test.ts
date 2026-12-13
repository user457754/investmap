import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseAreaIndex, parseManifest } from './data-manifest.ts';

const MANIFEST = {
  version: 1,
  generated: '2026-12-13',
  areaVintage: 2026,
  areas: 'data/areas.e1278019.json',
  tiles: 't/c3a03fbb/{z}/{x}/{y}.pbf',
};

describe('data manifest', () => {
  test('accepts a valid manifest', () => {
    assert.deepEqual(parseManifest(MANIFEST), MANIFEST);
  });

  for (const [what, bad] of [
    ['another version', { ...MANIFEST, version: 2 }],
    ['an absolute areas URL', { ...MANIFEST, areas: 'https://example.com/areas.json' }],
    ['a path outside data/', { ...MANIFEST, areas: '../areas.e1278019.json' }],
    ['a tiles template on another host', { ...MANIFEST, tiles: '//example.com/{z}/{x}/{y}.pbf' }],
    ['a fractional vintage', { ...MANIFEST, areaVintage: 2026.5 }],
    ['null', null],
  ] as const) {
    test(`rejects ${what}`, () => {
      assert.throws(() => parseManifest(bad), /data manifest is not valid/);
    });
  }
});

describe('area index', () => {
  const INDEX = {
    vintage: 2026,
    codes: ['00100'],
    names: ['Helsinki keskusta'],
    municipalities: ['Helsinki'],
  };

  test('accepts a valid index', () => {
    assert.deepEqual(parseAreaIndex(INDEX), INDEX);
  });

  test('rejects arrays of different length or wrong types', () => {
    assert.throws(() => parseAreaIndex({ ...INDEX, names: [] }), /not valid/);
    assert.throws(() => parseAreaIndex({ ...INDEX, codes: [100] }), /not valid/);
  });
});
