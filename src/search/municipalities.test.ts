import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { AreaIndex } from '../core/area-index.ts';
import type { SearchData } from '../core/data-manifest.ts';
import { municipalitySource } from './municipalities.ts';

const POSTAL: AreaIndex = {
  vintage: 2026,
  codes: ['00100', '40100', '40270', '41800', '91100', '99999'],
  names: ['Helsinki keskusta', 'Jyväskylä Keskus', 'Palokka', 'Korpilahti', 'Ii Keskus', 'Muu'],
  municipalities: ['Helsinki', 'Jyväskylä', 'Jyväskylä', 'Jyväskylä', 'Ii', 'Tuntematon'],
};
const names = ['Helsinki', 'Ii', 'Jyväskylä', 'Jämijärvi'];
const KUNTA: AreaIndex = {
  vintage: 2026,
  codes: ['091', '139', '179', '181'],
  names,
  municipalities: names,
};
const DATA = {
  sv: ['Helsingfors centrum', '', '', '', '', ''],
  bbox: [
    [24.9, 60.1, 25, 60.2],
    [25.7, 62.2, 25.8, 62.3],
    [25.6, 62.3, 25.8, 62.5],
    [25.5, 62, 25.6, 62.1],
    [25.3, 65.3, 25.5, 65.4],
    [20, 60, 21, 61],
  ],
} as unknown as SearchData;

const source = (data: () => Promise<SearchData> = () => Promise.resolve(DATA)) =>
  municipalitySource(KUNTA, () => Promise.resolve(POSTAL), data);

describe('search in Kunnat', () => {
  test('a name gives its municipality once, although its areas match too', async () => {
    const s = source();
    assert.deepEqual(s.find('jyväs'), [{ code: '179', label: 'Jyväskylä', text: 'Jyväskylä' }]);
    await s.load();
    assert.deepEqual(s.find('jyväs'), [{ code: '179', label: 'Jyväskylä', text: 'Jyväskylä' }]);
  });

  test('a postal code and the start of one give the municipality once', async () => {
    const s = source();
    assert.deepEqual(s.find('40100'), []);
    await s.load();
    assert.deepEqual(s.find('40100'), [
      { code: '179', label: 'Jyväskylä', detail: '40100 Jyväskylä Keskus', text: 'Jyväskylä' },
    ]);
    assert.deepEqual(
      s.find('4').map((m) => m.code),
      ['179'],
    );
  });

  test('a place name in Finnish or Swedish gives its municipality', async () => {
    const s = source();
    await s.load();
    assert.deepEqual(
      s.find('palokka').map((m) => [m.code, m.detail]),
      [['179', '40270 Palokka']],
    );
    assert.deepEqual(
      s.find('helsingfors').map((m) => m.code),
      ['091'],
    );
  });

  test('a municipality number is no postal code, and an unknown municipality is left out', async () => {
    const s = source();
    await s.load();
    assert.deepEqual(s.find('179'), []);
    assert.deepEqual(s.find('99999'), []);
  });

  test('own names come before places of the same kind, then code order', async () => {
    const s = source();
    await s.load();
    assert.deepEqual(
      s.find('jä').map((m) => m.label),
      ['Jämijärvi'],
    );
    assert.deepEqual(
      s.find('ke').map((m) => m.label),
      ['Helsinki', 'Jyväskylä', 'Ii'],
    );
  });

  test('the box is the union of the boxes of its postal code areas', async () => {
    const s = source();
    assert.equal(s.box('179'), null);
    await s.load();
    assert.deepEqual(s.box('179'), [25.5, 62, 25.8, 62.5]);
  });

  test('without the search file, postal codes are still found, without a box', async () => {
    const s = source(() => Promise.reject(new Error('missing')));
    await assert.rejects(s.load());
    assert.deepEqual(
      s.find('91100').map((m) => m.code),
      ['139'],
    );
    assert.equal(s.box('139'), null);
  });
});
