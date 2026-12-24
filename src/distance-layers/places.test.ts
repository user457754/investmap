import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DISTANCE_LAYERS } from '../core/distance-layers.ts';
import { fi } from '../i18n/fi.ts';
import { daycareLayer } from './daycares.ts';
import { railLayer, tramLayer } from './rail.ts';
import { schoolLayer, upperLayer } from './schools.ts';
import { shopsLayer } from './shops.ts';

const LAYERS = [shopsLayer, schoolLayer, upperLayer, daycareLayer, railLayer, tramLayer];

describe('the layers of places', () => {
  test('the six layers in order, with their defaults and the same steps', () => {
    assert.deepEqual(
      DISTANCE_LAYERS.map((l) => [l.id, l.defaultKm]),
      [
        ['shops', 5],
        ['school', 3],
        ['upper', 10],
        ['daycare', 3],
        ['rail', 5],
        ['tram', 1],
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
    assert.equal(schoolLayer.texts.within(3), 'peruskoulu alle 3 km');
    assert.equal(upperLayer.texts.within(10), 'lukio alle 10 km');
    assert.equal(daycareLayer.texts.within(0.5), 'päiväkoti alle 500 m');
    assert.equal(upperLayer.texts.listCount(4), 'Näkyvät lukiot (4)');
    assert.equal(railLayer.texts.within(5), 'juna-asema alle 5 km');
    assert.equal(tramLayer.texts.within(0.5), 'metroasema tai raitiovaunupysäkki alle 500 m');
    assert.equal(tramLayer.texts.listCount(4), 'Näkyvät metro- ja raitiovaunupysäkit (4)');
  });

  test('the details: a school has its kind, a daycare is a päiväkoti, and each names its source', () => {
    assert.equal(schoolLayer.detailField, 'kind');
    assert.equal(schoolLayer.texts.credit('Tilastokeskus'), 'Tilastokeskus');
    assert.equal(daycareLayer.kind, 'päiväkoti');
    assert.equal(daycareLayer.texts.credit('ptv'), 'Suomi.fi-palvelutietovaranto');
    assert.equal(daycareLayer.texts.credit('osm'), '© OpenStreetMap contributors');
  });

  test('a station or stop shows its kind and its own source, and the map credits every source', () => {
    for (const layer of [railLayer, tramLayer]) assert.equal(layer.detailField, 'kind');
    assert.equal(railLayer.texts.credit('digitraffic'), 'Fintraffic / digitraffic.fi');
    assert.equal(tramLayer.texts.credit('hsl'), 'HSL');
    assert.equal(tramLayer.texts.credit('tampere'), 'Tampereen kaupunki');
    assert.match(
      railLayer.attribution,
      /^Juna-asemat: Fintraffic \/ digitraffic\.fi, CC BY 4\.0 \| /,
    );
    assert.match(tramLayer.attribution, /: HSL, Tampereen kaupunki, CC BY 4\.0 \| /);
  });
});
