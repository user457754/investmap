import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CellState } from '../px/parse-px.ts';
import type { Bundle } from './bundle.ts';
import { bundleFileName, releaseAssetUrl, releaseCommand, releaseTag } from './release.ts';
import { compareBundles } from './report.ts';
import type { SeriesData } from './select.ts';
import {
  AREAS as TEST_AREAS,
  kuntaFixtures,
  MUNICIPALITIES,
  selectFixtures,
  zoneFixtures,
} from './test-fixtures.ts';

const AREAS = Array.from({ length: 20 }, (_, i) => String(100 + i * 10).padStart(5, '0'));

function series(id: string, periods: string[], value = (a: number) => 1000 + a): SeriesData {
  const A = AREAS.length;
  const values = new Float64Array(A * periods.length);
  const states = new Uint8Array(A * periods.length);
  periods.forEach((_, p) => {
    for (let a = 0; a < A; a++) {
      values[p * A + a] = value(a);
      states[p * A + a] = CellState.ok;
    }
  });
  return { id, unit: 'EUR/m2', table: '13mu', periods, values, states };
}

const bundle = (...s: SeriesData[]): Bundle => ({ vintage: 2026, areas: AREAS, series: s });

test('Revised prices: 12 areas with a revised 2024 price are counted as changed', () => {
  const before = series('price_m2-flat2', ['2023', '2024']);
  const after = series('price_m2-flat2', ['2023', '2024']);
  for (let a = 0; a < 12; a++) after.values[AREAS.length + a] = 2000 + a; // period 2024
  const report = compareBundles(bundle(before), bundle(after));
  assert.equal(report.first, false);
  assert.deepEqual(report.series, [
    { id: 'price_m2-flat2', changedAreas: 12, addedPeriods: [], removedPeriods: [] },
  ]);
});

test('a state change, such as a newly suppressed value, counts as a change', () => {
  const before = series('price_m2-flat2', ['2024']);
  const after = series('price_m2-flat2', ['2024']);
  after.states[3] = CellState.suppressed;
  after.values[3] = NaN;
  assert.equal(compareBundles(bundle(before), bundle(after)).series[0]?.changedAreas, 1);
  assert.equal(compareBundles(bundle(after), bundle(after)).series[0]?.changedAreas, 0);
});

test('First release: every series is listed as added', () => {
  const report = compareBundles(undefined, bundle(series('a', ['2024']), series('b', ['2024'])));
  assert.deepEqual(report, { first: true, addedSeries: ['a', 'b'], removedSeries: [], series: [] });
});

test('added and removed periods and series are listed; new periods alone change no area', () => {
  const before = bundle(series('price_m2-flat2', ['2023', '2024']), series('old', ['2024']));
  const after = bundle(series('price_m2-flat2', ['2024', '2025']), series('new', ['2025']));
  const report = compareBundles(before, after);
  assert.deepEqual(report.addedSeries, ['new']);
  assert.deepEqual(report.removedSeries, ['old']);
  assert.deepEqual(report.series, [
    { id: 'price_m2-flat2', changedAreas: 0, addedPeriods: ['2025'], removedPeriods: ['2023'] },
  ]);
});

test('areas that are new in the geometry count as changed', () => {
  const before: Bundle = { ...bundle(series('s', ['2024'])), areas: AREAS.slice(0, 19) };
  before.series[0] = {
    ...before.series[0]!,
    values: before.series[0]!.values.slice(0, 19),
    states: before.series[0]!.states.slice(0, 19),
  };
  const report = compareBundles(before, bundle(series('s', ['2024'])));
  assert.equal(report.series[0]?.changedAreas, 1);
});

test('release names: tag, bundle file and asset URL', () => {
  const sha = '1a2b3c4d' + 'e'.repeat(56);
  assert.equal(releaseTag(new Date('2026-12-13T23:30:00Z'), sha), 'stats-2026-12-13-1a2b3c4d');
  assert.match(releaseTag(new Date(), sha), /^stats-\d{4}-\d{2}-\d{2}-1a2b3c4d$/);
  assert.equal(bundleFileName(sha), 'stats.1a2b3c4d.json.gz');
  assert.equal(
    releaseAssetUrl('o/r', 'stats-2026-12-13-1a2b3c4d', '13mu.px'),
    'https://github.com/o/r/releases/download/stats-2026-12-13-1a2b3c4d/13mu.px',
  );
});

test('the gh command creates the tag with every file, the title and the checksum', () => {
  const command = releaseCommand({
    repo: 'o/r',
    tag: 'stats-2026-12-13-1a2b3c4d',
    paths: ['.cache/stats/t/stats.1a2b3c4d.json.gz', '.cache/stats/t/13mu.px'],
    tables: ['13mu', '12ey'],
    bundleSha256: 'f'.repeat(64),
  });
  assert.equal(
    command,
    'gh release create stats-2026-12-13-1a2b3c4d ".cache/stats/t/stats.1a2b3c4d.json.gz" ".cache/stats/t/13mu.px"' +
      ' --repo o/r --title "Statistics 2026-12-13"' +
      ` --notes "Statistics Finland tables 13mu, 12ey, CC BY 4.0. Normalised bundle and the source files as downloaded. Bundle SHA-256 ${'f'.repeat(64)}."`,
  );
});

test('Revised preliminary quarter: every area of the revised price area counts as changed', () => {
  const before = zoneFixtures();
  const after = zoneFixtures();
  // Statistics Finland revises Helsinki 2's preliminary 2026Q3 two-room price; its areas are
  // 00130 and 00140 in the test geometry.
  const flat2 = after.find((s) => s.id === 'price_m2_q-flat2')!;
  const A = TEST_AREAS.length;
  for (const code of ['00130', '00140']) flat2.values[2 * A + TEST_AREAS.indexOf(code)] = 6150;
  const report = compareBundles(
    { vintage: 2026, areas: TEST_AREAS, series: before },
    { vintage: 2026, areas: TEST_AREAS, series: after },
  );
  assert.deepEqual(
    report.series.map((c) => `${c.id} ${c.changedAreas}`),
    [
      'price_m2_q-studio 0',
      'price_m2_q-flat2 2',
      'price_m2_q-studio-region 0',
      'price_m2_q-flat2-region 0',
    ],
  );
});

test('a revised region value counts one changed region in the context series', () => {
  const before = zoneFixtures();
  const after = zoneFixtures();
  after.find((s) => s.id === 'price_m2_q-flat2-region')!.values[2] = 4300;
  const report = compareBundles(
    { vintage: 2026, areas: TEST_AREAS, series: before },
    { vintage: 2026, areas: TEST_AREAS, series: after },
  );
  assert.equal(report.series.find((c) => c.id === 'price_m2_q-flat2-region')?.changedAreas, 1);
  assert.equal(report.series.find((c) => c.id === 'price_m2_q-flat2')?.changedAreas, 0);
});

test('Series added to an existing release: zone and context series are added, yearly ones compared', () => {
  const yearly = selectFixtures().series;
  const report = compareBundles(
    { vintage: 2026, areas: TEST_AREAS, series: yearly },
    { vintage: 2026, areas: TEST_AREAS, series: [...selectFixtures().series, ...zoneFixtures()] },
  );
  assert.equal(report.first, false);
  assert.deepEqual(report.addedSeries, [
    'price_m2_q-studio',
    'price_m2_q-flat2',
    'price_m2_q-studio-region',
    'price_m2_q-flat2-region',
  ]);
  assert.deepEqual(
    report.series.map((c) => `${c.id} ${c.changedAreas}`),
    yearly.map((s) => `${s.id} 0`),
  );
});

test('Municipality series are compared by municipality, apart from the postal series', () => {
  const postal = series('population', ['2024']);
  const withKunta = (municipalSeries: SeriesData[]): Bundle => ({
    ...bundle(postal),
    municipalities: MUNICIPALITIES,
    municipalSeries,
  });
  const before = kuntaFixtures();
  const first = compareBundles(bundle(postal), withKunta(before));
  assert.deepEqual(first.addedSeries, ['population (kunta)', 'crimes (kunta)']);
  assert.deepEqual(
    first.series.map((s) => s.id),
    ['population'],
  );

  const after = kuntaFixtures();
  after[1]!.values[1] = 9200; // Jyväskylä 2024 crimes revised
  const report = compareBundles(withKunta(before), withKunta(after));
  assert.deepEqual(report.series, [
    { id: 'population', changedAreas: 0, addedPeriods: [], removedPeriods: [] },
    { id: 'population (kunta)', changedAreas: 0, addedPeriods: [], removedPeriods: [] },
    { id: 'crimes (kunta)', changedAreas: 1, addedPeriods: [], removedPeriods: [] },
  ]);
  assert.deepEqual(compareBundles(undefined, withKunta(after)).addedSeries, [
    'population',
    'population (kunta)',
    'crimes (kunta)',
  ]);
});
