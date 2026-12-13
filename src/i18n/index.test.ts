import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { fi } from './fi.ts';
import { LANG, t } from './index.ts';

describe('i18n', () => {
  test('returns the Finnish message', () => {
    assert.equal(t('details.close'), 'Sulje');
    assert.equal(LANG, 'fi');
  });

  test('replaces parameters', () => {
    assert.equal(t('map.attribution', { year: 2026 }), 'Postinumeroalueet 2026: Tilastokeskus');
    assert.equal(t('details.unknown', { code: '40100' }), 'Alueen 40100 tietoja ei löytynyt.');
  });

  test('leaves a placeholder without a value as it is', () => {
    assert.equal(t('map.attribution'), 'Postinumeroalueet {year}: Tilastokeskus');
  });

  test('an unknown message id is a type error', () => {
    // @ts-expect-error – 'no.such.message' is not a message id; the type check fails if it were accepted.
    assert.throws(() => t('no.such.message'));
  });

  test('every message is a non-empty string', () => {
    for (const [id, text] of Object.entries(fi)) assert.ok(text.trim().length > 0, id);
  });
});
