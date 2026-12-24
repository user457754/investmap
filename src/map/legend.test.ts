import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PALETTES, classify, classifyChange, classifyZones } from '../core/classify.ts';
import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import { MAP_METRICS, useMetrics } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { formatNumber, formatPeriod, formatValue } from './format.ts';
import { legendModel, selectionTitle, valueRows } from './legend.ts';
import { fiKunta } from '../i18n/fi-kunta.ts';
import { addMessages } from '../i18n/index.ts';

// The Kunta level's code adds its texts when it loads.
addMessages(fiKunta);

const DEFAULT: Selection = { metric: 'price_m2', dwellingType: 'flat2', period: '2025' };

describe('legend', () => {
  test('Crime rate legend: per 1 000 residents, noting where crimes are counted', (t) => {
    useMetrics(KUNTA_METRICS);
    t.after(() => useMetrics(MAP_METRICS));
    const selection: Selection = { metric: 'crime_rate', dwellingType: 'all', period: '2025' };
    const values = [42.9, 98.5, 133.3, 61, 70, 55];
    const model = legendModel(
      selection,
      'per_1000',
      '13ex',
      classify(
        values,
        values.map(() => 0),
      ),
      {
        derived: true,
        note: 'Rikokset tekokunnan mukaan',
      },
    );
    assert.equal(model.title, 'Tietoon tulleet rikokset / 1\u00a0000 asukasta, 2025');
    assert.equal(model.note, 'Rikokset tekokunnan mukaan');
  });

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
    // Rounded, touching boundaries with open ends.
    assert.deepEqual(
      model.classes.map((c) => c.label),
      [
        `alle ${formatValue(1900, 'EUR/m2')}`,
        `${formatNumber(1900)}–${formatValue(2800, 'EUR/m2')}`,
        `${formatNumber(2800)}–${formatValue(3700, 'EUR/m2')}`,
        `${formatNumber(3700)}–${formatValue(4600, 'EUR/m2')}`,
        `vähintään ${formatValue(4600, 'EUR/m2')}`,
      ],
    );
    assert.equal(model.noData, `Ei tietoa (${formatNumber(2563)} aluetta)`);
    assert.equal(model.source, 'Lähde: Tilastokeskus, taulukko 13mu, 2025, CC BY 4.0');
  });

  test('Median building year: classes read as years, without a separator or unit', () => {
    const selection: Selection = {
      metric: 'building_year_median',
      dwellingType: 'flat2',
      period: '2026',
    };
    const legendOf = (values: number[]) =>
      legendModel(
        selection,
        'year',
        'ryhti',
        classify(
          values,
          values.map(() => 0),
        ),
      );
    // The boundaries need all four figures to stay apart.
    const close = legendOf([1970, 1975, 1989, 1991, 1994]);
    assert.deepEqual(
      close.classes.map((c) => c.label),
      ['alle 1975', '1975–1989', '1989–1991', '1991–1994', 'vähintään 1994'],
    );
    assert.equal(close.range, '1970–1994');
    assert.equal(
      close.source,
      'Laskettu rakennustiedoista: Ryhti, Suomen ympäristökeskus, 2026, CC BY 4.0',
    );
    // Further apart, they are rounded like every other statistic: to decades.
    const wide = legendOf(Array.from({ length: 100 }, (_, i) => 1921 + i));
    assert.deepEqual(
      wide.classes.map((c) => c.label),
      ['alle 1940', '1940–1960', '1960–1980', '1980–2000', 'vähintään 2000'],
    );
    assert.deepEqual(valueRows(selection, 'year', 1975, 0), [
      ['Asuntojen mediaanirakennusvuosi, 2026', '1975'],
    ]);
  });

  test('Touching ranges: alle, the ranges between and vähintään', () => {
    const values = [
      ...Array.from({ length: 10 }, (_, i) => 1000 + i * 10),
      ...Array.from({ length: 10 }, (_, i) => 1300 + i * 50),
      ...Array.from({ length: 10 }, (_, i) => 1800 + i * 50),
      ...Array.from({ length: 10 }, (_, i) => 2300 + i * 90),
      ...Array.from({ length: 10 }, (_, i) => 3200 + i * 500),
    ];
    const model = legendModel(
      DEFAULT,
      'EUR/m2',
      '13mu',
      classify(
        values,
        values.map(() => 0),
      ),
    );
    assert.deepEqual(
      model.classes.map((c) => c.label),
      [
        `alle ${formatValue(1300, 'EUR/m2')}`,
        `${formatNumber(1300)}–${formatValue(1800, 'EUR/m2')}`,
        `${formatNumber(1800)}–${formatValue(2300, 'EUR/m2')}`,
        `${formatNumber(2300)}–${formatValue(3200, 'EUR/m2')}`,
        `vähintään ${formatValue(3200, 'EUR/m2')}`,
      ],
    );
    // The folded strip keeps the exact lowest and highest values.
    assert.equal(model.range, `${formatNumber(1000)}–${formatValue(7700, 'EUR/m2')}`);
  });

  test('Negative bound: a change range with a negative bound uses a spaced dash', () => {
    const selection: Selection = { metric: 'price_m2', dwellingType: 'flat2', period: '2025' };
    const small = [-1.47, -1.2, -0.8, -0.3, 0, 0.2, 0.6, 1.1, 1.3, 1.47];
    const values = [
      ...Array.from({ length: 20 }, (_, i) => -i - 3),
      ...small,
      ...Array.from({ length: 20 }, (_, i) => i + 3),
    ];
    const model = legendModel(
      selection,
      '%',
      '13mu',
      classifyChange(
        values,
        values.map(() => 0),
      ),
    );
    const labels = model.classes.map((c) => c.label);
    assert.equal(labels[2], `${formatNumber(-1.5)} – ${formatValue(1.5, '%')}`);
    assert.equal(labels[1], `${formatNumber(-12)} – ${formatValue(-1.5, '%')}`);
    assert.equal(labels[3], `${formatNumber(1.5)}–${formatValue(13, '%')}`);
    assert.match(labels[0] ?? '', /^alle /);
    assert.match(labels[4] ?? '', /^vähintään /);
    assert.equal(formatNumber(-1.5), '\u22121,5');
  });

  test('a boundary below 1 is shown with every figure it has', () => {
    const small = [-0.47, -0.3, -0.1, 0, 0.1, 0.2, 0.3, 0.4, 0.45, 0.47];
    const values = [
      ...Array.from({ length: 20 }, (_, i) => -i - 3),
      ...small,
      ...Array.from({ length: 20 }, (_, i) => i + 3),
    ];
    const model = legendModel(
      DEFAULT,
      '%',
      '13mu',
      classifyChange(
        values,
        values.map(() => 0),
      ),
    );
    assert.equal(model.classes[2]?.label.replace(/\s/g, ' '), '\u22120,47 – 0,47 %');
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
