import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PALETTES, classify, classifyZones } from '../core/classify.ts';
import type { Selection } from '../core/selection.ts';
import { formatNumber, formatPeriod, formatValue } from './format.ts';
import { legendModel, selectionTitle, valueRows } from './legend.ts';

const DEFAULT: Selection = { metric: 'price_m2', dwellingType: 'flat2', period: '2025' };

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

  test('Folded phone legend: the summary names the selection and one line gives the range', () => {
    const values = [1000, 1500, 2000, 4000, 7041, null];
    const model = legendModel(DEFAULT, 'EUR/m2', '13mu', classify(values, [0, 0, 0, 0, 0, 3]));
    assert.equal(model.title, 'Neliöhinta, kerrostalokaksiot, 2025');
    assert.equal(model.range, `${formatNumber(1000)}–${formatValue(7041, 'EUR/m2')}`);
  });

  test('without values the folded legend has no range', () => {
    assert.equal(legendModel(DEFAULT, 'EUR/m2', '13mu', classify([null], [3])).range, '');
  });

  test('a metric without dwelling types has no dwelling type in its title', () => {
    assert.equal(
      selectionTitle({ metric: 'income_median', dwellingType: 'flat2', period: '2024' }),
      'Mediaanitulot, 2024',
    );
  });
});

describe('details value', () => {
  test('an area with a value shows it with its unit', () => {
    assert.deepEqual(valueRows(DEFAULT, 'EUR/m2', 2140, 0), [
      ['Neliöhinta, kerrostalokaksiot, 2025', formatValue(2140, 'EUR/m2')],
    ]);
  });

  test('an area without a value says there is no data', () => {
    assert.equal(valueRows(DEFAULT, 'EUR/m2', null, 3)[0]?.[1], 'Ei tietoa');
    assert.equal(valueRows(DEFAULT, 'EUR/m2', undefined, undefined)[0]?.[1], 'Ei tietoa');
  });

  test('a suppressed value is not published', () => {
    assert.equal(valueRows(DEFAULT, 'EUR/m2', null, 2)[0]?.[1], 'Ei julkaistu');
  });
});

describe('derived metrics', () => {
  test('Derived metric is labelled: the source line says it is calculated', () => {
    const selection: Selection = {
      metric: 'population_change',
      dwellingType: 'flat2',
      period: '2024',
    };
    const model = legendModel(selection, '%', '12ey', classify([1, 2], [0, 0]), {
      derived: true,
    });
    assert.equal(model.title, 'Asukasmäärän muutos, 2024');
    assert.equal(
      model.source,
      'Laskettu Tilastokeskuksen tiedoista, taulukko 12ey, 2024, CC BY 4.0',
    );
    assert.match(model.classes[0]?.label ?? '', / %$/);
  });

  test('Selecting price change: the title keeps the dwelling type', () => {
    assert.equal(
      selectionTitle({ metric: 'price_change', dwellingType: 'flat2', period: '2025' }),
      'Neliöhinnan muutos, kerrostalokaksiot, 2025',
    );
  });
});

describe('quarterly data', () => {
  const Q3: Selection = { metric: 'price_m2', dwellingType: 'flat2', period: '2026Q3' };
  const helsinki = { kind: 'price' as const, name: 'Helsinki 1' };

  test('periods: a year as is, a quarter as 2026 Q3, preliminary marked', () => {
    assert.equal(formatPeriod('2025'), '2025');
    assert.equal(formatPeriod('2026Q3'), '2026 Q3');
    assert.equal(formatPeriod('2026Q3', true), '2026 Q3 (ennakko)');
  });

  test('Quarterly legend: classes, no data, outside, the area-level note, preliminary, 15is', () => {
    // Two price areas with values, one suppressed, and two postal code areas outside them all.
    const c = classifyZones(
      'level',
      [5000, 5000, 3000, null, null, null],
      [1, 1, 1, 2, 3, 3],
      [0, 0, 1, 2, -1, -1],
    );
    const model = legendModel(Q3, 'EUR/m2', '15is', c, { preliminary: true });
    assert.equal(model.title, 'Neliöhinta, kerrostalokaksiot, 2026 Q3 (ennakko)');
    assert.equal(model.range, `${formatNumber(3000)}–${formatValue(5000, 'EUR/m2')}`);
    assert.equal(model.classes.length, 2);
    assert.equal(model.noData, 'Ei tietoa (1 aluetta)');
    assert.equal(model.outside, 'Ei neljännesvuositietoa tällä aluetasolla (2 aluetta)');
    assert.equal(
      model.note,
      'Neljännesvuositiedot ovat hinta- tai vuokra-alueiden ja kaupunkien arvoja, eivät postinumeroalueiden.',
    );
    assert.equal(model.source, 'Lähde: Tilastokeskus, taulukko 15is, 2026 Q3, CC BY 4.0');
  });

  test('Final quarter: no preliminary label', () => {
    const c = classifyZones('level', [5000], [1], [0]);
    const model = legendModel({ ...Q3, period: '2025Q4' }, 'EUR/m2', '15is', c);
    assert.equal(model.title, 'Neliöhinta, kerrostalokaksiot, 2025 Q4');
  });

  test('a yearly legend has no outside entry and no note', () => {
    const model = legendModel(DEFAULT, 'EUR/m2', '13mu', classify([1], [0]));
    assert.equal(model.outside, undefined);
    assert.equal(model.note, undefined);
  });

  test('Quarterly value of a price area: the value is the area value, with the area name', () => {
    assert.deepEqual(valueRows(Q3, 'EUR/m2', 5230, 1, { area: helsinki, preliminary: true }), [
      [
        'Neliöhinta, kerrostalokaksiot, 2026 Q3',
        `${formatValue(5230, 'EUR/m2')} (alueen arvo, ennakkotieto)`,
      ],
      ['Hinta-alue', 'Helsinki 1'],
    ]);
    const final = valueRows({ ...Q3, period: '2025Q4' }, 'EUR/m2', 5230, 1, {
      area: helsinki,
      preliminary: false,
    });
    assert.equal(final[0]?.[1], `${formatValue(5230, 'EUR/m2')} (alueen arvo)`);
  });

  test('a rent area is named as one', () => {
    const rent: Selection = { metric: 'rent_m2', dwellingType: 'all', period: '2026Q3' };
    const rows = valueRows(rent, 'EUR/m2', 24.5, 1, {
      area: { kind: 'rent', name: 'Helsinki 1' },
      preliminary: false,
    });
    assert.deepEqual(rows[1], ['Vuokra-alue', 'Helsinki 1']);
    assert.equal(rows[0]?.[0], 'Vuokra €/m² (vapaarahoitteinen), kaikki, 2026 Q3');
  });

  test('Outside every price area: no quarterly data at this area level', () => {
    assert.deepEqual(
      valueRows(Q3, 'EUR/m2', null, 3, {
        area: { kind: 'price', name: null },
        preliminary: true,
      }),
      [['Neliöhinta, kerrostalokaksiot, 2026 Q3', 'Ei neljännesvuositietoa tällä aluetasolla']],
    );
  });

  test('Suppressed value inside a price area: not published, with the area name', () => {
    assert.deepEqual(valueRows(Q3, 'EUR/m2', null, 2, { area: helsinki, preliminary: true }), [
      ['Neliöhinta, kerrostalokaksiot, 2026 Q3', 'Ei julkaistu'],
      ['Hinta-alue', 'Helsinki 1'],
    ]);
  });
});
