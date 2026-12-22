import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { fi } from './fi.ts';
import { LANG, addMessages, t } from './index.ts';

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

describe('Kunta level texts', () => {
  test('known once the Kunta level adds them; none is also a start-up text', async () => {
    const { fiKunta } = await import('./fi-kunta.ts');
    for (const [id, text] of Object.entries(fiKunta)) {
      assert.ok(text.trim().length > 0, id);
      assert.ok(!Object.hasOwn(fi, id), id);
    }
    addMessages(fiKunta);
    assert.equal(t('group.safety'), 'Turvallisuus');
  });
});

describe('shop overlay texts', () => {
  test('replaces parameters', async () => {
    const { ts } = await import('./fi-shops.ts');
    assert.equal(ts('shops.km', { km: 7 }), '7 km');
    assert.equal(ts('shops.m', { m: 500 }), '500 m');
    assert.equal(
      ts('shops.legend', { distance: '10 km' }),
      'Kirkas alue: ruokakauppa alle 10 km tietä pitkin',
    );
  });

  test('every message is a non-empty string, apart from the start-up texts', async () => {
    const { fiShops } = await import('./fi-shops.ts');
    for (const [id, text] of Object.entries(fiShops)) {
      assert.ok(text.trim().length > 0, id);
      assert.ok(!Object.hasOwn(fi, id), `${id} is in both fi.ts and fi-shops.ts`);
    }
  });
});
