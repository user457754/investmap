import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { downloadFile } from './download.ts';
import { USER_AGENT } from './http.ts';
import { fakeFetch, hangingFetch, instantSleep } from './test-fetch.ts';

const URL = 'https://example.test/a.zip';
let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'download-'));
  path = join(dir, 'sub', 'a.zip');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('sends the extra headers beside the user agent and writes the file', async () => {
  const { fetch, calls } = fakeFetch(() => new Response('body'));
  const file = await downloadFile(URL, path, { fetch, headers: { 'X-Asked': 'yes' } });
  assert.equal(file.bytes, 4);
  assert.equal(readFileSync(path, 'utf8'), 'body');
  assert.equal(calls[0]?.headers.get('x-asked'), 'yes');
  assert.equal(calls[0]?.headers.get('user-agent'), USER_AGENT);
});

test('a 503 is retried once, a 404 is not', async () => {
  const { sleep, slept } = instantSleep();
  const busy = fakeFetch((_call, n) =>
    n === 1 ? new Response('busy', { status: 503 }) : new Response('body'),
  );
  await downloadFile(URL, path, { fetch: busy.fetch, sleep });
  assert.equal(busy.calls.length, 2);
  assert.deepEqual(slept, [2_000]);
  const gone = fakeFetch(() => new Response('gone', { status: 404 }));
  await assert.rejects(downloadFile(URL, path, { fetch: gone.fetch, sleep }), /HTTP 404/);
  assert.equal(gone.calls.length, 1);
});

test('a short body fails and leaves no file, and a compressed answer has no known length', async () => {
  const { sleep } = instantSleep();
  const short = fakeFetch(() => new Response('body', { headers: { 'content-length': '9' } }));
  await assert.rejects(downloadFile(URL, path, { fetch: short.fetch, sleep }), /4 of 9 bytes/);
  assert.equal(existsSync(path), false);
  assert.equal(existsSync(`${path}.part`), false);
  const packed = fakeFetch(
    () => new Response('body', { headers: { 'content-length': '9', 'content-encoding': 'gzip' } }),
  );
  assert.equal((await downloadFile(URL, path, { fetch: packed.fetch })).bytes, 4);
});

test('an attempt over its time limit fails after one retry', async () => {
  const { sleep } = instantSleep();
  const { fetch, calls } = hangingFetch();
  await assert.rejects(downloadFile(URL, path, { fetch, sleep, timeoutMs: 5 }), /timeout/);
  assert.equal(calls.length, 2);
});
