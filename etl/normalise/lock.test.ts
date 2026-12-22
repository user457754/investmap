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
import {
  AREAS,
  KUNTA_CATALOGUE,
  kuntaFixtures,
  MUNICIPALITIES,
  selectFixtures,
  TEST_CATALOGUE,
  ZONE_CATALOGUE,
  zoneFixtures,
} from './test-fixtures.ts';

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

const CLASSIFICATION: SourceEntry = {
  table: 'alue_43_20260625',
  kind: 'classification',
  url: 'https://api.stat.fi/classificationservice/open/api/classifications/v2/classifications/alue_43_20260625/classificationItems?content=data&meta=max&lang=fi&format=json',
  bytes: 135060,
  sha256: SHA_A,
  fetchedAt: '2026-12-16T10:00:00.000Z',
};

test('Classification entry: id, URL, size, checksum, fetch time and release URL, marked', () => {
  const [entry] = mergeSources([CLASSIFICATION], undefined, releaseUrl('stats-x'));
  assert.deepEqual(entry, {
    table: 'alue_43_20260625',
    kind: 'classification',
    url: CLASSIFICATION.url,
    bytes: 135060,
    sha256: SHA_A,
    fetchedAt: '2026-12-16T10:00:00.000Z',
    file: 'alue_43_20260625.json',
    releaseUrl: 'https://github.com/o/r/releases/download/stats-x/alue_43_20260625.json',
  });
  const correspondence = mergeSources(
    [{ ...CLASSIFICATION, table: 'kunta_1_20260101#maakunta_1_20260101' }],
    undefined,
    releaseUrl('stats-x'),
  );
  assert.equal(correspondence[0]?.file, 'kunta_1_20260101-maakunta_1_20260101.json');
});

test('an unchanged classification keeps its fetch time', () => {
  const previous = {
    sources: mergeSources([CLASSIFICATION], undefined, releaseUrl('stats-old')),
  } as StatsLock;
  const again = { ...CLASSIFICATION, fetchedAt: '2027-01-16T10:00:00.000Z' };
  const [kept] = mergeSources([again], previous, releaseUrl('stats-new'));
  assert.equal(kept?.fetchedAt, '2026-12-16T10:00:00.000Z');
  assert.equal(kept?.updated, undefined);
  const [changed] = mergeSources([{ ...again, sha256: SHA_B }], previous, releaseUrl('stats-new'));
  assert.equal(changed?.fetchedAt, '2027-01-16T10:00:00.000Z');
});

test('parseLock accepts a classification without updated, but not a table without it', () => {
  const lock = (sources: SourceEntry[]) => ({
    tag: 't',
    url: 'u',
    sha256: SHA_A,
    contentSha256: SHA_B,
    bytes: 1,
    vintage: 2026,
    sources: mergeSources(sources, undefined, releaseUrl('t')),
    series: [],
  });
  assert.equal(parseLock(lock([CLASSIFICATION]), 'l').sources[0]?.kind, 'classification');
  const table = { ...FETCHED[0]! };
  delete table.updated;
  assert.throws(() => parseLock(lock([table]), 'l'), /l: sources\[0\]\.updated is not a string/);
});

test('zone and context summaries count areas with a value and regions', () => {
  const series = zoneFixtures();
  const encoded = encodeBundle({ vintage: 2026, areas: AREAS, series });
  const summaries = series.map((s, i) => summarise(s, AREAS.length, encoded.seriesSha256[i]!));
  assert.deepEqual(
    summaries.map((s) => `${s.id} ${s.periods.join('–')} ${s.latestOk}`),
    [
      'price_m2_q-studio 2026Q1–2026Q3 4',
      'price_m2_q-flat2 2026Q1–2026Q3 4',
      'price_m2_q-studio-region 2026Q1–2026Q3 1',
      'price_m2_q-flat2-region 2026Q1–2026Q3 1',
    ],
  );
});

test('lockCatalogueProblems: zone tables need their classifications in the lock', () => {
  const series = [...selectFixtures().series, ...zoneFixtures()];
  const ordered = ZONE_CATALOGUE.series.map((spec) => series.find((s) => s.id === spec.id)!);
  const encoded = encodeBundle({ vintage: 2026, areas: AREAS, series: ordered });
  const lock: StatsLock = {
    tag: 't',
    url: 'u',
    sha256: SHA_A,
    contentSha256: SHA_B,
    bytes: 1,
    vintage: 2026,
    sources: mergeSources(
      [...FETCHED, { ...FETCHED[0]!, table: '15is' }],
      undefined,
      releaseUrl('t'),
    ),
    series: ordered.map((s, i) => summarise(s, AREAS.length, encoded.seriesSha256[i]!)),
  };
  assert.deepEqual(lockCatalogueProblems(lock, ZONE_CATALOGUE), [
    'alue_43_20260625: no classification entry in the lock file',
    'kunta_1_20260101#maakunta_1_20260101: no classification entry in the lock file',
  ]);
  lock.sources.push(
    ...mergeSources(
      [CLASSIFICATION, { ...CLASSIFICATION, table: 'kunta_1_20260101#maakunta_1_20260101' }],
      undefined,
      releaseUrl('t'),
    ),
  );
  assert.deepEqual(lockCatalogueProblems(lock, ZONE_CATALOGUE), []);
});

/** A lock with the fixture series and the municipality fixtures, as a format 3 release. */
function kuntaLock(): StatsLock {
  const { series } = selectFixtures();
  const municipal = kuntaFixtures();
  const encoded = encodeBundle({
    vintage: 2026,
    areas: AREAS,
    series,
    municipalities: MUNICIPALITIES,
    municipalSeries: municipal,
  });
  const lock = lockFor('stats-2026-12-21-0000');
  return {
    ...lock,
    sources: [...lock.sources, { ...lock.sources[1]!, table: '142h' }],
    series: [
      ...lock.series,
      ...municipal.map((s, i) =>
        summarise(s, MUNICIPALITIES.length, encoded.seriesSha256[series.length + i] ?? ''),
      ),
    ],
  };
}

test('Municipality series summary: level kunta, municipalities with a value', () => {
  const lock = kuntaLock();
  const crimes = lock.series.at(-1);
  assert.deepEqual(
    { id: crimes?.id, level: crimes?.level, periods: crimes?.periods, latestOk: crimes?.latestOk },
    { id: 'crimes', level: 'kunta', periods: ['2024', '2025'], latestOk: 2 },
  );
  assert.deepEqual(Object.keys(crimes ?? {}), ['id', 'level', 'periods', 'latestOk', 'sha256']);
  assert.ok(lock.series.slice(0, -2).every((s) => !('level' in s)));
  assert.deepEqual(parseLock(JSON.parse(formatLock(lock)), 'x'), lock);
  const bad = JSON.parse(formatLock(lock)) as { series: { level?: string }[] };
  bad.series.at(-1)!.level = 'pno';
  assert.throws(() => parseLock(bad, 'x'), /x: series\[\d+\]\.level is not kunta/);
});

test('Release without municipality series: consistent; the postal code series must still match', () => {
  assert.deepEqual(lockCatalogueProblems(lockFor('t'), KUNTA_CATALOGUE), []);
  const lock = lockFor('t');
  const copy = { ...lock, series: lock.series.filter((s) => s.id !== 'population') };
  assert.deepEqual(lockCatalogueProblems(copy, KUNTA_CATALOGUE), [
    'population: missing from the lock file',
  ]);
});

test('Release with municipality series: every one must match, with its source', () => {
  assert.deepEqual(lockCatalogueProblems(kuntaLock(), KUNTA_CATALOGUE), []);
  const lock = kuntaLock();
  const withoutCrimes = { ...lock, series: lock.series.slice(0, -1) };
  assert.deepEqual(lockCatalogueProblems(withoutCrimes, KUNTA_CATALOGUE), [
    'crimes (kunta): missing from the lock file',
  ]);
  const withoutSource = { ...lock, sources: lock.sources.filter((s) => s.table !== '142h') };
  assert.deepEqual(lockCatalogueProblems(withoutSource, KUNTA_CATALOGUE), [
    '142h: no source entry in the lock file',
  ]);
  assert.deepEqual(lockCatalogueProblems(lock, TEST_CATALOGUE), [
    'population (kunta): in the lock file but not catalogued',
    'crimes (kunta): in the lock file but not catalogued',
  ]);
});
