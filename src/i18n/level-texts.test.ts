import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { fiKunta } from './fi-kunta.ts';
import { tf } from './fi-filters.ts';
import { addMessages, countMunicipalities, t } from './index.ts';

addMessages(fiKunta);
afterEach(() => countMunicipalities(false));

const counts = () => [
  t('legend.noData', { count: 0 }),
  t('legend.outside', { count: 280 }),
  t('table.count', { shown: 1, total: 308 }),
  tf('filters.count', { count: 74, total: 308 }),
  tf('filters.countAnnounce', { count: 74, total: 308 }),
  tf('conditions.matching', { count: 52, total: 308 }),
];

test('Kunta level: the counts name municipalities, and the postal code texts come back', () => {
  const postal = counts();
  assert.deepEqual(postal, [
    'Ei tietoa (0 aluetta)',
    'Ei neljännesvuositietoa tällä aluetasolla (280 aluetta)',
    '1 / 308 aluetta',
    '74 / 308 aluetta',
    'Rajojen sisällä 74 aluetta 308 alueesta',
    '52 / 308 aluetta täyttää ehdot',
  ]);
  countMunicipalities(true);
  assert.deepEqual(counts(), [
    'Ei tietoa (0 kuntaa)',
    'Ei neljännesvuositietoa tällä aluetasolla (280 kuntaa)',
    '1 / 308 kuntaa',
    '74 / 308 kuntaa',
    'Rajojen sisällä 74 kuntaa 308 kunnasta',
    '52 / 308 kuntaa täyttää ehdot',
  ]);
  countMunicipalities(false);
  assert.deepEqual(counts(), postal);
});
