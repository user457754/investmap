import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { AreaSeriesFile } from '../core/area-series.ts';
import type { Selection } from '../core/selection.ts';
import {
  chartDwellingType,
  chartSeries,
  chartSummary,
  contextText,
  keyFigures,
  mapValueFlags,
  pointText,
  salesText,
  type FigureRow,
} from './figures.ts';

// Area 0 is like 40100: a price area, prices with many sales. Area 1 has sales without a price, a
// suppressed row house price, and lies in Pirkanmaa outside every price area. Area 2 is in Åland,
// outside every price area and region. Two municipalities; area 2's has no median.
const FILE: AreaSeriesFile = {
  areas: ['40100', '33960', '22100'],
  municipalities: ['179', '604'],
  m: [0, 1, 1],
  years: {
    'price_m2-flat2': {
      periods: ['2023', '2024', '2025'],
      v: [
        [2733, 2734, 2716],
        [null, null, null],
        [null, null, null],
      ],
      s: [
        [0, 0, 0],
        [3, 2, 3],
        [3, 3, 3],
      ],
    },
    'transactions-flat2': {
      periods: ['2023', '2024', '2025'],
      v: [
        [177, 159, 179],
        [3, 5, 4],
        [null, null, null],
      ],
      s: [
        [0, 0, 0],
        [0, 0, 0],
        [3, 3, 3],
      ],
    },
    'price_m2-studio': {
      periods: ['2024', '2025'],
      v: [
        [3000, 3101],
        [null, null],
        [null, null],
      ],
      s: [
        [0, 0],
        [3, 3],
        [3, 3],
      ],
    },
    'transactions-studio': {
      periods: ['2024', '2025'],
      v: [
        [8, 7],
        [null, null],
        [null, null],
      ],
      s: [
        [0, 0],
        [3, 3],
        [3, 3],
      ],
    },
    population: {
      periods: ['2023', '2024'],
      v: [
        [16900, 17067],
        [1200, 1210],
        [500, 505],
      ],
      s: [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
    },
  },
  latest: {
    'price_m2-studio': { period: '2025', v: [3101, null, null], s: [0, 3, 3], p: [69, null, null] },
    'price_m2-flat2': { period: '2025', v: [2716, null, null], s: [0, 3, 3], p: [74, null, null] },
    'price_m2-row': { period: '2025', v: [null, null, null], s: [3, 2, 3], p: [null, null, null] },
    'price_change-studio': {
      period: '2025',
      v: [3.4, null, null],
      s: [0, 3, 3],
      p: [60, null, null],
    },
    population: { period: '2024', v: [17067, 1210, 505], s: [0, 0, 0], p: [99, 40, 12] },
  },
  medians: {
    'price_m2-studio': [2398, null],
    'price_m2-flat2': [2140, null],
    'price_m2-row': [1911, null],
    'price_change-studio': [1.3, null],
    population: [3287, null],
  },
  quarterly: {
    'price_m2_q-flat2': {
      period: '2026Q3',
      preliminary: true,
      v: [2363, null, null],
      s: [1, 3, 3],
      zone: [0, -1, -1],
      zones: [{ id: 'jkl', name: 'Jyväskylä' }],
    },
    'transactions_q-flat2': {
      period: '2026Q3',
      preliminary: true,
      v: [7, null, null],
      s: [1, 3, 3],
      zone: [0, -1, -1],
      zones: [{ id: 'jkl', name: 'Jyväskylä' }],
    },
  },
  region: {
    'price_m2_q-flat2': {
      regions: [
        { id: 'MK13', name: 'Keski-Suomi' },
        { id: 'MK06', name: 'Pirkanmaa' },
      ],
      r: [0, 1, -1],
      v: [1450, 2150],
    },
  },
  breaks: { transactions: 2019 },
};

const SELECTION: Selection = { metric: 'price_m2', dwellingType: 'flat2', period: '2025' };

function row(area: number, label: string): FigureRow {
  const found = keyFigures(FILE, area)
    .flatMap((g) => g.rows)
    .find((r) => r.label === label);
  assert.ok(found, `no row ${label}`);
  return found;
}

describe('key figures', () => {
  test('groups follow the metric selector, the quarterly figures after the yearly ones', () => {
    assert.deepEqual(
      keyFigures(FILE, 0).map((g) => g.heading),
      ['Asuntokaupat', 'Asuntokaupat, neljännesvuosittain', 'Väestö'],
    );
  });

  test('Latest figures: the population with its unit, source table and year', () => {
    const r = row(0, 'Asukkaat');
    assert.equal(r.value, '17 067 hlö');
    assert.equal(r.source, 'taulukko 12ey, 2024');
  });

  test('Price per dwelling type: each price with its year and number of sales', () => {
    const r = row(0, 'Neliöhinta, kerrostalokaksiot');
    assert.equal(r.value, '2 716 €/m²');
    assert.equal(r.sales, '179 kauppaa');
    assert.equal(r.source, 'taulukko 13mu, 2025');
    assert.deepEqual(r.flags, []);
  });

  test('Count without a price: "hinta ei julkaistu" and the number of sales', () => {
    const r = row(1, 'Neliöhinta, kerrostalokaksiot');
    assert.equal(r.value, 'hinta ei julkaistu');
    assert.equal(r.sales, '4 kauppaa');
    assert.equal(r.context, undefined);
  });

  test('a missing value says "ei tietoa" and a suppressed one "ei julkaistu"', () => {
    assert.equal(row(0, 'Neliöhinta, rivitalot').value, 'ei tietoa');
    assert.equal(row(1, 'Neliöhinta, rivitalot').value, 'ei julkaistu');
  });

  test('a derived figure says it is calculated', () => {
    assert.equal(
      row(0, 'Neliöhinnan muutos, kerrostaloyksiöt').source,
      'laskettu, taulukko 13mu, 2025',
    );
  });

  test('sales texts', () => {
    assert.equal(salesText(1), '1 kauppa');
    assert.equal(salesText(1234), '1 234 kauppaa');
  });
});

describe('context', () => {
  test('Price context: the municipal median and the national percentile', () => {
    assert.equal(
      row(0, 'Neliöhinta, kerrostalokaksiot').context,
      'kunnan mediaani 2 140 €/m², 74. persentiili koko maassa',
    );
    assert.equal(
      contextText(2140, 75, 'EUR/m2'),
      'kunnan mediaani 2 140 €/m², 75. persentiili koko maassa',
    );
  });

  test('Municipality with too few areas: only the percentile', () => {
    assert.equal(row(1, 'Asukkaat').context, '40. persentiili koko maassa');
    assert.equal(contextText(null, 40, 'persons'), '40. persentiili koko maassa');
  });

  test('a figure without a value has no context', () => {
    assert.equal(row(0, 'Neliöhinta, rivitalot').context, undefined);
    assert.equal(contextText(2140, null, 'EUR/m2'), undefined);
  });

  test('Area-level and preliminary quarter: the row names the price area', () => {
    const r = row(0, 'Neliöhinta, kerrostalokaksiot');
    const q = keyFigures(FILE, 0)[1]?.rows[0];
    assert.equal(r.value, '2 716 €/m²');
    assert.equal(q?.value, '2 363 €/m²');
    assert.equal(q?.source, 'taulukko 15is, 2026 Q3');
    assert.deepEqual(q?.flags, ['aluetason arvo: Jyväskylä', 'ennakkotieto', 'vähän kauppoja (7)']);
  });

  test('Outside every price area: no quarterly data, the region value as context', () => {
    const q = keyFigures(FILE, 1).find((g) => g.heading.endsWith('neljännesvuosittain'))?.rows[0];
    assert.equal(q?.value, 'ei neljännesvuositietoa tällä aluetasolla');
    assert.equal(q?.context, 'maakunnan arvo: Pirkanmaa 2 150 €/m²');
    assert.deepEqual(q?.flags, []);
  });

  test('Åland: no quarterly data and no region value', () => {
    const q = keyFigures(FILE, 2).find((g) => g.heading.endsWith('neljännesvuosittain'))?.rows[0];
    assert.equal(q?.value, 'ei neljännesvuositietoa tällä aluetasolla');
    assert.equal(q?.context, undefined);
  });
});

describe('few sales', () => {
  test('Few sales: a price based on 7 sales is flagged with the count', () => {
    assert.deepEqual(row(0, 'Neliöhinta, kerrostaloyksiöt').flags, ['vähän kauppoja (7)']);
  });

  test('a price change is flagged when either year has few sales', () => {
    assert.deepEqual(row(0, 'Neliöhinnan muutos, kerrostaloyksiöt').flags, ['vähän kauppoja (7)']);
  });

  test('the value on the map is flagged for the selected period', () => {
    assert.deepEqual(mapValueFlags(FILE, 0, { ...SELECTION, dwellingType: 'studio' }), [
      'vähän kauppoja (7)',
    ]);
    assert.deepEqual(mapValueFlags(FILE, 0, SELECTION), []);
    assert.deepEqual(mapValueFlags(FILE, 0, { ...SELECTION, period: '2026Q3' }), [
      'vähän kauppoja (7)',
    ]);
    assert.deepEqual(mapValueFlags(FILE, 0, { ...SELECTION, metric: 'population' }), []);
  });
});

describe('charts', () => {
  test('the price chart follows the selected dwelling type, else two-room flats', () => {
    assert.equal(chartDwellingType({ ...SELECTION, dwellingType: 'studio' }), 'studio');
    assert.equal(
      chartDwellingType({ metric: 'rent_m2', dwellingType: 'studio', period: '2026Q3' }),
      'flat2',
    );
    assert.equal(
      chartDwellingType({ metric: 'population', dwellingType: 'row', period: '2024' }),
      'flat2',
    );
  });

  test('three charts: price, sales with the break year, and population', () => {
    const charts = chartSeries(FILE, 0, SELECTION);
    assert.deepEqual(
      charts.map((c) => [c.title, c.kind, c.breakYear]),
      [
        ['Neliöhinta, kerrostalokaksiot', 'line', undefined],
        ['Kauppojen määrä, kerrostalokaksiot', 'bars', 2019],
        ['Asukkaat', 'line', undefined],
      ],
    );
  });

  test('the summary names the years and the value range', () => {
    const [price] = chartSeries(FILE, 0, SELECTION);
    assert.ok(price);
    assert.equal(chartSummary(price), 'Neliöhinta, kerrostalokaksiot 2023–2025, 2 716–2 734 €/m²');
  });

  test('Area without any price: no summary, and the chart says "ei hintatietoja"', () => {
    const [price] = chartSeries(FILE, 1, SELECTION);
    assert.ok(price);
    assert.equal(chartSummary(price), null);
    assert.equal(price.empty, 'ei hintatietoja');
  });

  test('a suppressed year is listed as "ei julkaistu" in the chart table', () => {
    const [price] = chartSeries(FILE, 1, SELECTION);
    assert.equal(
      pointText(price?.points[1] ?? { year: 0, value: null, state: 3 }, 'EUR/m2'),
      'ei julkaistu',
    );
    assert.equal(
      pointText(price?.points[0] ?? { year: 0, value: null, state: 2 }, 'EUR/m2'),
      'ei tietoa',
    );
  });
});

test('the median building year reads as a year, in the figure and in its context', () => {
  const figure = (v: number) => ({ period: '2026', v: [v, null, null], s: [0, 3, 3] });
  const file: AreaSeriesFile = {
    ...FILE,
    latest: {
      ...FILE.latest,
      building_year_median: { ...figure(1975), p: [40, null, null] },
      dwellings_completed: { ...figure(1200), p: [90, null, null] },
    },
    medians: { ...FILE.medians, building_year_median: [1982, null], dwellings_completed: [3, 1] },
  };
  const rows = (heading: string) => keyFigures(file, 0).find((g) => g.heading === heading)?.rows;
  const [year] = rows('Rakennukset') ?? [];
  assert.equal(year?.value, '1975');
  assert.equal(year?.source, 'laskettu, Ryhti, Suomen ympäristökeskus, 2026');
  assert.match(year?.context ?? '', /\b1982\b/);
  assert.doesNotMatch(year?.context ?? '', /vuosi/);
  assert.match(rows('Uudistuotanto')?.[0]?.value ?? '', /^1\s200 asuntoa$/);
});
