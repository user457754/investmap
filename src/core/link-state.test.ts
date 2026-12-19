import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { DataManifest, SeriesFiles } from './data-manifest.ts';
import {
  hasLinkState,
  parseLink,
  resolveLink,
  resolveView,
  serialiseLink,
  type LinkState,
} from './link-state.ts';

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
const DEFAULT_STATE: LinkState = {
  selection: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
  code: null,
  view: null,
};

describe('link state', () => {
  describe('format', () => {
    test('the default view is written with version, metric, dwelling type, period and view', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, view: { zoom: 4.3, lat: 64.8, lon: 25.5 } }),
        'v=1&m=price_m2&dt=flat2&y=2025&map=4.3/64.8000/25.5000',
      );
    });

    test('a metric without dwelling types has no dt', () => {
      const hash = serialiseLink({
        ...DEFAULT_STATE,
        selection: { metric: 'population', dwellingType: 'flat2', period: '2024' },
      });
      assert.equal(hash, 'v=1&m=population&y=2024');
    });

    test('a selected area is written as pno, and the view is rounded', () => {
      const hash = serialiseLink({
        selection: { metric: 'price_m2', dwellingType: 'row', period: '2024' },
        code: '40100',
        view: { zoom: 11.004, lat: 62.24196, lon: 25.74704 },
      });
      assert.equal(hash, 'v=1&m=price_m2&dt=row&y=2024&pno=40100&map=11/62.2420/25.7470');
    });

    test('a written link reads back to the same state', () => {
      const state: LinkState = {
        selection: { metric: 'rent_m2', dwellingType: 'flat2', period: '2026Q2' },
        code: '00100',
        view: { zoom: 9.5, lat: 60.1699, lon: 24.9384 },
      };
      assert.deepEqual(resolve(`#${serialiseLink(state)}`), state);
    });

    test('a comparison and unknown keys are ignored', () => {
      assert.deepEqual(resolve('#v=1&m=price_m2&dt=flat2&y=2025&cmp=40520,40320&foo=1'), {
        ...DEFAULT_STATE,
      });
      assert.equal(hasLinkState(parseLink('#cmp=40520,40320')), false);
      assert.equal(hasLinkState(parseLink('')), false);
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
        'v=1&m=price_m2&dt=flat2&y=2025&pno=40100&view=table&map=11/62.2420/25.7470',
      );
    });

    test('a link with view=table reads back to the same state', () => {
      const state: LinkState = { ...DEFAULT_STATE, code: '40100', table: true };
      assert.deepEqual(resolve(`#${serialiseLink(state)}`), state);
      assert.equal(hasLinkState(parseLink('#view=table')), true);
    });

    test('any other view value is ignored', () => {
      for (const value of ['chart', 'TABLE', 'table ', '']) {
        assert.equal(parseLink(`#y=2025&view=${value}`).table, undefined, value);
        assert.equal(resolve(`#y=2025&view=${value}`).table, undefined, value);
      }
    });

    test('without view the table is closed, and older links are written as before', () => {
      assert.equal(resolve('#v=1&m=price_m2&dt=flat2&y=2025').table, undefined);
      const older = 'v=1&m=price_m2&dt=row&y=2024&pno=40100&map=11/62.2420/25.7470';
      assert.equal(serialiseLink(resolve(`#${older}`)), older);
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, table: false }),
        'v=1&m=price_m2&dt=flat2&y=2025',
      );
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
        'v=1&m=price_m2&dt=flat2&y=2025&pno=40100&view=table&shops=10&map=11/62.2420/25.7470',
      );
    });

    test('a link with shops reads back to the same state', () => {
      for (const km of [1, 5, 20]) {
        const state: LinkState = { ...DEFAULT_STATE, layers: { shops: km } };
        assert.deepEqual(resolve(`#${serialiseLink(state)}`), state, String(km));
      }
      assert.equal(hasLinkState(parseLink('#shops=5')), true);
    });

    test('a distance that is not a whole 1-20 is ignored and the rest of the link applies', () => {
      for (const value of ['25', '0', 'abc', '5.5', '-3', '05x', '', '100']) {
        const state = resolve(`#v=1&m=price_m2&dt=row&y=2024&shops=${value}`);
        assert.equal(state.layers, undefined, value);
        assert.equal(state.selection.dwellingType, 'row', value);
        assert.equal(serialiseLink(state), 'v=1&m=price_m2&dt=row&y=2024', value);
      }
    });

    test('a layer that is off writes no key, and an unknown layer is not written', () => {
      assert.equal(
        serialiseLink({ ...DEFAULT_STATE, layers: { schools: 3 } }),
        'v=1&m=price_m2&dt=flat2&y=2025',
      );
    });
  });

  describe('restoring', () => {
    test('a shared link restores metric, dwelling type, period, area and view', () => {
      assert.deepEqual(resolve('#v=1&m=price_m2&dt=row&y=2024&pno=40100&map=11/62.2420/25.7470'), {
        selection: { metric: 'price_m2', dwellingType: 'row', period: '2024' },
        code: '40100',
        view: { zoom: 11, lat: 62.242, lon: 25.747 },
      });
    });

    test('a quarter restores the quarterly series', () => {
      assert.deepEqual(resolve('#m=price_m2&dt=flat2&y=2026Q1').selection, {
        metric: 'price_m2',
        dwellingType: 'flat2',
        period: '2026Q1',
      });
    });

    test('a metric without dwelling types ignores dt', () => {
      assert.deepEqual(resolve('#m=population&dt=row&y=2020').selection, {
        metric: 'population',
        dwellingType: 'flat2',
        period: '2020',
      });
    });
  });

  describe('invalid values', () => {
    test('an unknown metric falls back to the default, the rest is kept', () => {
      const state = resolve('#v=1&m=rent_yield&pno=40100');
      assert.deepEqual(state.selection, DEFAULT_STATE.selection);
      assert.equal(state.code, '40100');
    });

    test('a period past the data falls back to the nearest of the same frequency', () => {
      assert.equal(resolve('#m=population&y=2030').selection.period, '2024');
      assert.equal(resolve('#m=population&y=2012').selection.period, '2010');
      assert.equal(resolve('#m=rent_m2&dt=all&y=2024Q1').selection.period, '2025Q3');
      assert.equal(resolve('#m=price_m2&dt=flat2&y=2026Q4').selection.period, '2026Q3');
    });

    test('a period of a frequency the metric does not have gives its latest', () => {
      assert.deepEqual(resolve('#m=rent_m2&dt=flat2&y=2024').selection, {
        metric: 'rent_m2',
        dwellingType: 'flat2',
        period: '2026Q3',
      });
      assert.equal(resolve('#m=population&y=2024Q2').selection.period, '2024');
      assert.equal(resolve('#m=population&y=soon').selection.period, '2024');
    });

    test('a dwelling type that is not offered falls back to the default one', () => {
      assert.equal(resolve('#m=price_m2&dt=studio&y=2025').selection.dwellingType, 'flat2');
      assert.equal(resolve('#m=price_m2&dt=castle&y=2025').selection.dwellingType, 'flat2');
      assert.equal(resolve('#m=rent_m2&dt=row&y=2026Q3').selection.dwellingType, 'all');
      assert.equal(resolve('#m=price_m2&dt=row&y=2026Q1').selection.dwellingType, 'flat2');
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

    test('nothing at all gives the default selection', () => {
      assert.deepEqual(resolve(''), DEFAULT_STATE);
      assert.deepEqual(resolve('#'), DEFAULT_STATE);
    });
  });

  describe('old links', () => {
    test('a link without a version is read with the current rules', () => {
      assert.deepEqual(resolve('#m=population&y=2024').selection, {
        metric: 'population',
        dwellingType: 'flat2',
        period: '2024',
      });
      assert.equal(serialiseLink(resolve('#m=population&y=2024')), 'v=1&m=population&y=2024');
    });

    test('a link with a higher version is read with the same rules', () => {
      assert.deepEqual(resolve('#v=7&m=transactions&dt=flat2&y=2019').selection, {
        metric: 'transactions',
        dwellingType: 'flat2',
        period: '2019',
      });
    });
  });
});
