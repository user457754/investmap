import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import type { DataManifest, SeriesFiles } from './data-manifest.ts';
import {
  hasLinkState,
  parseLink,
  resolveLink,
  resolveView,
  serialiseLink,
  type LinkState,
} from './link-state.ts';
import type { StatChoice } from './filters.ts';
import type { KuntaManifest } from './kunta-manifest.ts';
import { KUNTA_METRICS } from './kunta-metrics.ts';
import { MAP_METRICS, useMetrics } from './map-metrics.ts';
import { kuntaView } from '../kunta/switch.ts';

function files(id: string, periods: (number | string)[]): SeriesFiles {
  const list = periods.map(String);
  return {
    periods: list,
    files: Object.fromEntries(list.map((p) => [p, `data/m/${id}-${p}.00000000.json`])),
  };
}

const QUARTERS = ['2025Q3', '2025Q4', '2026Q1', '2026Q2', '2026Q3'];
const PRICE_YEARS = [2009, 2019, 2020, 2024, 2025];
const MANIFEST: DataManifest = {
  version: 3,
  generated: '2026-12-16',
  areaVintage: 2026,
  areas: 'data/areas.00000000.json',
  tiles: 't/00000000/{z}/{x}/{y}.pbf',
  metrics: {
    price_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      sources: { year: '13mu', quarter: '15is' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_m2-flat2': files('price_m2-flat2', PRICE_YEARS),
        'price_m2-row': files('price_m2-row', PRICE_YEARS),
        'price_m2_q-flat2': files('price_m2_q-flat2', QUARTERS),
      },
    },
    transactions: {
      unit: 'count',
      kind: 'level',
      sources: { year: '13mu' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: { 'transactions-flat2': files('transactions-flat2', PRICE_YEARS) },
    },
    rent_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      sources: { quarter: '15fa' },
      dwellingTypes: ['all', 'studio', 'flat2', 'flat3'],
      series: {
        'rent_m2-all': files('rent_m2-all', QUARTERS),
        'rent_m2-flat2': files('rent_m2-flat2', QUARTERS),
      },
    },
    income_median: {
      unit: 'EUR/year',
      kind: 'level',
      sources: { year: '12f1' },
      series: { income_median: files('income_median', [2023, 2024]) },
    },
    income_mean: {
      unit: 'EUR/year',
      kind: 'level',
      sources: { year: '12f1' },
      series: { income_mean: files('income_mean', [2023, 2024]) },
    },
    population: {
      unit: 'persons',
      kind: 'level',
      sources: { year: '12ey' },
      series: { population: files('population', [2010, 2020, 2024]) },
    },
  },
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};

const AREAS = new Set(['00100', '40100', '40320', '40520']);
const exists = (code: string) => AREAS.has(code);
const resolve = (hash: string) => resolveLink(parseLink(hash), MANIFEST, exists);
const PRICE: StatChoice = {
  selection: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};
const POPULATION: StatChoice = {
  selection: { metric: 'population', dwellingType: 'flat2', period: '2024' },
};
const DEFAULT_STATE: LinkState = { choices: [PRICE], code: null, view: null };
const selectionOf = (hash: string) => resolve(hash).choices[0]?.selection;

describe('link state', () => {
  describe('format', () => {
    test('the default view is written with version, statistic and view', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, view: { zoom: 4.3, lat: 64.8, lon: 25.5 } }),
        'v=2&s=price_m2.flat2&map=4.3/64.8000/25.5000',
      );
    });

    test('a metric without dwelling types has no dwelling type', () => {
      assert.equal(serialiseLink({ ...DEFAULT_STATE, choices: [POPULATION] }), 'v=2&s=population');
    });

    test('two conditions: quarterly data, ranges with an open end', () => {
      const choices: StatChoice[] = [
        {
          selection: { metric: 'price_m2', dwellingType: 'flat2', period: '2026Q3' },
          max: 2500,
        },
        {
          selection: { metric: 'income_median', dwellingType: 'flat2', period: '2024' },
          min: 26606,
        },
      ];
      const hash = serialiseLink({ ...DEFAULT_STATE, choices });
      assert.equal(hash, 'v=2&s=price_m2.flat2.q:-2500,income_median:26606-');
      assert.deepEqual(resolve(`#${hash}`).choices, choices);
    });

    test('negative and decimal ranges read back', () => {
      const choices: StatChoice[] = [{ ...POPULATION, min: -2.5, max: 10.25 }];
      const hash = serialiseLink({ ...DEFAULT_STATE, choices });
      assert.equal(hash, 'v=2&s=population:-2.5-10.25');
      assert.deepEqual(resolve(`#${hash}`).choices, choices);
    });

    test('nothing ticked writes no s, and reads back as nothing ticked', () => {
      const state: LinkState = { ...DEFAULT_STATE, choices: [] };
      assert.equal(serialiseLink(state), 'v=2');
      assert.deepEqual(resolve('#v=2&map=5/62.0000/25.0000').choices, []);
    });

    test('a selected area is written as pno, and the view is rounded', () => {
      const hash = serialiseLink({
        choices: [{ selection: { metric: 'price_m2', dwellingType: 'row', period: '2025' } }],
        code: '40100',
        view: { zoom: 11.004, lat: 62.24196, lon: 25.74704 },
      });
      assert.equal(hash, 'v=2&s=price_m2.row&pno=40100&map=11/62.2420/25.7470');
    });

    test('a written link reads back to the same state', () => {
      const state: LinkState = {
        choices: [{ selection: { metric: 'rent_m2', dwellingType: 'flat2', period: '2026Q3' } }],
        code: '00100',
        view: { zoom: 9.5, lat: 60.1699, lon: 24.9384 },
      };
      assert.equal(serialiseLink(state), 'v=2&s=rent_m2.flat2.q&pno=00100&map=9.5/60.1699/24.9384');
      assert.deepEqual(resolve(`#${serialiseLink(state)}`), state);
    });

    test('a comparison and unknown keys are ignored', () => {
      assert.deepEqual(resolve('#v=2&s=price_m2.flat2&cmp=40520,40320&foo=1'), DEFAULT_STATE);
      assert.equal(hasLinkState(parseLink('#cmp=40520,40320')), false);
      assert.equal(hasLinkState(parseLink('')), false);
      assert.equal(hasLinkState(parseLink('#s=population')), true);
      assert.equal(hasLinkState(parseLink('#y=2024')), true);
    });
  });

  describe('table view', () => {
    test('an open table is written as view=table after pno and before map', () => {
      const hash = serialiseLink({
        ...DEFAULT_STATE,
        code: '40100',
        table: true,
        view: { zoom: 11, lat: 62.242, lon: 25.747 },
      });
      assert.equal(hash, 'v=2&s=price_m2.flat2&pno=40100&view=table&map=11/62.2420/25.7470');
    });

    test('a link with view=table reads back to the same state', () => {
      const state: LinkState = { ...DEFAULT_STATE, choices: [POPULATION], table: true };
      assert.deepEqual(resolve(`#${serialiseLink(state)}`), state);
      assert.equal(hasLinkState(parseLink('#view=table')), true);
    });

    test('any other view value is ignored', () => {
      for (const value of ['chart', 'TABLE', 'table ', '']) {
        assert.equal(parseLink(`#s=population&view=${value}`).table, undefined, value);
        assert.equal(resolve(`#v=2&s=population&view=${value}`).table, undefined, value);
      }
    });
  });

  describe('distance layers', () => {
    test('the overlay is written as shops=<km> after pno and view, and before map', () => {
      const hash = serialiseLink({
        ...DEFAULT_STATE,
        code: '40100',
        table: true,
        layers: { shops: 10 },
        view: { zoom: 11, lat: 62.242, lon: 25.747 },
      });
      assert.equal(
        hash,
        'v=2&s=price_m2.flat2&pno=40100&view=table&shops=10&map=11/62.2420/25.7470',
      );
    });

    test('a link with shops reads back to the same state', () => {
      for (const km of [0.5, 1, 5, 20]) {
        const state: LinkState = { ...DEFAULT_STATE, layers: { shops: km } };
        assert.deepEqual(resolve(`#${serialiseLink(state)}`), state, String(km));
      }
      assert.equal(hasLinkState(parseLink('#shops=5')), true);
    });

    test('half a kilometre is written as shops=0.5', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, layers: { shops: 0.5 } }),
        'v=2&s=price_m2.flat2&shops=0.5',
      );
    });

    test('shops=0.5 opens at 1 km when the data has no 500 m band', () => {
      const tiles = 'k/0123abcd/{z}/{x}/{y}.pbf';
      const older = { ...MANIFEST, shops: { tiles, minKm: 1 } };
      const newer = { ...MANIFEST, shops: { tiles, minKm: 0.5 } };
      assert.deepEqual(resolveLink(parseLink('#v=2&shops=0.5'), older, exists).layers, {
        shops: 1,
      });
      assert.deepEqual(resolveLink(parseLink('#v=2&shops=7'), older, exists).layers, { shops: 7 });
      assert.deepEqual(resolveLink(parseLink('#v=2&shops=0.5'), newer, exists).layers, {
        shops: 0.5,
      });
    });

    test('a version 1 link with shops keeps working', () => {
      const state = resolve('#v=1&m=price_m2&dt=flat2&y=2025&shops=10');
      assert.deepEqual(state, { ...DEFAULT_STATE, layers: { shops: 10 } });
      assert.equal(serialiseLink(state), 'v=2&s=price_m2.flat2&shops=10');
    });

    test('a distance other than 0.5 or a whole 1-20 is ignored and the rest of the link applies', () => {
      for (const value of ['25', '1.5', '0', 'abc', '5.5', '-3', '05x', '', '100', '.5', '0.50']) {
        const state = resolve(`#v=2&s=price_m2.row&shops=${value}`);
        assert.equal(state.layers, undefined, value);
        assert.equal(serialiseLink(state), 'v=2&s=price_m2.row', value);
      }
    });

    test('Shops and schools in the link: every layer has its key, in the order of the switches', () => {
      const view = { zoom: 11, lat: 62.242, lon: 25.747 };
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, layers: { school: 3, shops: 5 }, view }),
        'v=2&s=price_m2.flat2&shops=5&school=3&map=11/62.2420/25.7470',
      );
      const all = { daycare: 0.5, upper: 10, school: 3, shops: 5 };
      const hash = serialiseLink({ ...DEFAULT_STATE, code: '40100', layers: all, view });
      assert.equal(
        hash,
        'v=2&s=price_m2.flat2&pno=40100&shops=5&school=3&upper=10&daycare=0.5&map=11/62.2420/25.7470',
      );
      assert.deepEqual(resolve(`#${hash}`), { ...DEFAULT_STATE, code: '40100', layers: all, view });
    });

    test('Invalid value: a bad school or daycare distance is dropped and the other layers stay', () => {
      for (const id of ['school', 'upper', 'daycare']) {
        for (const value of ['0', '21', '1.5', 'abc', '', '-3']) {
          const state = resolve(`#v=2&s=price_m2.flat2&shops=5&${id}=${value}`);
          assert.deepEqual(state.layers, { shops: 5 }, `${id}=${value}`);
          assert.equal(serialiseLink(state), 'v=2&s=price_m2.flat2&shops=5', `${id}=${value}`);
        }
        assert.equal(hasLinkState(parseLink(`#${id}=5`)), true);
      }
    });

    test('Public transport: the keys come after the daycares in order, and a bad value is dropped', () => {
      const view = { zoom: 11, lat: 62.242, lon: 25.747 };
      const layers = { bus: 0.25, tram: 0.5, metro: 1, rail: 5, daycare: 3 };
      const hash = serialiseLink({ ...DEFAULT_STATE, layers, view });
      assert.equal(
        hash,
        'v=2&s=price_m2.flat2&daycare=3&rail=5&metro=1&tram=0.5&bus=0.25&map=11/62.2420/25.7470',
      );
      assert.deepEqual(resolve(`#${hash}`), { ...DEFAULT_STATE, layers, view });
      for (const id of ['rail', 'metro', 'tram', 'bus']) {
        for (const value of ['0', '21', '30', '1.5', '0.250', '.25', 'abc', '']) {
          const state = resolve(`#v=2&s=price_m2.flat2&shops=5&${id}=${value}`);
          assert.equal(serialiseLink(state), 'v=2&s=price_m2.flat2&shops=5', `${id}=${value}`);
        }
        assert.equal(hasLinkState(parseLink(`#${id}=5`)), true);
      }
      // Only the public transport layers have 250 m.
      assert.equal(resolve('#v=2&shops=0.25').layers, undefined);
    });

    test('Old link with a longer distance: 6 to 20 km of public transport opens at 5 km', () => {
      for (const id of ['rail', 'metro', 'tram', 'bus']) {
        for (const value of ['6', '10', '20']) {
          assert.deepEqual(resolve(`#v=2&${id}=${value}`).layers, { [id]: 5 }, `${id}=${value}`);
        }
      }
      assert.deepEqual(resolve('#v=2&shops=10&tram=1').layers, { shops: 10, tram: 1 });
    });

    test('bus=0.25 opens at 500 m when the data has no 250 m band', () => {
      const tiles = 'k/0123abcd/{z}/{x}/{y}.pbf';
      const opened = (minKm: number) =>
        resolveLink(parseLink('#v=2&bus=0.25'), { ...MANIFEST, bus: { tiles, minKm } }, exists)
          .layers;
      assert.deepEqual([opened(0.5), opened(0.25)], [{ bus: 0.5 }, { bus: 0.25 }]);
    });

    test('a layer that is off writes no key, and an unknown layer is not written', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, layers: { schools: 3 } }),
        'v=2&s=price_m2.flat2',
      );
    });
  });

  describe('restoring', () => {
    test('a shared link restores the statistic, area and view, in the latest period', () => {
      assert.deepEqual(resolve('#v=2&s=price_m2.row&pno=40100&map=11/62.2420/25.7470'), {
        choices: [{ selection: { metric: 'price_m2', dwellingType: 'row', period: '2025' } }],
        code: '40100',
        view: { zoom: 11, lat: 62.242, lon: 25.747 },
      });
    });

    test('.q gives the latest quarter', () => {
      assert.deepEqual(selectionOf('#v=2&s=price_m2.flat2.q'), {
        metric: 'price_m2',
        dwellingType: 'flat2',
        period: '2026Q3',
      });
    });

    test('statistics are put in group order', () => {
      const choices = resolve('#v=2&s=population,income_median,price_m2.flat2').choices;
      assert.deepEqual(
        choices.map((c) => c.selection.metric),
        ['price_m2', 'population', 'income_median'],
      );
    });
  });

  describe('invalid values', () => {
    test('an unknown metric is left out, the rest is kept', () => {
      const state = resolve('#v=2&s=rent_yield,income_median&pno=40100');
      assert.deepEqual(
        state.choices.map((c) => c.selection.metric),
        ['income_median'],
      );
      assert.equal(state.code, '40100');
      assert.equal(serialiseLink(state), 'v=2&s=income_median&pno=40100');
    });

    test('a second metric of the same group is left out', () => {
      assert.deepEqual(
        resolve('#v=2&s=income_median,income_mean').choices.map((c) => c.selection.metric),
        ['income_median'],
      );
    });

    test('no valid statistic gives the default one', () => {
      assert.deepEqual(resolve('#v=2&s=rent_yield').choices, [PRICE]);
      assert.deepEqual(resolve('#v=2&s=,,').choices, [PRICE]);
    });

    test('a malformed range means no range', () => {
      for (const range of ['abc', '3000-2000', '1-2-3', '', '--']) {
        assert.deepEqual(resolve(`#v=2&s=price_m2.flat2:${range}`).choices, [PRICE], range);
      }
    });

    test('a dwelling type not offered becomes the default; .q without quarters is ignored', () => {
      assert.equal(selectionOf('#v=2&s=price_m2.studio')?.dwellingType, 'flat2');
      assert.equal(selectionOf('#v=2&s=price_m2.castle')?.dwellingType, 'flat2');
      assert.equal(selectionOf('#v=2&s=rent_m2.row')?.dwellingType, 'all');
      assert.equal(selectionOf('#v=2&s=population.q')?.period, '2024');
      assert.equal(selectionOf('#v=2&s=rent_m2.flat2')?.period, '2026Q3');
    });

    test('a postal code that no longer exists selects no area', () => {
      assert.equal(resolve('#pno=42720').code, null);
      assert.equal(resolve('#pno=abc').code, null);
      assert.equal(resolve('#pno=401000').code, null);
    });

    test('a bad map view gives the default view', () => {
      for (const view of ['abc', '11/62.2', '11/x/25', '2/62.24/25.74', '15/62.24/25.74']) {
        assert.equal(resolve(`#map=${view}`).view, null, view);
      }
      assert.equal(resolve('#map=8/40.4168/-3.7038').view, null);
      assert.equal(resolveView({ zoom: 14, lat: 70.5, lon: 19 })?.zoom, 14);
    });

    test('nothing at all gives the default view', () => {
      assert.deepEqual(resolve(''), DEFAULT_STATE);
      assert.deepEqual(resolve('#'), DEFAULT_STATE);
    });
  });

  describe('version 1 links', () => {
    test('a link without a version opens its metric in the latest period', () => {
      assert.deepEqual(resolve('#m=population&y=2024').choices, [POPULATION]);
      assert.deepEqual(resolve('#m=population&y=2010').choices, [POPULATION]);
      assert.equal(serialiseLink(resolve('#m=population&y=2024')), 'v=2&s=population');
    });

    test('a version 1 link keeps metric and dwelling type and ignores the year', () => {
      assert.deepEqual(selectionOf('#v=1&m=price_m2&dt=row&y=2019'), {
        metric: 'price_m2',
        dwellingType: 'row',
        period: '2025',
      });
      assert.deepEqual(resolve('#v=1&m=rent_yield&pno=40100').choices, [PRICE]);
      assert.equal(selectionOf('#m=population&y=2030')?.period, '2024');
    });

    test('a version 1 quarterly link opens the latest quarter', () => {
      assert.equal(selectionOf('#v=1&m=price_m2&dt=flat2&y=2025Q4')?.period, '2026Q3');
      assert.equal(selectionOf('#m=rent_m2&dt=flat2&y=2024')?.period, '2026Q3');
    });

    test('a link with a higher version is read with the version 2 rules', () => {
      assert.deepEqual(resolve('#v=7&s=transactions.flat2').choices, [
        { selection: { metric: 'transactions', dwellingType: 'flat2', period: '2025' } },
      ]);
      assert.deepEqual(resolve('#v=7&m=transactions').choices, []);
    });
  });

  describe('the area level', () => {
    const KUNTA: KuntaManifest = {
      areas: 'data/kunta.00000000.json',
      tiles: 'data/t-kunta-00000000/{z}/{x}/{y}.pbf',
      series: { '1': 'data/ks/1.00000000.json' },
      metrics: {
        pop_change: {
          unit: '%',
          kind: 'change',
          sources: { year: '142h' },
          series: { pop_change: files('pop_change', [2024, 2025]) },
        },
      },
    };
    const MUNICIPALITIES = new Set(['091', '179']);
    /** A link read at the Kunta level: its statistics and the municipality index. */
    const atKunta = (hash: string) => {
      useMetrics(KUNTA_METRICS);
      return resolveLink(parseLink(hash), kuntaView(MANIFEST, KUNTA), (c) => MUNICIPALITIES.has(c));
    };
    const JYVASKYLA = '#v=2&lvl=kunta&s=pop_change:0-&kunta=179&map=8/62.24/25.75';
    afterEach(() => useMetrics(MAP_METRICS));

    test('Link to Jyväskylä at the Kunta level: the level, population change from 0 % and 179', () => {
      assert.deepEqual(parseLink(JYVASKYLA), {
        version: 2,
        level: 'kunta',
        stats: 'pop_change:0-',
        kunta: '179',
        view: { zoom: 8, lat: 62.24, lon: 25.75 },
      });
      assert.deepEqual(atKunta(JYVASKYLA), {
        choices: [
          { selection: { metric: 'pop_change', dwellingType: 'flat2', period: '2025' }, min: 0 },
        ],
        code: '179',
        level: 'kunta',
        view: { zoom: 8, lat: 62.24, lon: 25.75 },
      });
    });

    test('written back: lvl after the version, and kunta instead of pno', () => {
      const state = atKunta(JYVASKYLA);
      assert.equal(
        serialiseLink(state),
        'v=2&lvl=kunta&s=pop_change:0-&kunta=179&map=8/62.2400/25.7500',
      );
      assert.equal(
        serialiseLink({ ...state, code: null }),
        'v=2&lvl=kunta&s=pop_change:0-&map=8/62.2400/25.7500',
      );
    });

    test('Link without a level: version 1 and 2 links open at the postal code level as before', () => {
      for (const hash of ['#v=2&s=price_m2.flat2&pno=40100', '#m=price_m2&dt=flat2&pno=40100']) {
        const state = resolve(hash);
        assert.equal(state.level, undefined);
        assert.equal(state.code, '40100');
        assert.equal(serialiseLink(state), 'v=2&s=price_m2.flat2&pno=40100');
      }
    });

    test('Unknown municipality: the Kunta level with no municipality selected', () => {
      const state = atKunta('#v=2&lvl=kunta&kunta=999');
      assert.equal(state.level, 'kunta');
      assert.equal(state.code, null);
      for (const bad of ['91', '0091', 'abc', '']) {
        assert.equal(atKunta(`#v=2&lvl=kunta&kunta=${bad}`).code, null);
      }
    });

    test('an unknown lvl is ignored on its own: the postal code level, the rest kept', () => {
      const state = resolve('#v=2&lvl=region&s=price_m2.flat2&pno=40100');
      assert.equal(state.level, undefined);
      assert.equal(state.code, '40100');
      assert.deepEqual(state.choices, [PRICE]);
      assert.equal(parseLink('#lvl=KUNTA').level, undefined);
    });

    test('both pno and kunta: the level decides which one is used', () => {
      const hash = '#v=2&lvl=kunta&kunta=179&pno=40100';
      assert.equal(atKunta(hash).code, '179');
      useMetrics(MAP_METRICS);
      assert.equal(resolve('#v=2&kunta=179&pno=40100').code, '40100');
      // kunta alone does nothing at the postal code level.
      assert.equal(resolve('#v=2&kunta=179').code, null);
    });

    test('lvl and kunta count as link values', () => {
      assert.equal(hasLinkState(parseLink('#lvl=kunta')), true);
      assert.equal(hasLinkState(parseLink('#kunta=179')), true);
    });
  });
});
