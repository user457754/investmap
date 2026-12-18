import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { AreaRecord } from '../etl/geometry/validate.ts';
import { searchData } from './search-data.ts';

const area = (code: string, nameFi: string, nameSv: string): AreaRecord => ({
  code: code as AreaRecord['code'],
  nameFi,
  nameSv,
  municipalityCode: '091',
  municipalityFi: 'Helsinki',
});

const AREAS = [
  area('00100', 'Helsinki keskusta - Etu-Töölö', 'Helsingfors centrum - Främre Tölö'),
  area('00250', 'Taka-Töölö', 'Taka-Töölö'),
];

const polygon = (code: string) => ({
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [24.912345, 60.16],
        [24.95, 60.16],
        [24.95, 60.187654],
        [24.912345, 60.16],
      ],
    ],
  },
  properties: { posti_alue: code },
});

const multiPolygon = (code: string) => ({
  geometry: {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [24.9, 60.18],
          [24.91, 60.18],
          [24.91, 60.19],
          [24.9, 60.18],
        ],
      ],
      [
        [
          [24.92, 60.2],
          [24.93, 60.2],
          [24.93, 60.21],
          [24.92, 60.2],
        ],
      ],
    ],
  },
  properties: { posti_alue: code },
});

describe('search data', () => {
  test('Swedish names and bounding boxes in area index order', () => {
    // The layer order differs from the area order on purpose.
    const data = searchData(AREAS, { features: [multiPolygon('00250'), polygon('00100')] });
    assert.deepEqual(data, {
      sv: ['Helsingfors centrum - Främre Tölö', ''],
      bbox: [
        [24.9123, 60.16, 24.95, 60.1877],
        [24.9, 60.18, 24.93, 60.21],
      ],
    });
  });

  test('an area without a feature fails naming its code', () => {
    assert.throws(
      () => searchData(AREAS, { features: [polygon('00100')] }),
      /area 00250 has no feature/,
    );
  });

  test('a feature without an area fails naming its code', () => {
    assert.throws(
      () => searchData(AREAS, { features: [polygon('00100'), polygon('00250'), polygon('99999')] }),
      /feature 99999 has no area/,
    );
  });
});
