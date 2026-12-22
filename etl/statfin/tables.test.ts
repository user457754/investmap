import assert from 'node:assert/strict';
import { test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { TABLES } from './tables.ts';

test('Registered tables: the price, rent, Paavo and municipality tables', () => {
  assert.deepEqual(
    TABLES.map(
      (t) => `${t.database}/${t.folder}/${t.id}${t.yearFolder ? ` (${t.yearFolder})` : ''}`,
    ),
    [
      'StatFin/ashi/13mu',
      'StatFin/ashi/15is',
      'StatFin/asvu/15fa',
      'StatFin/ashi/13mx',
      'StatFin/tjt/14ww',
      'StatFin/rpk/13ex',
      'StatFin/vaenn/14wx',
      'Kuntien_avainluvut//142h (areaDivision)',
      'Postinumeroalueittainen_avoin_tieto//12ey (publication)',
      'Postinumeroalueittainen_avoin_tieto//12f1 (publication)',
      'Postinumeroalueittainen_avoin_tieto//12f2 (publication)',
      'Postinumeroalueittainen_avoin_tieto//12f4 (publication)',
    ],
  );
});

test('the user agent names the project only', () => {
  assert.equal(USER_AGENT, 'investmap-etl');
});
