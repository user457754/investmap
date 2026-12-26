import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { daycareLayer } from './daycares.ts';
import { busLayer, metroLayer, railLayer, tramLayer } from './rail.ts';
import { schoolLayer, upperLayer } from './schools.ts';
import { shopsLayer } from './shops.ts';
import { beforeId, dotLayer, layerSource, shapeCorners, zoneLayers } from './style.ts';

describe('distance layer style', () => {
  test('the cover is over every band beyond the distance, and the unseen fill over those within', () => {
    const [cover, within] = zoneLayers(shopsLayer, 5);
    assert.equal(cover?.id, 'shops-cover');
    assert.equal(cover['source-layer'], 'zones');
    assert.deepEqual(cover.filter, ['>', ['get', 'km'], 5]);
    assert.equal(within?.id, 'shops-within');
    assert.deepEqual(within.filter, ['<=', ['get', 'km'], 5]);
    assert.equal(within.paint?.['fill-opacity'], 0);
  });

  test('the source carries the OpenStreetMap attribution and the zoom range of the tiles', () => {
    const source = layerSource(shopsLayer, 'https://example.test/k/0123abcd/{z}/{x}/{y}.pbf');
    assert.match(
      String(source.attribution),
      /openstreetmap\.org\/copyright.*OpenStreetMap contributors/,
    );
    assert.deepEqual([source.minzoom, source.maxzoom], [4, 10]);
  });

  test('covers under the borders of either level; the outline under dots; dots under labels', () => {
    const fill = { id: 'pno-fill', type: 'fill' } as const;
    const line = { id: 'pno-line', type: 'line' } as const;
    const kunta = { id: 'kunta-line', type: 'line' } as const;
    const label = { id: 'place-label', type: 'symbol' } as const;
    assert.equal(beforeId([fill, line, label], 'cover'), 'pno-line');
    assert.equal(beforeId([fill, kunta, line, label], 'cover'), 'kunta-line');
    // Dots drawn as symbols count as dots, not as labels.
    for (const dots of [dotLayer(shopsLayer), dotLayer(schoolLayer)]) {
      assert.equal(beforeId([fill, line, dots, label], 'outline'), dots.id);
      assert.equal(beforeId([fill, line, dots, label], 'dot'), 'place-label');
      assert.equal(beforeId([fill, line, dots], 'dot'), undefined);
    }
    assert.equal(beforeId([fill, line], 'outline'), undefined);
  });

  test("every layer's dots have a shape and a colour of their own", () => {
    const layers = [
      shopsLayer,
      schoolLayer,
      upperLayer,
      daycareLayer,
      railLayer,
      metroLayer,
      tramLayer,
      busLayer,
    ];
    assert.equal(new Set(layers.map((l) => l.dotShape)).size, layers.length);
    assert.equal(new Set(layers.map((l) => l.dotColour)).size, layers.length);
    for (const { dotShape: shape } of layers) {
      if (shape === 'circle') continue;
      for (const [x, y] of shapeCorners(shape, 32)) {
        assert.ok(x > 0 && x < 32 && y > 0 && y < 32, shape);
      }
    }
  });
});
