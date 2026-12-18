import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { parseSources } from '../core/sources.ts';
import { t } from '../i18n/index.ts';
import { LIMITATIONS, dateLines, finnishDate, sourceName, sourceRows } from './about-text.ts';

const FILE = parseSources({
  release: { tag: 'stats-2026-12-17-f0dbe04d', date: '2026-12-17' },
  sources: [
    {
      id: '13mu',
      kind: 'table',
      updated: '2026-07-01T17:44:10',
      fetchedAt: '2026-12-13T20:29:48.796Z',
    },
    {
      id: '12ey',
      kind: 'table',
      updated: '2026-11-03T14:49:44',
      fetchedAt: '2026-12-13T20:29:49.624Z',
    },
    { id: 'alue_43_20260625', kind: 'classification', fetchedAt: '2026-12-16T17:28:26.195Z' },
  ],
});

describe('about view texts', () => {
  test('dates are in Finnish format', () => {
    assert.equal(finnishDate('2026-07-01T17:44:10'), '1.7.2026');
    assert.equal(finnishDate('2026-12-17'), '17.12.2026');
  });

  test('Update dates: the release date and the newest table update', () => {
    assert.deepEqual(dateLines(FILE), [
      'Aineisto päivitetty sivustolle: 17.12.2026',
      'Tilastokeskus päivitti viimeksi: 3.11.2026',
    ]);
  });

  test('a table row has its name, id and update date; a classification its name and id', () => {
    assert.deepEqual(sourceRows(FILE), [
      {
        name: 'Osakeasuntojen hinnat postinumeroalueittain, vuosittain',
        detail: 'taulukko 13mu, päivitetty 1.7.2026',
      },
      {
        name: 'Asukkaat ikäryhmittäin postinumeroalueittain (Paavo)',
        detail: 'taulukko 12ey, päivitetty 3.11.2026',
      },
      {
        name: 'Osakeasuntojen hinta-alueet ja niiden postinumerot',
        detail: 'luokitus alue_43_20260625',
      },
    ]);
  });

  test('a source without a name shows its id', () => {
    const file = { ...FILE, sources: [{ id: '99zz', kind: 'table' as const, fetchedAt: '2026' }] };
    assert.equal(sourceRows(file)[0]?.name, '99zz');
  });

  test('a hatched area is explained as not published, not as no sales', () => {
    const text = t('about.limit.suppressed.text');
    assert.match(text, /Vinoviivoitettu alue/);
    assert.match(text, /ei tarkoita, että alueella ei olisi tehty kauppoja/);
    assert.equal(LIMITATIONS.length, 8);
  });
});

describe('source names', () => {
  test('Unnamed source: every source of data/stats.lock.json has a Finnish name', () => {
    const path = join(import.meta.dirname, '..', '..', 'data', 'stats.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8')) as { sources: { table: string }[] };
    assert.ok(lock.sources.length > 0);
    const unnamed = lock.sources.map((s) => s.table).filter((id) => sourceName(id) === undefined);
    assert.deepEqual(unnamed, [], `sources without a name in fi.ts: ${unnamed.join(', ')}`);
  });
});
