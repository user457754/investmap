import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parsePostalCode } from '../core/postal-code.ts';
import { announcement, detailsRows } from './details-text.ts';

const JKL = { code: parsePostalCode('40100'), name: 'Jyväskylä Keskus', municipality: 'Jyväskylä' };

describe('details text', () => {
  test('rows show postal code, name and municipality with Finnish labels', () => {
    assert.deepEqual(detailsRows(JKL), [
      ['Postinumero', '40100'],
      ['Alue', 'Jyväskylä Keskus'],
      ['Kunta', 'Jyväskylä'],
    ]);
  });

  test('the announcement names the code, area and municipality', () => {
    assert.equal(announcement(JKL), '40100 Jyväskylä Keskus, Jyväskylä');
  });

  test('a name containing markup stays as literal text', () => {
    const area = { ...JKL, name: '<b>Keskus</b> & <img src=x onerror=alert(1)>' };
    assert.equal(detailsRows(area)[1]?.[1], '<b>Keskus</b> & <img src=x onerror=alert(1)>');
    assert.equal(
      announcement(area),
      '40100 <b>Keskus</b> & <img src=x onerror=alert(1)>, Jyväskylä',
    );
  });
});
