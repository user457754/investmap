import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { fakeFetch, instantSleep } from '../test-fetch.ts';
import { BUILDING_PACKAGE_URL, downloadPackage } from './download.ts';

const BODY = Buffer.from('X,Y\n1,2\n'.repeat(1000));
const SHA = createHash('sha256').update(BODY).digest('hex');
const MODIFIED = 'Tue, 22 Dec 2026 05:01:39 GMT';

function ok(body: Uint8Array = BODY, length = BODY.byteLength): Response {
  return new Response(body, {
    headers: { 'content-length': String(length), 'last-modified': MODIFIED },
  });
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'buildings-download-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('writes the package and records URL, size, SHA-256 and Last-Modified', async () => {
  const { fetch, calls } = fakeFetch(() => ok());
  const info = await downloadPackage(dir, { fetch });
  assert.deepEqual(info, {
    url: BUILDING_PACKAGE_URL,
    path: join(dir, 'open_building.csv.gz'),
    bytes: BODY.byteLength,
    sha256: SHA,
    lastModified: MODIFIED,
  });
  assert.deepEqual(readFileSync(info.path), BODY);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.headers.get('user-agent'), USER_AGENT);
});

test('a short body fails after one retry and leaves no file', async () => {
  const { sleep } = instantSleep();
  const { fetch, calls } = fakeFetch(() => ok(BODY.subarray(0, 100), BODY.byteLength));
  await assert.rejects(
    downloadPackage(dir, { fetch, sleep }),
    /short body for .*: 100 of 8000 bytes \(after one retry\)/,
  );
  assert.equal(calls.length, 2);
  assert.equal(existsSync(join(dir, 'open_building.csv.gz')), false);
  assert.equal(existsSync(join(dir, 'open_building.csv.gz.part')), false);
});

test('a 503 then success downloads the package', async () => {
  const { sleep, slept } = instantSleep();
  const { fetch, calls } = fakeFetch((_call, n) =>
    n === 1 ? new Response('busy', { status: 503 }) : ok(),
  );
  const info = await downloadPackage(dir, { fetch, sleep });
  assert.equal(info.sha256, SHA);
  assert.equal(calls.length, 2);
  assert.deepEqual(slept, [2_000]);
});

test('a missing Content-Length fails', async () => {
  const { sleep } = instantSleep();
  const { fetch } = fakeFetch(() => new Response(BODY));
  await assert.rejects(downloadPackage(dir, { fetch, sleep }), /no Content-Length/);
});

test('a 404 is not retried', async () => {
  const { fetch, calls } = fakeFetch(() => new Response('gone', { status: 404 }));
  await assert.rejects(
    downloadPackage(dir, { fetch, url: 'https://example.test/x.gz' }),
    /HTTP 404/,
  );
  assert.equal(calls.length, 1);
});
