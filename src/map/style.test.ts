import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { StyleSpecification } from 'maplibre-gl';

import {
  FILL_LAYER,
  LINE_LAYER,
  SELECTED_LAYER,
  SOURCE_ID,
  areaAttribution,
  areaSource,
  fallbackStyle,
  withAreas,
} from './style.ts';

const SOURCE = areaSource('https://example.test/t/abcd1234/{z}/{x}/{y}.pbf', 2026);
const AREA_LAYERS = [FILL_LAYER, LINE_LAYER, SELECTED_LAYER];

function basemap(): StyleSpecification {
  return {
    version: 8,
    sources: { openmaptiles: { type: 'vector', url: 'https://tiles.example/planet' } },
    layers: [
      { id: 'background', type: 'background' },
      { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water' },
      { id: 'road', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation' },
      { id: 'place_label', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place' },
      { id: 'poi_label', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi' },
    ],
  };
}

describe('map style', () => {
  test('the area source uses our tiles, zoom 4–10 and the attribution with the year', () => {
    assert.deepEqual(SOURCE.tiles, ['https://example.test/t/abcd1234/{z}/{x}/{y}.pbf']);
    assert.equal(SOURCE.minzoom, 4);
    assert.equal(SOURCE.maxzoom, 10);
    assert.match(
      SOURCE.attribution ?? '',
      /^Postinumeroalueet 2026: Tilastokeskus, <a href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/deed\.fi"/,
    );
    assert.match(SOURCE.attribution ?? '', />CC BY 4\.0<\/a>$/);
  });

  test('an invalid year is not put into the attribution', () => {
    assert.throws(() => areaAttribution(Number.NaN), /invalid area vintage/);
    assert.throws(() => areaAttribution(1e9), /invalid area vintage/);
  });

  test('areas go below the first label layer of the basemap', () => {
    const style = withAreas(basemap(), SOURCE);
    assert.deepEqual(
      style.layers.map((l) => l.id),
      ['background', 'water', 'road', ...AREA_LAYERS, 'place_label', 'poi_label'],
    );
    assert.deepEqual(Object.keys(style.sources), ['openmaptiles', SOURCE_ID]);
  });

  test('the basemap style itself is not modified', () => {
    const original = basemap();
    withAreas(original, SOURCE);
    assert.deepEqual(original, basemap());
  });

  test('without label layers the areas go on top', () => {
    const style = withAreas(
      { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] },
      SOURCE,
    );
    assert.deepEqual(
      style.layers.map((l) => l.id),
      ['bg', ...AREA_LAYERS],
    );
  });

  test('the fallback style has only a background and the areas, with no external URLs', () => {
    const style = fallbackStyle(SOURCE);
    assert.deepEqual(
      style.layers.map((l) => l.id),
      ['background', ...AREA_LAYERS],
    );
    assert.deepEqual(Object.keys(style.sources), [SOURCE_ID]);
    assert.equal(style.glyphs, undefined);
    assert.equal(style.sprite, undefined);
  });

  test('all area layers read the pno layer of the pno source', () => {
    for (const layer of fallbackStyle(SOURCE).layers.filter((l) => AREA_LAYERS.includes(l.id))) {
      assert.ok('source' in layer && layer.source === SOURCE_ID, layer.id);
      assert.ok('source-layer' in layer && layer['source-layer'] === 'pno', layer.id);
    }
  });
});
