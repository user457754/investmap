import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { SourceEntry } from '../statfin/download.ts';
import { encodeBundle } from './bundle.ts';
import {
  formatLock,
  lockCatalogueProblems,
  mergeSources,
  parseLock,
  summarise,
  type StatsLock,
} from './lock.ts';
import { AREAS, selectFixtures, TEST_CATALOGUE } from './test-fixtures.ts';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

const FETCHED: SourceEntry[] = [
  {
    table: '13mu',
    url: 'https://pxdata.stat.fi/database/StatFin/ashi/13mu.px',
    updated: '2026-07-01T17:44:10',
    bytes: 1391475,
    sha256: SHA_A,
    fetchedAt: '2026-12-13T19:37:32.378Z',
  },
  {
    table: '12ey',
    url: 'https://pxdata.stat.fi/database/Postinumeroalueittainen_avoin_tieto/2026/12ey_ja2026.px',
    updated: '2026-11-03T14:49:44',
    bytes: 3960000,
    sha256: SHA_B,
    fetchedAt: '2026-12-13T19:37:33.000Z',
    publicationYear: 2026,
  },
];

const releaseUrl = (tag: string) => (file: string) =>
  `https://github.com/o/r/releases/download/${tag}/${file}`;

function lockFor(tag: string, sources = FETCHED, previous?: StatsLock): StatsLock {
  const { series } = selectFixtures();
  const encoded = encodeBundle({ vintage: 2026, areas: AREAS, series });
  return {
    tag,
    url: releaseUrl(tag)('stats.x.json.gz'),
    sha256: encoded.sha256,
    bytes: encoded.gz.length,
    contentSha256: encoded.contentSha256,
    vintage: 2026,
    sources: mergeSources(sources, previous, releaseUrl(tag)),
    series: series.map((s, i) => summarise(s, AREAS.length, encoded.seriesSha256[i] ?? '')),
  };
}

test('Source entry: Statistics Finland fields, the release file and URL, Paavo year', () => {
  const lock = lockFor('stats-2026-12-13-11111111');
  assert.deepEqual(lock.sources[0], {
    ...FETCHED[0],
    file: '13mu.px',
    releaseUrl: 'https://github.com/o/r/releases/download/stats-2026-12-13-11111111/13mu.px',
  });
  assert.equal(lock.sources[1]?.file, '12ey_ja2026.px');
  assert.equal(lock.sources[1]?.publicationYear, 2026);
});

test('Series summary: first and last period, latest ok areas and a checksum', () => {
  const lock = lockFor('stats-2026-12-13-11111111');
  assert.deepEqual(
    lock.series.map((s) => `${s.id} ${s.periods.join('-')} ${s.latestOk}`),
    [
      'price_m2-studio 2023-2025 1',
      'price_m2-flat2 2023-2025 3',
      'transactions-studio 2023-2025 2',
      'population 2023-2024 4',
      'household_size 2023-2024 3',
    ],
  );
  assert.ok(lock.series.every((s) => /^[0-9a-f]{64}$/.test(s.sha256)));
});

test('Unchanged source: keeps its fetch and update time; a changed one takes the new ones', () => {
  const first = lockFor('stats-2026-12-13-11111111');
  const refetched: SourceEntry[] = [
    { ...FETCHED[0]!, fetchedAt: '2027-01-13T08:00:00.000Z', updated: '2026-07-01T17:44:10' },
    { ...FETCHED[1]!, sha256: 'c'.repeat(64), fetchedAt: '2027-01-13T08:00:01.000Z' },
  ];
  const second = lockFor('stats-2027-01-13-22222222', refetched, first);
  assert.equal(second.sources[0]?.fetchedAt, '2026-12-13T19:37:32.378Z');
  assert.equal(
    second.sources[0]?.releaseUrl,
    'https://github.com/o/r/releases/download/stats-2027-01-13-22222222/13mu.px',
  );
  assert.equal(second.sources[1]?.fetchedAt, '2027-01-13T08:00:01.000Z');
  assert.equal(second.sources[1]?.sha256, 'c'.repeat(64));
});

test('the lock file round-trips through its text form, and malformed fields are named', () => {
  const lock = lockFor('stats-2026-12-13-11111111');
  const text = formatLock(lock);
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(parseLock(JSON.parse(text), 'data/stats.lock.json'), lock);
  assert.throws(
    () => parseLock({ ...lock, contentSha256: 'nope' }, 'data/stats.lock.json'),
    /data\/stats\.lock\.json: contentSha256 is not a SHA-256/,
  );
  const badSeries = { ...lock, series: [{ ...lock.series[0], latestOk: 'x' }] };
  assert.throws(
    () => parseLock(badSeries, 'lock'),
    /lock: series\[0\]\.latestOk is not an integer/,
  );
});

test('Series added to the catalogue without a new release: the missing series is named', () => {
  const lock = lockFor('stats-2026-12-13-11111111');
  assert.deepEqual(lockCatalogueProblems(lock, TEST_CATALOGUE), []);
  const added = {
    ...TEST_CATALOGUE,
    series: [...TEST_CATALOGUE.series, { ...TEST_CATALOGUE.series[3]!, id: 'age_0_2' }],
  };
  assert.deepEqual(lockCatalogueProblems(lock, added), ['age_0_2: missing from the lock file']);
  const reordered = { ...TEST_CATALOGUE, series: [...TEST_CATALOGUE.series].reverse() };
  assert.deepEqual(lockCatalogueProblems(lock, reordered), [
    'the lock file lists the series in another order than the catalogue',
  ]);
});
