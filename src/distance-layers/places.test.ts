import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DISTANCE_LAYERS } from '../core/distance-layers.ts';
import { fi } from '../i18n/fi.ts';
import { daycareLayer } from './daycares.ts';
import { schoolLayer, upperLayer } from './schools.ts';
import { shopsLayer } from './shops.ts';

const LAYERS = [shopsLayer, schoolLayer, upperLayer, daycareLayer];

describe('the school and daycare layers', () => {
  test('the four layers in order, with their defaults and the same steps', () => {
    assert.deepEqual(
      DISTANCE_LAYERS.map((l) => [l.id, l.defaultKm]),
      [
        ['shops', 5],
        ['school', 3],
        ['upper', 10],
        ['daycare', 3],
      ],
    );
    for (const l of DISTANCE_LAYERS) {
      assert.deepEqual([l.steps[0], l.steps[1], l.steps.at(-1), l.steps.length], [0.5, 1, 20, 21]);
    }
  });

  test('every layer has its definition, its switch texts and OpenStreetMap in its attribution', () => {
    assert.deepEqual(
      LAYERS.map((l) => l.id),
      DISTANCE_LAYERS.map((l) => l.id),
    );
    for (const l of LAYERS) {
      assert.ok(`${l.id}.switch` in fi && `${l.id}.loadError` in fi, l.id);
      assert.equal(l.pointsLayer, l.id);
      assert.match(l.attribution, /OpenStreetMap contributors/);
    }
  });

  test('the legend and the list name what the layer shows', () => {
    assert.equal(schoolLayer.texts.legend(3), 'Kirkas alue: peruskoulu alle 3 km tietä pitkin');
    assert.equal(upperLayer.texts.legend(10), 'Kirkas alue: lukio alle 10 km tietä pitkin');
    assert.equal(daycareLayer.texts.legend(0.5), 'Kirkas alue: päiväkoti alle 500 m tietä pitkin');
    assert.equal(upperLayer.texts.listCount(4), 'Näkyvät lukiot (4)');
  });

  test('the details: a school has its kind, a daycare is a päiväkoti, and each names its source', () => {
    assert.equal(schoolLayer.detailField, 'kind');
    assert.equal(schoolLayer.texts.credit('Tilastokeskus'), 'Tilastokeskus');
    assert.equal(daycareLayer.kind, 'päiväkoti');
    assert.equal(daycareLayer.texts.credit('ptv'), 'Suomi.fi-palvelutietovaranto');
    assert.equal(daycareLayer.texts.credit('osm'), '© OpenStreetMap contributors');
  });
});
