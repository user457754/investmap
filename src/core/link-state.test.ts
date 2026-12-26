import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import type { DataManifest, SeriesFiles } from './data-manifest.ts';
import {
  hasLinkState,
  linkLevel,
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
const DEFAULT_STATE: LinkState = {
  level: 'pno',
  colour: PRICE.selection,
  conditions: [],
  code: null,
  view: null,
};
const START = 'v=3&lvl=pno&c=price_m2.flat2';
const selectionOf = (hash: string) => resolve(hash).colour;

describe('link state', () => {
  describe('format', () => {
    test('the default view is written with version, level, statistic and view', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, view: { zoom: 4.3, lat: 64.8, lon: 25.5 } }),
        `${START}&map=4.3/64.8000/25.5000`,
      );
    });

    test('a metric without dwelling types has no dwelling type', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, colour: POPULATION.selection }),
        'v=3&lvl=pno&c=population',
      );
    });

    test('conditions keep the order they were added in, also two of one group', () => {
      const conditions: StatChoice[] = [
        {
          selection: { metric: 'income_median', dwellingType: 'flat2', period: '2024' },
          min: 26606,
        },
        {
          selection: { metric: 'price_m2', dwellingType: 'flat2', period: '2026Q3' },
          max: 2500,
        },
        { selection: { metric: 'income_mean', dwellingType: 'flat2', period: '2024' } },
        { ...POPULATION, min: -2.5, max: 10.25 },
      ];
      const hash = serialiseLink({ ...DEFAULT_STATE, conditions });
      assert.equal(
        hash,
        `${START}&f=income_median:26606-,price_m2.flat2.q:-2500,income_mean,population:-2.5-10.25`,
      );
      assert.deepEqual(resolve(`#${hash}`).conditions, conditions);
    });

    test('a link with every key reads back to the same state', () => {
      const state: LinkState = {
        level: 'pno',
        colour: { metric: 'rent_m2', dwellingType: 'flat2', period: '2026Q3' },
        conditions: [{ ...PRICE, max: 2500 }],
        code: '40100',
        table: true,
        layers: { shops: 0.5, rail: 5, bus: 0.25 },
        view: { zoom: 11, lat: 62.242, lon: 25.747 },
      };
      const hash = serialiseLink(state);
      assert.equal(
        hash,
        'v=3&lvl=pno&c=rent_m2.flat2.q&f=price_m2.flat2:-2500&pno=40100&view=table&shops=0.5&rail=5&bus=0.25&map=11/62.2420/25.7470',
      );
      assert.deepEqual(resolve(`#${hash}`), state);
    });

    test('the view is rounded', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, view: { zoom: 11.004, lat: 62.24196, lon: 25.74704 } }),
        `${START}&map=11/62.2420/25.7470`,
      );
    });

    test('a comparison and unknown keys are ignored', () => {
      assert.deepEqual(resolve('#v=3&c=price_m2.flat2&cmp=40520,40320&foo=1'), DEFAULT_STATE);
      assert.equal(hasLinkState(parseLink('#cmp=40520,40320')), false);
      assert.equal(hasLinkState(parseLink('')), false);
      assert.equal(hasLinkState(parseLink('#s=population')), true);
      assert.equal(hasLinkState(parseLink('#c=population')), true);
      assert.equal(hasLinkState(parseLink('#f=population:1-')), true);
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
      assert.equal(
        hash,
        'v=3&lvl=pno&c=price_m2.flat2&pno=40100&view=table&map=11/62.2420/25.7470',
      );
    });

    test('a link with view=table reads back to the same state', () => {
      const state: LinkState = { ...DEFAULT_STATE, colour: POPULATION.selection, table: true };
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
        'v=3&lvl=pno&c=price_m2.flat2&pno=40100&view=table&shops=10&map=11/62.2420/25.7470',
      );
    });

    test('a link with shops reads back to the same state', () => {
      for (const km of [0.25, 0.5, 1, 5, 10]) {
        const state: LinkState = { ...DEFAULT_STATE, layers: { shops: km } };
        assert.deepEqual(resolve(`#${serialiseLink(state)}`), state, String(km));
      }
      assert.equal(hasLinkState(parseLink('#shops=5')), true);
    });

    test('half a kilometre is written as shops=0.5', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, layers: { shops: 0.5 } }),
        'v=3&lvl=pno&c=price_m2.flat2&shops=0.5',
      );
    });

    test('shops=0.5 opens at 1 km when the data has no 500 m band', () => {
      const tiles = 'k/0123abcd/{z}/{x}/{y}.pbf';
      const older = { ...MANIFEST, shops: { tiles, minKm: 1, maxKm: 10 } };
      const newer = { ...MANIFEST, shops: { tiles, minKm: 0.5, maxKm: 10 } };
      assert.deepEqual(resolveLink(parseLink('#v=2&shops=0.5'), older, exists).layers, {
        shops: 1,
      });
      assert.deepEqual(resolveLink(parseLink('#v=2&shops=7'), older, exists).layers, { shops: 10 });
      assert.deepEqual(resolveLink(parseLink('#v=2&shops=0.5'), newer, exists).layers, {
        shops: 0.5,
      });
    });

    test('a version 1 link with shops keeps working', () => {
      const state = resolve('#v=1&m=price_m2&dt=flat2&y=2025&shops=10');
      assert.deepEqual(state, { ...DEFAULT_STATE, layers: { shops: 10 } });
      assert.equal(serialiseLink(state), 'v=3&lvl=pno&c=price_m2.flat2&shops=10');
    });

    test('a distance that is neither in the list nor a whole 6-20 is ignored and the rest of the link applies', () => {
      for (const value of ['25', '1.5', '0', 'abc', '5.5', '-3', '05x', '', '100', '.5', '0.50']) {
        const state = resolve(`#v=2&s=price_m2.row&shops=${value}`);
        assert.equal(state.layers, undefined, value);
        assert.equal(serialiseLink(state), 'v=3&lvl=pno&c=price_m2.row', value);
      }
    });

    test('Shops and schools in the link: every layer has its key, in one order', () => {
      const view = { zoom: 11, lat: 62.242, lon: 25.747 };
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, layers: { school: 3, shops: 5 }, view }),
        'v=3&lvl=pno&c=price_m2.flat2&shops=5&school=3&map=11/62.2420/25.7470',
      );
      const all = { daycare: 0.5, upper: 10, school: 3, shops: 5 };
      const hash = serialiseLink({ ...DEFAULT_STATE, code: '40100', layers: all, view });
      assert.equal(
        hash,
        'v=3&lvl=pno&c=price_m2.flat2&pno=40100&shops=5&school=3&upper=10&daycare=0.5&map=11/62.2420/25.7470',
      );
      assert.deepEqual(resolve(`#${hash}`), { ...DEFAULT_STATE, code: '40100', layers: all, view });
    });

    test('Invalid value: a bad school or daycare distance is dropped and the other layers stay', () => {
      for (const id of ['school', 'upper', 'daycare']) {
        for (const value of ['0', '21', '1.5', 'abc', '', '-3']) {
          const state = resolve(`#v=2&s=price_m2.flat2&shops=5&${id}=${value}`);
          assert.deepEqual(state.layers, { shops: 5 }, `${id}=${value}`);
          assert.equal(
            serialiseLink(state),
            'v=3&lvl=pno&c=price_m2.flat2&shops=5',
            `${id}=${value}`,
          );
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
        'v=3&lvl=pno&c=price_m2.flat2&daycare=3&rail=5&metro=1&tram=0.5&bus=0.25&map=11/62.2420/25.7470',
      );
      assert.deepEqual(resolve(`#${hash}`), { ...DEFAULT_STATE, layers, view });
      for (const id of ['rail', 'metro', 'tram', 'bus']) {
        for (const value of ['0', '21', '30', '1.5', '0.250', '.25', 'abc', '']) {
          const state = resolve(`#v=2&s=price_m2.flat2&shops=5&${id}=${value}`);
          assert.equal(
            serialiseLink(state),
            'v=3&lvl=pno&c=price_m2.flat2&shops=5',
            `${id}=${value}`,
          );
        }
        assert.equal(hasLinkState(parseLink(`#${id}=5`)), true);
      }
    });

    test('distances of older links become ones the present data has', () => {
      const tiles = 'k/0123abcd/{z}/{x}/{y}.pbf';
      const present = {
        ...MANIFEST,
        shops: { tiles, minKm: 0.5, maxKm: 10 },
        daycare: { tiles, minKm: 0.5, maxKm: 10 },
        rail: { tiles, minKm: 0.25, maxKm: 5 },
        bus: { tiles, minKm: 0.25, maxKm: 5 },
      };
      for (const [text, layers] of [
        ['shops=15', { shops: 10 }],
        ['shops=0.25', { shops: 0.5 }],
        ['daycare=7', { daycare: 10 }],
        ['rail=0.5', { rail: 1 }],
        ['rail=10', { rail: 5 }],
        ['rail=30', undefined],
        ['bus=0.25', { bus: 0.25 }],
      ] as const) {
        const state = resolveLink(parseLink(`#v=2&${text}`), present, exists);
        assert.deepEqual(state.layers, layers, text);
      }
    });

    test('a layer that is off writes no key, and an unknown layer is not written', () => {
      assert.equal(serialiseLink({ ...DEFAULT_STATE, layers: { schools: 3 } }), START);
    });
  });

  describe('invalid values', () => {
    test('an unknown metric is left out, the rest is kept', () => {
      const state = resolve('#v=3&c=population&f=rent_yield:1-,income_median:2-&pno=40100');
      assert.equal(serialiseLink(state), 'v=3&lvl=pno&c=population&f=income_median:2-&pno=40100');
    });

    test('no valid statistic for the colour gives the default one and keeps the conditions', () => {
      for (const c of ['c=rent_yield&', 'c=,,&', '']) {
        const state = resolve(`#v=3&${c}f=income_median:2-`);
        assert.equal(serialiseLink(state), `${START}&f=income_median:2-`, c);
      }
    });

    test('a range of the colour is ignored, and a repeated condition counts once', () => {
      const state = resolve('#v=3&c=population:1-2&f=population:1-,population:3-');
      assert.equal(serialiseLink(state), 'v=3&lvl=pno&c=population&f=population:1-');
    });

    test('a malformed range means no range', () => {
      for (const range of ['abc', '3000-2000', '1-2-3', '', '--']) {
        assert.deepEqual(resolve(`#v=3&f=price_m2.flat2:${range}`).conditions, [PRICE], range);
      }
    });

    test('a dwelling type not offered becomes the default; .q without quarters is ignored', () => {
      assert.equal(selectionOf('#v=3&c=price_m2.studio').dwellingType, 'flat2');
      assert.equal(selectionOf('#v=3&c=price_m2.castle').dwellingType, 'flat2');
      assert.equal(selectionOf('#v=3&c=rent_m2.row').dwellingType, 'all');
      assert.equal(selectionOf('#v=3&c=population.q').period, '2024');
      assert.equal(selectionOf('#v=3&c=rent_m2.flat2').period, '2026Q3');
      assert.equal(selectionOf('#v=3&c=price_m2.flat2.q').period, '2026Q3');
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

  describe('version 2 links', () => {
    test('the first statistic is the colour, and each one with a limit a condition', () => {
      const state = resolve(
        '#v=2&s=price_m2.flat2:-2500,population,income_median:26606-&pno=40100&map=11/62.242/25.747',
      );
      assert.equal(
        serialiseLink(state),
        `${START}&f=price_m2.flat2:-2500,income_median:26606-&pno=40100&map=11/62.2420/25.7470`,
      );
    });

    test('no statistic, or no valid one, gives the default colour', () => {
      assert.deepEqual(resolve('#v=2&map=99/0/0'), DEFAULT_STATE);
      assert.deepEqual(resolve('#v=2&s=rent_yield'), DEFAULT_STATE);
    });

    test('keys of version 3 mean nothing in it', () => {
      assert.deepEqual(resolve('#v=2&c=population&f=population:1-'), DEFAULT_STATE);
    });
  });

  describe('version 1 links', () => {
    test('a link without a version opens its metric in the latest period', () => {
      assert.deepEqual(selectionOf('#m=population&y=2010'), POPULATION.selection);
      assert.equal(serialiseLink(resolve('#m=population&y=2024')), 'v=3&lvl=pno&c=population');
    });

    test('a version 1 link keeps metric and dwelling type and ignores the year', () => {
      assert.deepEqual(selectionOf('#v=1&m=price_m2&dt=row&y=2019'), {
        metric: 'price_m2',
        dwellingType: 'row',
        period: '2025',
      });
      assert.deepEqual(resolve('#v=1&m=rent_yield').colour, PRICE.selection);
    });

    test('a version 1 quarterly link opens the latest quarter', () => {
      assert.equal(selectionOf('#v=1&m=price_m2&dt=flat2&y=2025Q4').period, '2026Q3');
      assert.equal(selectionOf('#m=rent_m2&dt=flat2&y=2024').period, '2026Q3');
    });
  });

  test('a link with a higher version is read with the version 3 rules', () => {
    assert.equal(resolve('#v=7&c=transactions.flat2').colour.metric, 'transactions');
    assert.deepEqual(resolve('#v=7&s=transactions.flat2').colour, PRICE.selection);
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
    const JYVASKYLA = '#v=3&lvl=kunta&c=pop_change&f=pop_change:0-&kunta=179&map=8/62.24/25.75';
    afterEach(() => useMetrics(MAP_METRICS));

    test('Link to Jyväskylä at the Kunta level: the level, population change from 0 % and 179', () => {
      const selection = { metric: 'pop_change', dwellingType: 'flat2', period: '2025' } as const;
      const state = atKunta(JYVASKYLA);
      assert.deepEqual(state, {
        level: 'kunta',
        colour: selection,
        conditions: [{ selection, min: 0 }],
        code: '179',
        view: { zoom: 8, lat: 62.24, lon: 25.75 },
      });
      assert.equal(
        serialiseLink(state),
        'v=3&lvl=kunta&c=pop_change&f=pop_change:0-&kunta=179&map=8/62.2400/25.7500',
      );
    });

    test('a version 2 link to the Kunta level still opens there', () => {
      const state = atKunta('#v=2&lvl=kunta&s=pop_change:0-&kunta=179');
      assert.equal(serialiseLink(state), 'v=3&lvl=kunta&c=pop_change&f=pop_change:0-&kunta=179');
    });

    test('of the distances, municipalities have only the railway stations', () => {
      const state = atKunta('#v=2&lvl=kunta&s=pop_change&shops=1&rail=5&bus=0.5');
      assert.deepEqual(state.layers, { rail: 5 });
      assert.equal(
        serialiseLink({ ...state, layers: { shops: 1, rail: 5 } }),
        'v=3&lvl=kunta&c=pop_change&rail=5',
      );
    });

    test('the level: written, postal code areas for older links, else the default', () => {
      const level = (hash: string) => linkLevel(parseLink(hash), 'kunta');
      for (const hash of ['#v=2&s=price_m2.flat2', '#m=price_m2', '#pno=40100', '#v=3&lvl=pno']) {
        assert.equal(level(hash), 'pno', hash);
      }
      for (const hash of [
        '',
        '#',
        '#foo=1',
        '#v=3&c=price_m2',
        '#v=3&lvl=region',
        '#v=2&lvl=kunta',
      ]) {
        assert.equal(level(hash), 'kunta', hash);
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
      assert.equal(state.level, 'pno');
      assert.equal(state.code, '40100');
      assert.deepEqual(state.colour, PRICE.selection);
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
