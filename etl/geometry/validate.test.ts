import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { SnapshotValidationError, validateLayer, type LayerFeature } from './validate.ts';

const SQUARE = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ],
  ],
};
const MUNICIPALITIES = new Map([
  ['091', 'Helsinki'],
  ['179', 'Jyväskylä'],
]);

function feature(code: unknown, overrides: Record<string, unknown> = {}): LayerFeature {
  return {
    geometry: SQUARE,
    properties: {
      posti_alue: code,
      nimi: `Alue ${String(code)}`,
      namn: `Område ${String(code)}`,
      kunta: '179',
      ...overrides,
    },
  };
}

/** A valid layer of `n` areas with codes 40000, 40001, …, plus the given extra features. */
function layer(n: number, ...extra: LayerFeature[]): LayerFeature[] {
  const out: LayerFeature[] = [];
  for (let i = 0; i < n; i++) out.push(feature(String(40000 + i).padStart(5, '0')));
  return [...out, ...extra];
}

function problemsOf(fn: () => unknown): readonly string[] {
  try {
    fn();
  } catch (e) {
    assert.ok(
      e instanceof SnapshotValidationError,
      `expected SnapshotValidationError, got ${String(e)}`,
    );
    return e.problems;
  }
  assert.fail('expected validation to fail');
}

describe('validateLayer', () => {
  test('accepts a valid layer and returns records in postal code order', () => {
    const features = layer(
      2999,
      feature('00100', { kunta: '091', nimi: 'Helsinki keskusta - Etu-Töölö' }),
    );
    const records = validateLayer(features.reverse(), MUNICIPALITIES);
    assert.equal(records.length, 3000);
    assert.deepEqual(records[0], {
      code: '00100',
      nameFi: 'Helsinki keskusta - Etu-Töölö',
      nameSv: 'Område 00100',
      municipalityCode: '091',
      municipalityFi: 'Helsinki',
    });
    assert.equal(records[1]?.code, '40000');
  });

  test('leading zeros: Helsinki city centre is the string 00100', () => {
    const records = validateLayer(layer(2999, feature('00100', { kunta: '091' })), MUNICIPALITIES);
    const helsinki = records.find((r) => r.municipalityCode === '091');
    assert.equal(helsinki?.code, '00100');
    assert.equal(typeof helsinki?.code, 'string');
  });

  test('duplicate postal code is rejected and named', () => {
    const problems = problemsOf(() =>
      validateLayer(
        layer(2999, feature('00100', { kunta: '091' }), feature('00100', { kunta: '091' })),
        MUNICIPALITIES,
      ),
    );
    assert.deepEqual(problems, ['00100: postal code occurs more than once']);
  });

  for (const n of [2899, 3101]) {
    test(`area count ${n} is outside the expected range`, () => {
      const problems = problemsOf(() => validateLayer(layer(n), MUNICIPALITIES));
      assert.deepEqual(problems, [`area count ${n} is outside 2900–3100`]);
    });
  }

  for (const bad of [100, '100', '0010A', null]) {
    test(`postal code ${JSON.stringify(bad)} is rejected`, () => {
      const problems = problemsOf(() => validateLayer(layer(2999, feature(bad)), MUNICIPALITIES));
      assert.equal(problems.length, 1);
      assert.match(problems[0] ?? '', /postal code is not a five-digit string/);
    });
  }

  test('missing geometry is rejected', () => {
    const noGeometry = { ...feature('00100', { kunta: '091' }), geometry: null };
    assert.deepEqual(
      problemsOf(() => validateLayer(layer(2999, noGeometry), MUNICIPALITIES)),
      ['00100: no geometry'],
    );
  });

  test('missing Finnish name is rejected', () => {
    const problems = problemsOf(() =>
      validateLayer(layer(2999, feature('00100', { kunta: '091', nimi: '  ' })), MUNICIPALITIES),
    );
    assert.deepEqual(problems, ['00100: no Finnish name']);
  });

  test('unknown municipality code is rejected', () => {
    const problems = problemsOf(() =>
      validateLayer(layer(2999, feature('00100', { kunta: '999' })), MUNICIPALITIES),
    );
    assert.deepEqual(problems, ['00100: municipality code 999 has no name']);
  });

  test('every problem is reported in one error', () => {
    const problems = problemsOf(() =>
      validateLayer(
        [feature('00100', { kunta: '999' }), feature('00100', { kunta: '091', nimi: '' })],
        MUNICIPALITIES,
      ),
    );
    assert.equal(problems.length, 4);
  });
});
