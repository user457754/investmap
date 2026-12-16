import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { formatAreasCsv } from './geometry/areas-csv.ts';
import type { AreaRecord } from './geometry/validate.ts';
import { parseLock } from './normalise/lock.ts';
import { AREAS, fixtureText, TEST_CATALOGUE } from './normalise/test-fixtures.ts';
import { normalise, type NormaliseOptions } from './normalise-data.ts';
import type { SourceEntry } from './statfin/download.ts';

const sha = (bytes: Uint8Array | string): string =>
  createHash('sha256').update(bytes).digest('hex');

const PRICE_URL = 'https://pxdata.stat.fi/database/StatFin/ashi/13mu.px';
const PAAVO_URL =
  'https://pxdata.stat.fi/database/Postinumeroalueittainen_avoin_tieto/2026/12ey_ja2026.px';

const base = mkdtempSync(join(tmpdir(), 'investmap-normalise-'));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

/** Write a cached table and its source entry, as `etl:fetch` leaves them. */
function cache(
  root: string,
  url: string,
  text: string,
  fetchedAt: string,
  table = url.includes('12ey') ? '12ey' : '13mu',
): SourceEntry {
  const path = join(
    root,
    '.cache',
    'statfin',
    ...new URL(url).pathname.slice('/database/'.length).split('/'),
  );
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
  const entry: SourceEntry = {
    table,
    url,
    updated: '2026-07-01T17:44:10',
    bytes: Buffer.byteLength(text),
    sha256: sha(text),
    fetchedAt,
  };
  if (entry.table === '12ey') entry.publicationYear = 2026;
  return entry;
}

function writeSources(root: string, entries: SourceEntry[]): void {
  writeFileSync(join(root, '.cache', 'statfin', 'sources.json'), JSON.stringify(entries));
}

/** A project root with the test geometry and both fixture tables in the fetch cache. */
function project(priceText = fixtureText('prices-sample.px')): string {
  const root = join(base, `p${n++}`);
  mkdirSync(join(root, 'data'), { recursive: true });
  const records = AREAS.map((code): AreaRecord => ({
    code: code as AreaRecord['code'],
    nameFi: code,
    nameSv: code,
    municipalityCode: '091',
    municipalityFi: 'Helsinki',
  }));
  writeFileSync(join(root, 'data', 'areas.csv'), formatAreasCsv(records));
  writeFileSync(join(root, 'data', 'geometry.lock.json'), JSON.stringify({ vintage: 2026 }));
  writeSources(root, [
    cache(root, PRICE_URL, priceText, '2026-12-13T10:00:00.000Z'),
    cache(root, PAAVO_URL, fixtureText('paavo-sample.px'), '2026-12-13T10:00:01.000Z'),
  ]);
  return root;
}

/** Serves published release assets; any other request is a test failure. */
function releases(published: Map<string, Uint8Array>): typeof fetch {
  return (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    assert.ok(
      url.startsWith('https://github.com/o/r/releases/download/'),
      `unexpected request ${url}`,
    );
    const body = published.get(url);
    return Promise.resolve(
      body ? new Response(new Uint8Array(body)) : new Response('', { status: 404 }),
    );
  };
}

function options(
  root: string,
  published = new Map<string, Uint8Array>(),
  date = '2026-12-13T12:00:00Z',
): NormaliseOptions {
  return {
    root,
    repo: 'o/r',
    now: () => new Date(date),
    fetch: releases(published),
    catalogue: TEST_CATALOGUE,
  };
}

/** Publish every file of a release, as the printed gh command would. */
function publish(dir: string, tag: string, published: Map<string, Uint8Array>): void {
  for (const file of readdirSync(dir)) {
    published.set(
      `https://github.com/o/r/releases/download/${tag}/${file}`,
      readFileSync(join(dir, file)),
    );
  }
}

describe('etl:normalise', () => {
  test('New data (first release): release files, lock file and the gh command', async () => {
    const root = project();
    const result = await normalise(options(root));
    assert.equal(result.status, 'released');
    if (result.status !== 'released') return;

    const tag = result.lock.tag;
    assert.match(tag, /^stats-2026-12-13-[0-9a-f]{8}$/);
    const bundleFile = `stats.${result.lock.contentSha256.slice(0, 8)}.json.gz`;
    assert.deepEqual(readdirSync(result.releaseDir).sort(), [
      '12ey_ja2026.px',
      '13mu.px',
      bundleFile,
    ]);
    // Release contents: the bundle's checksum, and the source tables byte-identical to the cache.
    assert.equal(sha(readFileSync(join(result.releaseDir, bundleFile))), result.lock.sha256);
    assert.equal(
      readFileSync(join(result.releaseDir, '13mu.px'), 'utf8'),
      fixtureText('prices-sample.px'),
    );

    const lock = parseLock(
      JSON.parse(readFileSync(join(root, 'data', 'stats.lock.json'), 'utf8')),
      'lock',
    );
    assert.deepEqual(lock, result.lock);
    assert.equal(lock.url, `https://github.com/o/r/releases/download/${tag}/${bundleFile}`);
    assert.deepEqual(
      lock.sources.map((s) => `${s.table} ${s.file} ${s.releaseUrl.endsWith(`/${tag}/${s.file}`)}`),
      ['13mu 13mu.px true', '12ey 12ey_ja2026.px true'],
    );

    for (const file of ['13mu.px', '12ey_ja2026.px', bundleFile]) {
      assert.ok(result.command.includes(`/${tag}/${file}"`), file);
    }
    assert.ok(result.command.startsWith(`gh release create ${tag} `));
    const text = result.lines.join('\n');
    assert.match(text, /First release: 5 series added\./);
    assert.match(text, /price_m2-flat2 +2023–2025 +2025: +3 \(3–4\)/);
    assert.match(text, /Excluded rows: 12ey SSS/);
    assert.match(
      text,
      /Not a current area: 13mu 99999, latest data 2025 – acknowledged: test code/,
    );
  });

  test('a fetched table that no series uses yet is still part of the release', async () => {
    const root = project();
    const rents = cache(
      root,
      'https://pxdata.stat.fi/database/StatFin/asvu/15fa.px',
      'rents placeholder',
      '2026-12-13T10:00:02.000Z',
      '15fa',
    );
    const sources = JSON.parse(
      readFileSync(join(root, '.cache', 'statfin', 'sources.json'), 'utf8'),
    ) as SourceEntry[];
    writeSources(root, [...sources, rents]);
    const result = await normalise(options(root));
    assert.ok(result.status === 'released');
    assert.equal(readFileSync(join(result.releaseDir, '15fa.px'), 'utf8'), 'rents placeholder');
    assert.deepEqual(
      result.lock.sources.map((s) => s.table),
      ['13mu', '12ey', '15fa'],
    );
    assert.ok(result.command.includes('/15fa.px"'));
  });

  test('Monthly run without new data: nothing is written and nothing is downloaded', async () => {
    const root = project();
    const first = await normalise(options(root));
    assert.equal(first.status, 'released');
    const lockBefore = readFileSync(join(root, 'data', 'stats.lock.json'), 'utf8');
    rmSync(join(root, '.cache', 'stats'), { recursive: true });

    const second = await normalise(options(root, new Map(), '2027-01-13T12:00:00Z'));
    assert.equal(second.status, 'unchanged');
    assert.match(
      second.lines.at(-1) ?? '',
      /^No change since stats-2026-12-13-[0-9a-f]{8}: nothing was written\.$/,
    );
    assert.equal(readFileSync(join(root, 'data', 'stats.lock.json'), 'utf8'), lockBefore);
    assert.ok(!existsSync(join(root, '.cache', 'stats')));
  });

  test('revised data: a new release, the change report, unchanged sources keep their fetch time', async () => {
    const root = project();
    const published = new Map<string, Uint8Array>();
    const first = await normalise(options(root, published));
    assert.ok(first.status === 'released');
    publish(first.releaseDir, first.lock.tag, published);
    rmSync(join(root, '.cache', 'stats'), { recursive: true });

    // Statistics Finland revises the 2024 studio price of 00100 (5100 -> 5150).
    const revised = fixtureText('prices-sample.px').replace('5100 11', '5150 11');
    const price = cache(root, PRICE_URL, revised, '2027-01-13T10:00:00.000Z');
    const paavo = cache(
      root,
      PAAVO_URL,
      fixtureText('paavo-sample.px'),
      '2027-01-13T10:00:01.000Z',
    );
    writeSources(root, [price, paavo]);

    const second = await normalise(options(root, published, '2027-01-13T12:00:00Z'));
    assert.ok(second.status === 'released');
    assert.notEqual(second.lock.tag, first.lock.tag);
    const text = second.lines.join('\n');
    assert.match(text, new RegExp(`Compared with ${first.lock.tag}:`));
    assert.match(text, /price_m2-studio .* 1 areas changed/);
    assert.match(text, /population .* 0 areas changed/);
    assert.match(text, /1 of 5 series changed/);
    assert.equal(second.lock.sources[0]?.fetchedAt, '2027-01-13T10:00:00.000Z');
    assert.equal(second.lock.sources[1]?.fetchedAt, '2026-12-13T10:00:01.000Z', 'unchanged 12ey');
    const changedSeries = second.lock.series.filter(
      (s, i) => s.sha256 !== first.lock.series[i]?.sha256,
    );
    assert.deepEqual(
      changedSeries.map((s) => s.id),
      ['price_m2-studio'],
    );
  });

  test('a current release that does not match its lock stops the run', async () => {
    const root = project();
    const published = new Map<string, Uint8Array>();
    const first = await normalise(options(root, published));
    assert.ok(first.status === 'released');
    publish(first.releaseDir, first.lock.tag, published);
    published.set(first.lock.url, new TextEncoder().encode('tampered'));
    rmSync(join(root, '.cache', 'stats'), { recursive: true });
    writeSources(root, [
      cache(root, PRICE_URL, fixtureText('prices-sample.px').replace('5100 11', '5150 11'), 'x'),
      cache(root, PAAVO_URL, fixtureText('paavo-sample.px'), 'y'),
    ]);
    await assert.rejects(
      normalise(options(root, published)),
      /statistics bundle does not match the lock file/,
    );
  });

  test('Stale cache: the table is named and nothing is written', async () => {
    const root = project();
    writeFileSync(join(root, '.cache', 'statfin', 'StatFin', 'ashi', '13mu.px'), 'changed');
    await assert.rejects(
      normalise(options(root)),
      /^Error: 13mu: cached file \.cache\/statfin\/StatFin\/ashi\/13mu\.px does not match the SHA-256 of its source entry/,
    );
    assert.ok(!existsSync(join(root, 'data', 'stats.lock.json')));
    assert.ok(!existsSync(join(root, '.cache', 'stats')));
  });

  test('a failed check writes nothing and lists every problem', async () => {
    const root = project(fixtureText('prices-sample.px').replace('5200 12', '25000 12'));
    await assert.rejects(normalise(options(root)), (e: Error) => {
      assert.match(e.message, /^normalisation failed; nothing was written\. 1 problems:/);
      assert.match(e.message, /- price_m2-studio 00100 2025: value 25000 outside 100–20000/);
      return true;
    });
    assert.ok(!existsSync(join(root, 'data', 'stats.lock.json')));
    assert.ok(!existsSync(join(root, '.cache', 'stats')));
  });

  test('a missing fetch cache says to run etl:fetch', async () => {
    const root = project();
    rmSync(join(root, '.cache', 'statfin', 'sources.json'));
    await assert.rejects(
      normalise(options(root)),
      /sources\.json not found: run npm run etl:fetch first/,
    );
  });
});
