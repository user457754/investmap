import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CHAINS, chainOf, looksLikeKioskOrFuel } from './chains.ts';
import { classifyShop, removeDuplicates, ringCentre, type Shop } from './select.ts';

test('the chain list holds the grocery chains and not the kiosks or fuel stations', () => {
  const names = CHAINS.map((c) => c.name);
  for (const name of ['K-Market', 'S-market', 'Sale', 'Alepa'])
    assert.ok(names.includes(name), name);
  assert.equal(chainOf({ brand: 'R-kioski' }), undefined);
  assert.equal(chainOf({ brand: 'Neste', 'brand:wikidata': 'Q616376' }), undefined);
  assert.equal(chainOf({ 'brand:wikidata': 'Q11868562', brand: 'whatever' })?.name, 'K-Market');
  assert.equal(chainOf({ brand: ' k-market ' })?.name, 'K-Market');
  assert.equal(new Set(CHAINS.map((c) => c.wikidata)).size, CHAINS.length);
});

test('a chain convenience shop counts with its chain', () => {
  assert.deepEqual(classifyShop({ shop: 'convenience', 'brand:wikidata': 'Q11868562' }), {
    counts: true,
    kind: 'convenience',
    chain: 'K-Market',
  });
});

test('kiosks and fuel shops do not count, branded or not', () => {
  assert.deepEqual(classifyShop({ shop: 'convenience', brand: 'R-kioski' }), {
    counts: false,
    reason: 'brand',
  });
  assert.deepEqual(classifyShop({ shop: 'convenience', name: 'Torin kioski' }), {
    counts: false,
    reason: 'kiosk',
  });
  assert.deepEqual(classifyShop({ shop: 'convenience', name: 'Kauppa', amenity: 'fuel' }), {
    counts: false,
    reason: 'fuel',
  });
  assert.deepEqual(classifyShop({ shop: 'convenience', 'fuel:diesel': 'yes' }), {
    counts: false,
    reason: 'fuel',
  });
  assert.deepEqual(classifyShop({ shop: 'supermarket', amenity: 'fuel', brand: 'K-Market' }), {
    counts: false,
    reason: 'fuel',
  });
});

test('an unbranded village shop counts without a chain', () => {
  assert.deepEqual(classifyShop({ shop: 'convenience', name: 'Kyläkauppa Ruuhimäki' }), {
    counts: true,
    kind: 'convenience',
    chain: undefined,
  });
  assert.deepEqual(classifyShop({ shop: 'convenience' }), {
    counts: true,
    kind: 'convenience',
    chain: undefined,
  });
});

test('a supermarket counts with its listed chain, its own brand, or no chain', () => {
  assert.equal(classifyShop({ shop: 'supermarket', brand: 'Prisma' }).counts, true);
  assert.deepEqual(classifyShop({ shop: 'supermarket', brand: 'Minimani' }), {
    counts: true,
    kind: 'supermarket',
    chain: 'Minimani',
  });
  assert.deepEqual(classifyShop({ shop: 'supermarket', name: 'Lähikauppa' }), {
    counts: true,
    kind: 'supermarket',
    chain: undefined,
  });
  assert.equal(classifyShop({ shop: 'grocery', name: 'Ruokapuoti' }).counts, true);
});

test('closed shops and other shop kinds do not count', () => {
  assert.deepEqual(classifyShop({ shop: 'supermarket', 'disused:amenity': 'x' }).counts, false);
  assert.deepEqual(classifyShop({ shop: 'supermarket', 'was:name': 'x' }).counts, false);
  assert.deepEqual(classifyShop({ shop: 'supermarket', opening_hours: 'closed' }), {
    counts: false,
    reason: 'closed',
  });
  assert.deepEqual(classifyShop({ shop: 'bakery' }), { counts: false, reason: 'not a shop' });
  assert.deepEqual(classifyShop({ amenity: 'cafe' }), { counts: false, reason: 'not a shop' });
});

test('kiosk and fuel names: compounds anywhere, brands as their own word', () => {
  for (const name of [
    'Lehtikioski',
    'R-kioski Keskusta',
    'Grilli-kioski',
    'Neste Lahti',
    'ABC Kuopio',
    'Shell',
  ])
    assert.ok(looksLikeKioskOrFuel(name), name);
  for (const name of ['Kessola', 'Kyläkauppa', 'Abcdef', 'Lähikauppa Nestor', undefined])
    assert.ok(!looksLikeKioskOrFuel(name), String(name));
});

test('a ring centre leaves out the closing point', () => {
  assert.deepEqual(
    ringCentre([
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
      [0, 0],
    ]),
    [1, 1],
  );
});

const shop = (over: Partial<Shop>): Shop => ({
  type: 'node',
  id: 1,
  kind: 'supermarket',
  name: 'S-market Kylä',
  chain: 'S-market',
  lon: 25,
  lat: 62,
  ...over,
});

test('a node inside its building counts once, keeping the node', () => {
  const result = removeDuplicates([
    shop({ type: 'way', id: 9, lon: 25.0003, lat: 62.0002 }),
    shop({ id: 5 }),
  ]);
  assert.equal(result.removed, 1);
  assert.deepEqual(
    result.shops.map((s) => `${s.type}/${s.id}`),
    ['node/5'],
  );
});

test('different kinds, far apart or different shops are all kept, sorted by type and id', () => {
  const result = removeDuplicates([
    shop({ type: 'relation', id: 3, kind: 'convenience', chain: undefined, name: 'Other' }),
    shop({ type: 'way', id: 2, lon: 25.01 }),
    shop({ type: 'way', id: 1, chain: 'Lidl', name: 'Lidl' }),
    shop({ id: 7 }),
  ]);
  assert.equal(result.removed, 0);
  assert.deepEqual(
    result.shops.map((s) => `${s.type}/${s.id}`),
    ['node/7', 'way/1', 'way/2', 'relation/3'],
  );
});
