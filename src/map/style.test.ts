import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { StyleSpecification } from 'maplibre-gl';

import { NO_DATA_COLOUR, OUTSIDE_COLOUR, classify, classifyZones } from '../core/classify.ts';
import {
  AREA_BORDERS,
  FILL_LAYER,
  HATCH_IMAGE,
  LINE_LAYER,
  NO_DATA_LAYER,
  SELECTED_LAYER,
  SOURCE_ID,
  areaAttribution,
  areaSource,
  colouring,
  fallbackStyle,
  withAreas,
} from './style.ts';

const SOURCE = areaSource('https://example.test/t/abcd1234/{z}/{x}/{y}.pbf', 2026);
const AREA_LAYERS = [FILL_LAYER, NO_DATA_LAYER, LINE_LAYER, SELECTED_LAYER];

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
    const style = withAreas(basemap(), { pno: SOURCE });
    assert.deepEqual(
      style.layers.map((l) => l.id),
      ['background', 'water', 'road', ...AREA_LAYERS, 'place_label', 'poi_label'],
    );
    assert.deepEqual(Object.keys(style.sources), ['openmaptiles', SOURCE_ID]);
  });

  test('both levels: only the shown one is visible, and every fill is below every border', () => {
    const style = withAreas(basemap(), { pno: SOURCE, kunta: SOURCE }, 'kunta');
    const own = style.layers.filter((l) => /^(pno|kunta)-/.test(l.id));
    assert.deepEqual(
      own.map((l) => [l.id, l.layout?.visibility]),
      [
        ['kunta-fill', 'visible'],
        ['kunta-nodata', 'visible'],
        ['pno-fill', 'none'],
        ['pno-nodata', 'none'],
        ['kunta-line', 'visible'],
        ['kunta-selected', 'visible'],
        ['pno-line', 'none'],
        ['pno-selected', 'none'],
      ],
    );
    assert.deepEqual(AREA_BORDERS, ['kunta-line', 'pno-line']);
  });

  test('the basemap style itself is not modified', () => {
    const original = basemap();
    withAreas(original, { pno: SOURCE });
    assert.deepEqual(original, basemap());
  });

  test('without label layers the areas go on top', () => {
    const style = withAreas(
      { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background' }] },
      { pno: SOURCE },
    );
    assert.deepEqual(
      style.layers.map((l) => l.id),
      ['bg', ...AREA_LAYERS],
    );
  });

  test('the fallback style has only a background and the areas, with no external URLs', () => {
    const style = fallbackStyle({ pno: SOURCE });
    assert.deepEqual(
      style.layers.map((l) => l.id),
      ['background', ...AREA_LAYERS],
    );
    assert.deepEqual(Object.keys(style.sources), [SOURCE_ID]);
    assert.equal(style.glyphs, undefined);
    assert.equal(style.sprite, undefined);
  });

  test('all area layers read the pno layer of the pno source', () => {
    for (const layer of fallbackStyle({ pno: SOURCE }).layers.filter((l) =>
      AREA_LAYERS.includes(l.id),
    )) {
      assert.ok('source' in layer && layer.source === SOURCE_ID, layer.id);
      assert.ok('source-layer' in layer && layer['source-layer'] === 'pno', layer.id);
    }
  });
});

describe('colouring', () => {
  const ids = [100, 120, 130, 140, 150, 160, 40100];
  const values = [10, 20, 30, 40, 50, null, null];
  const states = [0, 0, 0, 0, 0, 3, 2];
  const c = colouring(classify(values, states), ids);

  test('every area id is in exactly one match branch, and areas without a value fall through', () => {
    assert.ok(Array.isArray(c.colour));
    const expr = c.colour as unknown[];
    assert.deepEqual(expr.slice(0, 2), ['match', ['id']]);
    assert.equal(expr.at(-1), NO_DATA_COLOUR);
    const labels = expr.slice(2, -1).filter((_, i) => i % 2 === 0) as number[][];
    const listed = labels.flat();
    assert.deepEqual(
      [...listed].sort((a, b) => a - b),
      [100, 120, 130, 140, 150],
    );
    assert.equal(new Set(listed).size, listed.length);
  });

  test('areas without a value get the hatch, the others do not', () => {
    assert.deepEqual(c.noData, ['match', ['id'], [160, 40100], true, false]);
  });

  test('no values: every area is no data', () => {
    const none = colouring(classify([null, null], [3, 3]), [100, 120]);
    assert.equal(none.colour, NO_DATA_COLOUR);
    assert.equal(none.noData, true);
  });

  test('all values: no hatch', () => {
    const all = colouring(classify([1, 2], [0, 0]), [100, 120]);
    assert.equal(all.noData, false);
  });

  test('the fallback style has the coloured fill and the hatch layer', () => {
    const style = fallbackStyle({ pno: SOURCE }, 'pno', c);
    const fill = style.layers.find((l) => l.id === FILL_LAYER);
    const hatch = style.layers.find((l) => l.id === NO_DATA_LAYER);
    assert.ok(fill && 'paint' in fill);
    assert.deepEqual((fill.paint as Record<string, unknown>)['fill-color'], c.colour);
    assert.ok(hatch && 'filter' in hatch);
    assert.deepEqual(hatch.filter, c.noData);
    assert.equal((hatch.paint as Record<string, unknown>)['fill-pattern'], HATCH_IMAGE);
  });

  test('the selected area is not filled with another colour', () => {
    const fill = fallbackStyle({ pno: SOURCE }, 'pno', c).layers.find((l) => l.id === FILL_LAYER);
    assert.ok(!JSON.stringify(fill).includes('selected'));
  });
});

describe('colouring of quarterly data', () => {
  // 100 and 120 lie in price area 0, 130 in price area 1 (suppressed), 140 in none.
  const ids = [100, 120, 130, 140];
  const c = colouring(
    classifyZones('level', [5000, 5000, null, null], [1, 1, 2, 3], [0, 0, 1, -1]),
    ids,
  );
  const expr = c.colour as unknown[];
  const colourOf = (id: number) => {
    for (let i = 2; i < expr.length - 1; i += 2) {
      if ((expr[i] as number[]).includes(id)) return expr[i + 1];
    }
    return expr.at(-1);
  };

  test('an area outside every price area is a flat grey, without hatch', () => {
    assert.equal(colourOf(140), OUTSIDE_COLOUR);
  });

  test('an area in a price area has the colour of its class', () => {
    assert.notEqual(colourOf(100), NO_DATA_COLOUR);
    assert.notEqual(colourOf(100), OUTSIDE_COLOUR);
    assert.equal(colourOf(100), colourOf(120));
  });

  test('a suppressed area inside a price area gets the no-data colour and the hatch', () => {
    assert.equal(colourOf(130), NO_DATA_COLOUR);
    assert.deepEqual(c.noData, ['match', ['id'], [130], true, false]);
  });
});
