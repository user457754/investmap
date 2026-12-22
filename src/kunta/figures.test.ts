import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import type { KuntaSeriesFile } from '../core/kunta-series.ts';
import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import { MAP_METRICS, useMetrics } from '../core/map-metrics.ts';
import type { Selection } from '../core/selection.ts';
import { fiKunta } from '../i18n/fi-kunta.ts';
import { addMessages } from '../i18n/index.ts';
import { kuntaCharts, kuntaFigures } from './figures.ts';

addMessages(fiKunta);
afterEach(() => useMetrics(MAP_METRICS));

const year = (periods: string[], v: (number | null)[][]) => ({
  periods,
  v,
  s: v.map((row) => row.map((x) => (x === null ? 3 : 0))),
});
const quarter = (v: (number | null)[]) => ({
  period: '2026Q3',
  preliminary: true,
  v,
  s: v.map((x) => (x === null ? 3 : 0)),
});

/** Espoo, Jyväskylä and Kauniainen. */
const FILE: KuntaSeriesFile = {
  areas: ['049', '179', '235'],
  years: {
    'price_m2-flats': year(
      ['2024', '2025'],
      [
        [4300, 4400],
        [2600, 2650],
        [null, 4100],
      ],
    ),
    'price_m2-all': year(['2025'], [[4000], [2400], [3900]]),
    income_median: year(['2025'], [[34000], [27000], [41000]]),
    pop_change: year(
      ['2024', '2025'],
      [
        [1.5, 1.2],
        [0.8, -0.3],
        [0.2, 0.4],
      ],
    ),
    pop_projection_change: year(['2040'], [[12.4], [9.9], [3.1]]),
    net_migration_rate: year(['2025'], [[4.1], [-1.2], [2.3]]),
    employment_rate: year(['2025'], [[74.1], [70.2], [76.5]]),
    crime_rate: year(
      ['2024', '2025'],
      [
        [55.1, 56.3],
        [61.2, 63.4],
        [20.1, 21.0],
      ],
    ),
  },
  quarterly: {
    'price_m2_q-flats': quarter([4450, 2700, 4450]),
    'rent_m2-all': quarter([18.9, 14.2, 18.9]),
  },
};
const SELECTION: Selection = { metric: 'crime_rate', dwellingType: 'all', period: '2025' };

describe('municipality panel', () => {
  test("Jyväskylä's figures: every Kunta statistic with its latest value, table and year", () => {
    useMetrics(KUNTA_METRICS);
    const groups = kuntaFigures(FILE, 1);
    assert.deepEqual(
      groups.map((g) => g.heading),
      [
        'Asuntokaupat',
        'Asuntokaupat, neljännesvuosittain',
        'Vuokrat',
        'Väestö',
        'Tulot',
        'Muuttoliike',
        'Työpaikat',
        'Turvallisuus',
      ],
    );
    const rows = groups.flatMap((g) => g.rows);
    const row = (label: string) => rows.find((r) => r.label === label);
    assert.deepEqual(row('Neliöhinta, kerrostalot'), {
      label: 'Neliöhinta, kerrostalot',
      value: '2\u00a0650 €/m²',
      source: 'taulukko 13mx, 2025',
      flags: [],
    });
    assert.equal(row('Väkiluvun muutos, %')?.value, '−0,3 %');
    assert.deepEqual(row('Ennustettu väestönmuutos, %'), {
      label: 'Ennustettu väestönmuutos, %',
      value: '9,9 %',
      source: 'taulukko 14wx, ennuste 2024–2040',
      flags: [],
    });
    const crime = row('Tietoon tulleet rikokset / 1\u00a0000 asukasta');
    assert.equal(crime?.source, 'laskettu, taulukko 13ex, 2025');
    assert.equal(crime?.context, 'Rikokset tekokunnan mukaan');
    // A series the file does not have is left out, as Rivitalot here.
    assert.equal(row('Neliöhinta, rivitalot'), undefined);
    assert.deepEqual(row('Vuokra €/m² (vapaarahoitteinen), kaikki')?.flags, ['ennakkotieto']);
  });

  test('Espoo and Kauniainen show the shared quarterly figure with its note', () => {
    useMetrics(KUNTA_METRICS);
    for (const i of [0, 2]) {
      const quarterly = kuntaFigures(FILE, i).find(
        (g) => g.heading === 'Asuntokaupat, neljännesvuosittain',
      );
      assert.equal(quarterly?.rows[0]?.value, '4\u00a0450 €/m²');
      assert.deepEqual(quarterly?.rows[0]?.flags, [
        'Espoon ja Kauniaisten yhteinen luku',
        'ennakkotieto',
      ]);
    }
    const jyvaskyla = kuntaFigures(FILE, 1).find(
      (g) => g.heading === 'Asuntokaupat, neljännesvuosittain',
    );
    assert.deepEqual(jyvaskyla?.rows[0]?.flags, ['ennakkotieto']);
  });

  test('a missing latest value says so; the yearly figures keep their year', () => {
    useMetrics(KUNTA_METRICS);
    const prices = kuntaFigures({ ...FILE, areas: ['049', '179', '235'] }, 2)[0];
    assert.equal(prices?.rows[0]?.value, '4\u00a0100 €/m²');
    const missing: KuntaSeriesFile = {
      ...FILE,
      years: { ...FILE.years, income_median: year(['2025'], [[null], [null], [null]]) },
    };
    const income = kuntaFigures(missing, 1).find((g) => g.heading === 'Tulot');
    assert.equal(income?.rows[0]?.value, 'ei tietoa');
  });

  test('six history charts: the price of Kerrostalot, then every other yearly statistic', () => {
    useMetrics(KUNTA_METRICS);
    const charts = kuntaCharts(FILE, 1, SELECTION);
    assert.deepEqual(
      charts.map((c) => [c.title, c.kind]),
      [
        ['Neliöhinta, kerrostalot', 'line'],
        ['Mediaanitulot', 'line'],
        ['Väkiluvun muutos, %', 'bars'],
        ['Kuntien välinen nettomuutto / 1\u00a0000 asukasta', 'bars'],
        ['Työllisyysaste', 'line'],
        ['Tietoon tulleet rikokset / 1\u00a0000 asukasta', 'line'],
      ],
    );
    assert.deepEqual(charts[2]?.points, [
      { year: 2024, value: 0.8, state: 0 },
      { year: 2025, value: -0.3, state: 0 },
    ]);
  });

  test('the price chart follows a selected Kunta dwelling type', () => {
    useMetrics(KUNTA_METRICS);
    const all = kuntaCharts(FILE, 1, { metric: 'price_m2', dwellingType: 'all', period: '2025' });
    assert.equal(all[0]?.title, 'Neliöhinta, kaikki');
    assert.deepEqual(all[0]?.points, [{ year: 2025, value: 2400, state: 0 }]);
  });
});
