import assert from 'node:assert/strict';
import { test } from 'node:test';

import { daycareLayer } from './daycares.ts';
import { legendLine } from './legend.ts';
import { schoolLayer, upperLayer } from './schools.ts';
import { shopsLayer } from './shops.ts';

const shops = shopsLayer.texts.within(5);
const daycare = daycareLayer.texts.within(2);

test('one layer: the sentence names it alone', () => {
  assert.equal(legendLine([shops]), 'Kirkas alue: ruokakauppa alle 5 km tietä pitkin');
});

test('Overlap: two layers are joined with "ja"', () => {
  assert.equal(
    legendLine([shops, daycare]),
    'Kirkas alue: ruokakauppa alle 5 km ja päiväkoti alle 2 km tietä pitkin',
  );
});

test('more layers: commas, and "ja" before the last', () => {
  assert.equal(
    legendLine([shops, schoolLayer.texts.within(0.5), upperLayer.texts.within(10), daycare]),
    'Kirkas alue: ruokakauppa alle 5 km, peruskoulu alle 500 m, lukio alle 10 km ja päiväkoti alle 2 km tietä pitkin',
  );
});
