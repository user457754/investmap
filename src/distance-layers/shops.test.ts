import assert from 'node:assert/strict';
import { test } from 'node:test';

import { distanceText, shopsLayer } from './shops.ts';

test('the first step reads 500 m and the others N km', () => {
  assert.equal(distanceText(0.5), '500 m');
  assert.equal(distanceText(1), '1 km');
  assert.equal(distanceText(20), '20 km');
  assert.equal(shopsLayer.texts.km(7), '7 km');
});

test('the legend uses the same text', () => {
  assert.equal(shopsLayer.texts.legend(0.5), 'Kirkas alue: ruokakauppa alle 500 m tietä pitkin');
  assert.equal(shopsLayer.texts.legend(10), 'Kirkas alue: ruokakauppa alle 10 km tietä pitkin');
});
