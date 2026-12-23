import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';

import { parseBundle } from '../normalise/bundle.ts';
import { fakeFetch, type FetchCall } from '../test-fetch.ts';
import {
  BUILDINGS_LOCK,
  type BuildingsLock,
  lockSeriesProblems,
  parseBuildingsLock,
} from './lock.ts';
import { PERMIT_FILTER } from './permits.ts';
import { run, type BuildingsResultFile, type RunOptions, seriesCoverage } from './run.ts';
import { buildingSeries } from './series.ts';

const fixture = (name: string): Buffer =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url));

const GEOMETRY_URL = 'https://release.test/geometry-2026/pno_2026.test.geojson.gz';
const PACKAGE_URL = 'https://ryhti.test/www/open_building.csv.gz';
const PERMIT_URL = 'https://ryhti.test/collections/open_permit_building/items';
const GEOMETRY = gzipSync(fixture('areas-jyvaskyla.geojson'));
const PACKAGE = gzipSync(fixture('buildings.csv'));
const LAST_MODIFIED = 'Tue, 22 Dec 2026 05:01:39 GMT';

const AREAS_CSV = [
  'postal_code,name_fi,name_sv,municipality_code,municipality_fi',
  '40100,Jyväskylä Keskus,Jyväskylä Keskus,179,Jyväskylä',
  '40520,Kuokkala-Ristikivi,Kuokkala-Ristikivi,179,Jyväskylä',
  '40700,Mäki-Matti,Mäki-Matti,179,Jyväskylä',
  '40720,Nisula,Nisula,179,Jyväskylä',
  '',
].join('\n');

let root = '';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'buildings-run-'));
  mkdirSync(join(root, 'data'));
  writeFileSync(join(root, 'data', 'areas.csv'), AREAS_CSV);
  writeFileSync(
    join(root, 'data', 'geometry.lock.json'),
    JSON.stringify({
      vintage: 2026,
      layer: 'postialue:pno_2026',
      url: GEOMETRY_URL,
      sha256: createHash('sha256').update(GEOMETRY).digest('hex'),
      bytes: GEOMETRY.byteLength,
    }),
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function ryhti(lastModified: string | null = LAST_MODIFIED) {
  return fakeFetch((call: FetchCall) => {
    if (call.url === GEOMETRY_URL) return new Response(GEOMETRY);
    if (call.url === PACKAGE_URL) {
      const headers: Record<string, string> = { 'content-length': String(PACKAGE.byteLength) };
      if (lastModified !== null) headers['last-modified'] = lastModified;
      return new Response(PACKAGE, { headers });
    }
    if (call.url.startsWith(PERMIT_URL)) {
      return new Response(
        fixture(call.url.includes('startIndex=') ? 'permits-page2.json' : 'permits-page1.json'),
      );
    }
    return new Response('not found', { status: 404 });
  });
}

/** The fixtures hold 9 buildings, far from the national total and coverage the real checks need. */
const noChecks = (): string[] => [];

function options(doFetch: typeof fetch, extra: Partial<RunOptions> = {}): RunOptions {
  return {
    root,
    repo: 'owner/investmap',
    work: join(root, '.cache', 'buildings', 'work'),
    fetch: doFetch,
    packageUrl: PACKAGE_URL,
    permitUrl: PERMIT_URL,
    permitPageSize: 2,
    check: noChecks,
    now: () => new Date('2026-12-23T03:00:00Z'),
    log: () => {},
    ...extra,
  };
}

const released = (
  file: BuildingsResultFile,
): Extract<BuildingsResultFile, { status: 'released' }> => {
  if (file.status !== 'released') assert.fail(`expected a release, got ${file.status}`);
  return file;
};

test('a first run writes the release files, the lock file and the result', async () => {
  const resultFile = join(root, 'out', 'result.json');
  const file = released(await run(options(ryhti().fetch, { resultFile })));

  assert.match(file.tag, /^buildings-2026-12-23-[0-9a-f]{8}$/);
  assert.equal(file.title, 'Buildings 2026-12-23');
  assert.equal(file.releaseDir, `.cache/buildings/${file.tag}`);
  assert.deepEqual(file.files, [
    `buildings.${file.tag.slice(-8)}.json.gz`,
    'permits.geojson.gz',
    'summary.json',
  ]);
  assert.match(file.notes, /Ryhti.*Finnish Environment Institute.*2026-12-22.*CC BY 4\.0/);
  assert.match(file.report, /Counted: 9 residential buildings in use/);
  assert.match(file.report, /gh release create buildings-2026-12-23-/);
  assert.match(file.report, /--repo owner\/investmap --title "Buildings 2026-12-23"/);
  assert.deepEqual(JSON.parse(readFileSync(resultFile, 'utf8')), file);
  assert.deepEqual(
    file.coverage.map((c) => c.id),
    buildingSeries(2026).map((s) => s.id),
  );
  assert.deepEqual(file.coverage[4], {
    id: 'dwellings_completed',
    period: '2025',
    areas: 4,
    change: null,
  });
  assert.equal(file.unplacedPercent, 1.05);

  const lock = parseBuildingsLock(
    JSON.parse(readFileSync(join(root, BUILDINGS_LOCK), 'utf8')),
    'lock',
  );
  assert.equal(lock.tag, file.tag);
  assert.deepEqual(lock.package, {
    url: PACKAGE_URL,
    lastModified: LAST_MODIFIED,
    bytes: PACKAGE.byteLength,
    sha256: createHash('sha256').update(PACKAGE).digest('hex'),
  });
  assert.deepEqual(lock.permits, { url: PERMIT_URL, filter: PERMIT_FILTER, features: 4 });
  assert.equal(lock.vintage, 2026);
  assert.deepEqual(
    lockSeriesProblems(
      lock,
      buildingSeries(2026).map((s) => s.id),
    ),
    [],
  );
  for (const asset of lock.assets) {
    const bytes = readFileSync(join(root, file.releaseDir, asset.name));
    assert.equal(asset.bytes, bytes.byteLength, asset.name);
    assert.equal(asset.sha256, createHash('sha256').update(bytes).digest('hex'), asset.name);
    assert.equal(
      asset.url,
      `https://github.com/owner/investmap/releases/download/${file.tag}/${asset.name}`,
    );
  }

  const bundle = parseBundle(
    gunzipSync(readFileSync(join(root, file.releaseDir, file.files[0] ?? ''))).toString('utf8'),
  );
  assert.deepEqual(bundle.areas, ['40100', '40520', '40700', '40720']);
  assert.deepEqual(
    bundle.series.map((s) => s.table),
    Array(8).fill('ryhti'),
  );

  const permits = JSON.parse(
    gunzipSync(readFileSync(join(root, file.releaseDir, 'permits.geojson.gz'))).toString('utf8'),
  ) as {
    features: { geometry: { coordinates: number[] }; properties: Record<string, unknown> }[];
  };
  assert.equal(permits.features.length, 4);
  assert.deepEqual(permits.features[0]?.geometry.coordinates, [24.60037, 60.16773999]);
  assert.equal(permits.features[0]?.properties.permit, '302412177H');
  assert.equal(permits.features[0]?.properties.area, null);

  const summary = JSON.parse(
    readFileSync(join(root, file.releaseDir, 'summary.json'), 'utf8'),
  ) as Record<string, unknown>;
  assert.deepEqual(summary.package, { ...lock.package, date: '2026-12-22' });
  assert.equal(summary.buildings, 9);
  assert.equal(summary.unplacedPermits, 2);
});

test('a rerun with the same series writes nothing, even for a newer package', async () => {
  released(await run(options(ryhti().fetch)));
  const lockBefore = readFileSync(join(root, BUILDINGS_LOCK), 'utf8');
  const dirsBefore = readdirSync(join(root, '.cache', 'buildings')).sort();

  const resultFile = join(root, 'out', 'result.json');
  const file = await run(
    options(ryhti('Wed, 23 Dec 2026 05:00:00 GMT').fetch, {
      resultFile,
      now: () => new Date('2026-12-24T03:00:00Z'),
    }),
  );
  assert.equal(file.status, 'unchanged');
  assert.match(
    file.report,
    /No series changed since buildings-2026-12-23-[0-9a-f]{8}: nothing was written\./,
  );
  assert.match(file.report, /building_year_median 2026: \d+ \(unchanged\)/);
  assert.equal(readFileSync(join(root, BUILDINGS_LOCK), 'utf8'), lockBefore);
  assert.deepEqual(readdirSync(join(root, '.cache', 'buildings')).sort(), dirsBefore);
  assert.deepEqual(JSON.parse(readFileSync(resultFile, 'utf8')), file);
});

test('failed checks write nothing and list the problems after the report', async () => {
  await assert.rejects(
    run({
      ...options(ryhti().fetch),
      check: undefined,
      resultFile: join(root, 'out', 'result.json'),
    }),
    /Counted: 9 residential buildings[\s\S]*failed its checks; nothing was written\.[\s\S]*- .*dwellings/,
  );
  assert.equal(existsSync(join(root, BUILDINGS_LOCK)), false);
  assert.equal(existsSync(join(root, 'out', 'result.json')), false);
  assert.deepEqual(readdirSync(join(root, '.cache', 'buildings')), ['work']);
});

test('a package without Last-Modified fails, since it dates the figures', async () => {
  await assert.rejects(
    run(options(ryhti(null).fetch)),
    /open_building\.csv\.gz: no Last-Modified header/,
  );
});

test('coverage changes are counted against the locked release', () => {
  const summary = (id: string, latestOk: number) => ({
    id,
    periods: ['2026', '2026'] as [string, string],
    latestOk,
    sha256: 'f'.repeat(64),
  });
  const previous = { series: [summary('a', 10), summary('b', 5)] } as BuildingsLock;
  assert.deepEqual(seriesCoverage([summary('a', 8), summary('c', 3)], previous), [
    { id: 'a', period: '2026', areas: 8, change: -2 },
    { id: 'c', period: '2026', areas: 3, change: null },
  ]);
});
