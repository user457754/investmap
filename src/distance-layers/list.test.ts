import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { placeList, type PlaceFeatureLike } from './list.ts';

const FIELDS = {
  idField: 'id',
  titleField: 'name',
  detailField: 'chain',
  unnamed: 'Nimetön kauppa',
};
const shop = (id: number, name: string | null, chain: string | null): PlaceFeatureLike => ({
  properties: { type: 'node', id, name, chain },
  geometry: { type: 'Point', coordinates: [25.7 + id / 1000, 62.2] },
});

describe('list of places in view', () => {
  test('one entry per place, in Finnish order by name and then chain, Ä and Ö after Z', () => {
    const { total, places } = placeList(
      [
        shop(1, 'Ässä', null),
        shop(2, 'K-Market Keskusta', 'K-Market'),
        shop(3, 'Alepa', 'Alepa'),
        shop(2, 'K-Market Keskusta', 'K-Market'),
        shop(4, 'Zeta', null),
        shop(5, null, 'Sale'),
      ],
      FIELDS,
    );
    assert.equal(total, 5);
    assert.deepEqual(
      places.map((p) => [p.title, p.detail]),
      [
        ['Alepa', 'Alepa'],
        ['K-Market Keskusta', 'K-Market'],
        ['Nimetön kauppa', 'Sale'],
        ['Zeta', null],
        ['Ässä', null],
      ],
    );
  });

  test('at most the limit is listed, and the total counts every place', () => {
    const features = Array.from({ length: 60 }, (_, i) => shop(i, `Kauppa ${i}`, null));
    const { total, places } = placeList(features, FIELDS);
    assert.equal(total, 60);
    assert.equal(places.length, 50);
    assert.equal(places[1]?.title, 'Kauppa 1');
  });

  test('a feature that is not a point with an id is left out', () => {
    const { total } = placeList(
      [
        { properties: { id: 1, name: 'A' }, geometry: { type: 'Polygon', coordinates: [] } },
        { properties: { name: 'B' }, geometry: { type: 'Point', coordinates: [25, 62] } },
      ],
      FIELDS,
    );
    assert.equal(total, 0);
  });

  test("each layer's own id property tells its places apart, and the source is kept", () => {
    const daycare = (id: string, source: string): PlaceFeatureLike => ({
      properties: { name: 'Päiväkoti', source, source_id: id },
      geometry: { type: 'Point', coordinates: [25.7, 62.2] },
    });
    const { total, places } = placeList(
      [daycare('a', 'ptv'), daycare('a', 'ptv'), daycare('b', 'osm')],
      { idField: 'source_id', titleField: 'name', unnamed: '' },
    );
    assert.equal(total, 2);
    assert.deepEqual(
      places.map((p) => p.source),
      ['ptv', 'osm'],
    );
  });
});
