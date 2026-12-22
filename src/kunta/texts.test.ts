import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { tf } from '../i18n/fi-filters.ts';
import { t } from '../i18n/index.ts';
import { useCountTexts } from './texts.ts';

afterEach(() => useCountTexts(false));

const counts = () => [
  t('legend.noData', { count: 0 }),
  t('legend.outside', { count: 280 }),
  t('table.count', { shown: 1, total: 308 }),
  tf('filters.count', { count: 74, total: 308 }),
  tf('filters.countAnnounce', { count: 74, total: 308 }),
  tf('conditions.noData', { count: 167 }),
];

test('Kunta level: the counts name municipalities, and the postal code texts come back', () => {
  const postal = counts();
  assert.deepEqual(postal, [
    'Ei tietoa (0 aluetta)',
    'Ei neljännesvuositietoa tällä aluetasolla (280 aluetta)',
    '1 / 308 aluetta',
    '74 / 308 aluetta',
    'Rajojen sisällä 74 aluetta 308 alueesta',
    'Viivoitus: ei tietoa jostakin ehdosta (167 aluetta)',
  ]);
  useCountTexts(true);
  assert.deepEqual(counts(), [
    'Ei tietoa (0 kuntaa)',
    'Ei neljännesvuositietoa tällä aluetasolla (280 kuntaa)',
    '1 / 308 kuntaa',
    '74 / 308 kuntaa',
    'Rajojen sisällä 74 kuntaa 308 kunnasta',
    'Viivoitus: ei tietoa jostakin ehdosta (167 kuntaa)',
  ]);
  useCountTexts(true);
  useCountTexts(false);
  assert.deepEqual(counts(), postal);
});
