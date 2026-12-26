import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DISTANCE_LAYERS } from '../core/distance-layers.ts';
import { fi } from '../i18n/fi.ts';
import { daycareLayer } from './daycares.ts';
import { busLayer, metroLayer, railLayer, tramLayer } from './rail.ts';
import { schoolLayer, upperLayer } from './schools.ts';
import { shopsLayer } from './shops.ts';

const LAYERS = [
  shopsLayer,
  schoolLayer,
  upperLayer,
  daycareLayer,
  railLayer,
  metroLayer,
  tramLayer,
  busLayer,
];

describe('the layers of places', () => {
  test('the eight layers in order, with their defaults', () => {
    assert.deepEqual(
      DISTANCE_LAYERS.map((l) => [l.id, l.defaultKm]),
      [
        ['shops', 5],
        ['school', 3],
        ['upper', 10],
        ['daycare', 3],
        ['rail', 5],
        ['metro', 1],
        ['tram', 1],
        ['bus', 0.5],
      ],
    );
  });

  test('every layer has its definition, its texts and OpenStreetMap in its attribution', () => {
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

  test('the list names what the layer shows', () => {
    assert.equal(upperLayer.texts.listCount(4), 'Näkyvät lukiot (4)');
    assert.equal(tramLayer.texts.listCount(4), 'Näkyvät raitiovaunupysäkit (4)');
    assert.equal(busLayer.texts.km(0.25), '250 m');
    assert.equal(busLayer.texts.zoomIn, 'Lähennä nähdäksesi bussipysäkit');
  });

  test('the details: a school has its kind, a daycare is a päiväkoti, and each names its source', () => {
    assert.equal(schoolLayer.detailField, 'kind');
    assert.equal(schoolLayer.texts.credit('Tilastokeskus'), 'Tilastokeskus');
    assert.equal(daycareLayer.kind, 'päiväkoti');
    assert.equal(daycareLayer.texts.credit('ptv'), 'Suomi.fi-palvelutietovaranto');
    assert.equal(daycareLayer.texts.credit('osm'), '© OpenStreetMap contributors');
  });

  test('a station or stop shows its kind and its own source, and the map credits every source', () => {
    for (const layer of [railLayer, metroLayer, tramLayer, busLayer]) {
      assert.equal(layer.detailField, 'kind');
    }
    assert.equal(railLayer.texts.credit('digitraffic'), 'Fintraffic / digitraffic.fi');
    assert.equal(tramLayer.texts.credit('hsl'), 'HSL');
    assert.equal(tramLayer.texts.credit('tampere'), 'Tampereen kaupunki');
    assert.match(
      railLayer.attribution,
      /^Juna-asemat: Fintraffic \/ digitraffic\.fi, CC BY 4\.0 \| /,
    );
    assert.equal(busLayer.texts.credit('fintraffic'), 'Fintraffic');
    assert.match(metroLayer.attribution, /^Metroasemat: HSL, CC BY 4\.0 \| /);
    assert.match(tramLayer.attribution, /: HSL, Tampereen kaupunki, CC BY 4\.0 \| /);
    assert.match(busLayer.attribution, /^Bussipysäkit: Fintraffic, CC BY 4\.0 \| /);
  });
});
