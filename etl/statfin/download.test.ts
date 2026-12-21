import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { fakeFetch, hangingFetch, instantSleep } from '../test-fetch.ts';
import type { Discovered } from './discover.ts';
import { cachePath, download } from './download.ts';
import { TABLES } from './tables.ts';

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'statfin-download-'));
  dirs.push(d);
  return d;
}

/** All files under `dir`, relative, sorted. */
function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(dir.length + 1))
    .sort();
}

const table13mu = TABLES.find((t) => t.id === '13mu');
const table12ey = TABLES.find((t) => t.id === '12ey');
const FOUND_13MU: Discovered = {
  table: table13mu ?? assert.fail(),
  folder: 'ashi',
  file: '13mu.px',
  url: 'https://pxdata.stat.fi/database/StatFin/ashi/13mu.px',
  updated: '2026-07-01T17:44:10',
};
const FOUND_12EY: Discovered = {
  table: table12ey ?? assert.fail(),
  folder: '2026',
  file: '12ey_ja2026.px',
  url: 'https://pxdata.stat.fi/database/Postinumeroalueittainen_avoin_tieto/2026/12ey_ja2026.px',
  updated: '2026-11-03T14:49:44',
  publicationYear: 2026,
};
const PX = 'CODEPAGE="utf-8";\nSTUB="A";\nVALUES("A")="x";\nDATA=\n1;\n';
const NOW = new Date('2026-12-13T10:00:00Z');

function options(fetch: typeof globalThis.fetch, cacheDir: string) {
  const { sleep, slept } = instantSleep();
  return { opts: { fetch, cacheDir, now: () => NOW, sleep, timeoutMs: 20 }, slept };
}

describe('download', () => {
  test('Successful download: the file is stored and the source entry is complete', async () => {
    const dir = tempDir();
    const { fetch, calls } = fakeFetch(() => new Response(PX));
    const { source, path, body } = await download(FOUND_13MU, options(fetch, dir).opts);
    assert.equal(path, join(dir, 'StatFin', 'ashi', '13mu.px'));
    assert.equal(readFileSync(path, 'utf8'), PX);
    assert.deepEqual(body, new TextEncoder().encode(PX));
    assert.deepEqual(source, {
      table: '13mu',
      url: 'https://pxdata.stat.fi/database/StatFin/ashi/13mu.px',
      updated: '2026-07-01T17:44:10',
      bytes: Buffer.byteLength(PX),
      sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
      fetchedAt: '2026-12-13T10:00:00.000Z',
    });
    assert.deepEqual(files(dir), ['StatFin/ashi/13mu.px']);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.headers.get('user-agent'), USER_AGENT);
    assert.equal(calls[0]?.headers.get('authorization'), null);
  });

  test('a Paavo source entry records the publication year', async () => {
    const dir = tempDir();
    const { fetch } = fakeFetch(() => new Response(PX));
    const { source, path } = await download(FOUND_12EY, options(fetch, dir).opts);
    assert.equal(source.publicationYear, 2026);
    assert.equal(path, cachePath(dir, FOUND_12EY));
    assert.ok(path.endsWith(join('Postinumeroalueittainen_avoin_tieto', '2026', '12ey_ja2026.px')));
  });

  test('Failed download: 500 twice fails, names the table and status, keeps no file', async () => {
    const dir = tempDir();
    const { fetch, calls } = fakeFetch(() => new Response('oops', { status: 500 }));
    const { opts, slept } = options(fetch, dir);
    await assert.rejects(
      download(FOUND_13MU, opts),
      /^Error: 13mu: download failed: HTTP 500 .*after one retry/,
    );
    assert.equal(calls.length, 2);
    assert.deepEqual(slept, [2000]);
    assert.deepEqual(files(dir), []);
  });

  test('Failed download: a timeout fails after the retry, keeps no file', async () => {
    const dir = tempDir();
    const { fetch, calls } = hangingFetch();
    await assert.rejects(
      download(FOUND_13MU, options(fetch, dir).opts),
      /13mu: .*timeout .*after one retry/,
    );
    assert.equal(calls.length, 2);
    assert.deepEqual(files(dir), []);
  });

  test('a network error is retried', async () => {
    const dir = tempDir();
    const { fetch, calls } = fakeFetch((_call, n) => {
      if (n === 1) throw new TypeError('fetch failed');
      return new Response(PX);
    });
    const { source } = await download(FOUND_13MU, options(fetch, dir).opts);
    assert.equal(source.table, '13mu');
    assert.equal(calls.length, 2);
  });

  test('a 404 is not retried', async () => {
    const dir = tempDir();
    const { fetch, calls } = fakeFetch(() => new Response('', { status: 404 }));
    const { opts, slept } = options(fetch, dir);
    await assert.rejects(download(FOUND_13MU, opts), /13mu: download failed: HTTP 404/);
    assert.equal(calls.length, 1);
    assert.deepEqual(slept, []);
    assert.deepEqual(files(dir), []);
  });

  test('a 500 then a 200 succeeds', async () => {
    const dir = tempDir();
    const { fetch, calls } = fakeFetch((_call, n) =>
      n === 1 ? new Response('', { status: 503 }) : new Response(PX),
    );
    const { source } = await download(FOUND_13MU, options(fetch, dir).opts);
    assert.equal(source.bytes, Buffer.byteLength(PX));
    assert.equal(calls.length, 2);
    assert.deepEqual(files(dir), ['StatFin/ashi/13mu.px']);
  });

  test('an empty body or one without DATA= is rejected and not stored', async () => {
    const dir = tempDir();
    const empty = fakeFetch(() => new Response(''));
    await assert.rejects(
      download(FOUND_13MU, options(empty.fetch, dir).opts),
      /13mu: empty response/,
    );
    const html = fakeFetch(() => new Response('<html>maintenance</html>'));
    await assert.rejects(
      download(FOUND_13MU, options(html.fetch, dir).opts),
      /13mu: the response is not a PC-Axis file/,
    );
    assert.deepEqual(files(dir), []);
  });

  test('a new download replaces the cached file', async () => {
    const dir = tempDir();
    await download(FOUND_13MU, options(fakeFetch(() => new Response(PX)).fetch, dir).opts);
    const newer = PX.replace('1;', '2;');
    const { path } = await download(
      FOUND_13MU,
      options(fakeFetch(() => new Response(newer)).fetch, dir).opts,
    );
    assert.equal(readFileSync(path, 'utf8'), newer);
    assert.deepEqual(files(dir), ['StatFin/ashi/13mu.px']);
  });
});
