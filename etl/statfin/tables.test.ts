import assert from 'node:assert/strict';
import { test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { TABLES } from './tables.ts';

test('Registered v1 tables: exactly the price, rent and Paavo tables', () => {
  assert.deepEqual(
    TABLES.map((t) => `${t.database}/${t.folder}/${t.id}${t.paavo ? ' (paavo)' : ''}`),
    [
      'StatFin/ashi/13mu',
      'StatFin/ashi/15is',
      'StatFin/asvu/15fa',
      'Postinumeroalueittainen_avoin_tieto//12ey (paavo)',
      'Postinumeroalueittainen_avoin_tieto//12f1 (paavo)',
      'Postinumeroalueittainen_avoin_tieto//12f2 (paavo)',
      'Postinumeroalueittainen_avoin_tieto//12f4 (paavo)',
    ],
  );
});

test('the user agent names the project only', () => {
  assert.equal(USER_AGENT, 'investmap-etl');
});
