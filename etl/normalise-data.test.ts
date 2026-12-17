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
import { AREAS, fixtureText, TEST_CATALOGUE, ZONE_CATALOGUE } from './normalise/test-fixtures.ts';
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

const ZONE_URL = 'https://pxdata.stat.fi/database/StatFin/ashi/15is.px';
const CLASSIFICATIONS = {
  alue_43_20260625: 'classification-sample.json',
  'kunta_1_20260101#maakunta_1_20260101': 'correspondence-sample.json',
} as const;

/** Add the zone table and its classifications to a project's fetch cache. */
function addZones(root: string, edit: (id: string, text: string) => string = (_, t) => t): void {
  const sources = JSON.parse(
    readFileSync(join(root, '.cache', 'statfin', 'sources.json'), 'utf8'),
  ) as SourceEntry[];
  const zone = cache(root, ZONE_URL, fixtureText('zone-sample.px'), '2026-12-16T10:00:02Z', '15is');
  const classifications = Object.entries(CLASSIFICATIONS).map(([id, name]): SourceEntry => {
    const text = edit(
      id,
      readFileSync(join(import.meta.dirname, 'normalise', 'fixtures', name), 'utf8'),
    );
    const dir = join(root, '.cache', 'statfin', 'classifications');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id.replace('#', '-')}.json`), text);
    return {
      table: id,
      kind: 'classification',
      url: `https://api.stat.fi/classificationservice/open/api/classifications/v2/x/${id}`,
      bytes: Buffer.byteLength(text),
      sha256: sha(text),
      fetchedAt: '2026-12-16T10:00:03.000Z',
    };
  });
  writeSources(root, [...sources, zone, ...classifications]);
}

describe('etl:normalise', () => {
  test('Release contents: zone series, the zone table and the classifications', async () => {
    const root = project();
    addZones(root);
    const result = await normalise({ ...options(root), catalogue: ZONE_CATALOGUE });
    assert.equal(result.status, 'released');
    if (result.status !== 'released') return;
    const bundleFile = `stats.${result.lock.contentSha256.slice(0, 8)}.json.gz`;
    assert.deepEqual(readdirSync(result.releaseDir).sort(), [
      '12ey_ja2026.px',
      '13mu.px',
      '15is.px',
      'alue_43_20260625.json',
      'kunta_1_20260101-maakunta_1_20260101.json',
      bundleFile,
    ]);
    assert.equal(
      readFileSync(join(result.releaseDir, 'alue_43_20260625.json'), 'utf8'),
      readFileSync(
        join(import.meta.dirname, 'normalise', 'fixtures', 'classification-sample.json'),
        'utf8',
      ),
    );
    assert.deepEqual(
      result.lock.sources.map((s) => `${s.table} ${s.kind ?? 'table'} ${s.file}`),
      [
        '13mu table 13mu.px',
        '12ey table 12ey_ja2026.px',
        '15is table 15is.px',
        'alue_43_20260625 classification alue_43_20260625.json',
        'kunta_1_20260101#maakunta_1_20260101 classification kunta_1_20260101-maakunta_1_20260101.json',
      ],
    );
    assert.deepEqual(
      result.lock.series.slice(5).map((s) => `${s.id} ${s.periods.join('–')} ${s.latestOk}`),
      [
        'price_m2_q-studio 2026Q1–2026Q3 4',
        'price_m2_q-flat2 2026Q1–2026Q3 4',
        'price_m2_q-studio-region 2026Q1–2026Q3 1',
        'price_m2_q-flat2-region 2026Q1–2026Q3 1',
      ],
    );
    for (const file of [
      '15is.px',
      'alue_43_20260625.json',
      'kunta_1_20260101-maakunta_1_20260101.json',
    ]) {
      assert.ok(result.command.includes(`/${file}"`), file);
    }
    assert.match(
      result.command,
      /tables 13mu, 12ey, 15is and classifications alue_43_20260625, kunta_1_20260101#maakunta_1_20260101,/,
    );
    const text = result.lines.join('\n');
    assert.match(text, /price_m2_q-flat2 +2026Q1–2026Q3 +2026Q3: +4 \(4–4\) +preliminary 2026Q3/);
    assert.match(text, /Area assignment 15is: 4 by price area, 0 by city, 0 without an area/);
    assert.match(
      text,
      /acknowledged: 15is 02290, listed but not in the geometry – merged into 02210/,
    );
  });

  test('a failing area assignment writes nothing and names the problem', async () => {
    const root = project();
    addZones(root, (id, text) =>
      id === 'alue_43_20260625'
        ? text.replace('"00130, 00140, 02290"', '"00120, 00130, 00140, 02290"')
        : text,
    );
    await assert.rejects(
      normalise({ ...options(root), catalogue: ZONE_CATALOGUE }),
      /normalisation failed; nothing was written\. 1 problems:\n- 15is: postal code 00120 is in both 091-1 Helsinki 1 and 091-2 Helsinki 2/,
    );
    assert.ok(!existsSync(join(root, 'data', 'stats.lock.json')));
    assert.ok(!existsSync(join(root, '.cache', 'stats')));
  });

  test('a zone table without its classification in the fetch cache says to run etl:fetch', async () => {
    const root = project();
    addZones(root);
    const path = join(root, '.cache', 'statfin', 'sources.json');
    const sources = (JSON.parse(readFileSync(path, 'utf8')) as SourceEntry[]).filter(
      (s) => s.table !== 'alue_43_20260625',
    );
    writeSources(root, sources);
    await assert.rejects(
      normalise({ ...options(root), catalogue: ZONE_CATALOGUE }),
      /alue_43_20260625: no classification entry in \.cache\/statfin\/sources\.json; run npm run etl:fetch/,
    );
  });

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

  test('Result file after a change: tag, release directory, files, lock path and report', async () => {
    const root = project();
    const resultPath = join(root, 'result.json');
    const result = await normalise({ ...options(root), resultFile: resultPath });
    assert.ok(result.status === 'released');
    const file = JSON.parse(readFileSync(resultPath, 'utf8')) as Record<string, unknown>;
    const tag = result.lock.tag;
    assert.deepEqual(file, {
      status: 'released',
      tag,
      releaseDir: join('.cache', 'stats', tag),
      files: [
        `stats.${result.lock.contentSha256.slice(0, 8)}.json.gz`,
        '13mu.px',
        '12ey_ja2026.px',
      ],
      lockPath: join('data', 'stats.lock.json'),
      title: 'Statistics 2026-12-13',
      notes:
        'Statistics Finland tables 13mu, 12ey, CC BY 4.0. Normalised bundle and the source files ' +
        `as downloaded. Bundle SHA-256 ${result.lock.sha256}.`,
      report: result.lines.join('\n'),
    });
    assert.ok(result.command.includes(`--notes "${String(file['notes'])}"`));
    assert.ok(!existsSync(`${resultPath}.part`));
  });

  test('Result file without change: unchanged and the current release tag', async () => {
    const root = project();
    const first = await normalise(options(root));
    assert.ok(first.status === 'released');
    // A directory that does not exist yet, like .cache/stats on a fresh runner.
    const resultPath = join(root, 'out', 'stats', 'result.json');
    const second = await normalise({ ...options(root), resultFile: resultPath });
    assert.equal(second.status, 'unchanged');
    assert.deepEqual(JSON.parse(readFileSync(resultPath, 'utf8')), {
      status: 'unchanged',
      tag: first.lock.tag,
      report: second.lines.join('\n'),
    });
  });

  test('a failed run writes no result file', async () => {
    const root = project(fixtureText('prices-sample.px').replace('"00100"', '"0010"'));
    const resultPath = join(root, 'result.json');
    await assert.rejects(normalise({ ...options(root), resultFile: resultPath }));
    assert.ok(!existsSync(resultPath));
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
