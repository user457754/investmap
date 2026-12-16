import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PALETTES, classify } from '../core/classify.ts';
import type { Selection } from '../core/selection.ts';
import { formatNumber, formatValue } from './format.ts';
import { legendModel, selectionTitle, valueRow } from './legend.ts';

const DEFAULT: Selection = { metric: 'price_m2', dwellingType: 'flat2', year: 2025 };

describe('legend', () => {
  test('Default legend: 5 ranges in €/m², a no-data entry with 2,563 areas and the source', () => {
    const values = [
      ...Array.from({ length: 455 }, (_, i) => 1000 + i * 10),
      ...Array.from({ length: 2563 }, () => null),
    ];
    const states = values.map((v) => (v === null ? 3 : 0));
    const model = legendModel(DEFAULT, 'EUR/m2', '13mu', classify(values, states));
    assert.equal(model.title, 'Neliöhinta, kerrostalokaksiot, 2025');
    assert.equal(model.classes.length, 5);
    assert.deepEqual(
      model.classes.map((c) => c.colour),
      PALETTES[5],
    );
    for (const c of model.classes) assert.match(c.label, /–.* €\/m²$/);
    assert.equal(model.classes[0]?.label, `${formatNumber(1000)}–${formatValue(1900, 'EUR/m2')}`);
    assert.equal(model.noData, `Ei tietoa (${formatNumber(2563)} aluetta)`);
    assert.equal(model.source, 'Lähde: Tilastokeskus, taulukko 13mu, 2025, CC BY 4.0');
  });

  test('a class of one value shows the value once', () => {
    const model = legendModel(DEFAULT, 'EUR/m2', '13mu', classify([2000], [0]));
    assert.deepEqual(model.classes[0]?.label, formatValue(2000, 'EUR/m2'));
  });

  test('a metric without dwelling types has no dwelling type in its title', () => {
    assert.equal(
      selectionTitle({ metric: 'income_median', dwellingType: 'flat2', year: 2024 }),
      'Mediaanitulot, 2024',
    );
  });
});

describe('details value', () => {
  test('an area with a value shows it with its unit', () => {
    assert.deepEqual(valueRow(DEFAULT, 'EUR/m2', 2140, 0), [
      'Neliöhinta, kerrostalokaksiot, 2025',
      formatValue(2140, 'EUR/m2'),
    ]);
  });

  test('an area without a value says there is no data', () => {
    assert.equal(valueRow(DEFAULT, 'EUR/m2', null, 3)[1], 'Ei tietoa');
    assert.equal(valueRow(DEFAULT, 'EUR/m2', undefined, undefined)[1], 'Ei tietoa');
  });

  test('a suppressed value is not published', () => {
    assert.equal(valueRow(DEFAULT, 'EUR/m2', null, 2)[1], 'Ei julkaistu');
  });
});

describe('derived metrics', () => {
  test('Derived metric is labelled: the source line says it is calculated', () => {
    const selection: Selection = { metric: 'population_change', dwellingType: 'flat2', year: 2024 };
    const model = legendModel(selection, '%', '12ey', classify([1, 2], [0, 0]), true);
    assert.equal(model.title, 'Asukasmäärän muutos, 2024');
    assert.equal(
      model.source,
      'Laskettu Tilastokeskuksen tiedoista, taulukko 12ey, 2024, CC BY 4.0',
    );
    assert.match(model.classes[0]?.label ?? '', / %$/);
  });

  test('Selecting price change: the title keeps the dwelling type', () => {
    assert.equal(
      selectionTitle({ metric: 'price_change', dwellingType: 'flat2', year: 2025 }),
      'Neliöhinnan muutos, kerrostalokaksiot, 2025',
    );
  });
});
