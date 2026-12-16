import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { fakeFetch, instantSleep } from '../test-fetch.ts';
import {
  classificationFile,
  classificationsFor,
  classificationUrl,
  downloadClassification,
} from './classifications.ts';

const here = import.meta.dirname;
const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function options(fetch: typeof globalThis.fetch) {
  const cacheDir = mkdtempSync(join(tmpdir(), 'statfin-classification-'));
  dirs.push(cacheDir);
  const { sleep } = instantSleep();
  return { fetch, sleep, cacheDir, timeoutMs: 1000, now: () => new Date('2026-12-16T10:00:00Z') };
}

const recorded = (id: string): Buffer =>
  readFileSync(join(here, 'fixtures', `classification-${classificationFile(id)}`));

describe('classifications', () => {
  test('Price area classification: the whole response is stored with its source entry', async () => {
    const body = recorded('alue_43_20260625');
    const { fetch, calls } = fakeFetch(() => new Response(body));
    const opts = options(fetch);
    const [prices] = classificationsFor(2026);
    const { source, path, items } = await downloadClassification(prices!, opts);

    assert.equal(calls.length, 1);
    assert.equal(
      calls[0]?.url,
      'https://api.stat.fi/classificationservice/open/api/classifications/v2/classifications/' +
        'alue_43_20260625/classificationItems?content=data&meta=max&lang=fi&format=json',
    );
    assert.equal(path, join(opts.cacheDir, 'classifications', 'alue_43_20260625.json'));
    assert.deepEqual(readFileSync(path), body);
    assert.equal(items, 6);
    assert.deepEqual(source, {
      table: 'alue_43_20260625',
      kind: 'classification',
      url: calls[0]?.url,
      bytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
      fetchedAt: '2026-12-16T10:00:00.000Z',
    });
  });

  test('a correspondence is stored sorted, so a reordered response keeps its checksum', async () => {
    const maps = ['…/maps/091/01', '…/maps/005/14', '…/maps/049/01'];
    const correspondence = classificationsFor(2026)[2]!;
    const download = async (list: string[]) => {
      const { fetch } = fakeFetch(() => new Response(JSON.stringify(list)));
      return downloadClassification(correspondence, options(fetch));
    };
    const first = await download(maps);
    const second = await download([...maps].reverse());

    assert.equal(first.items, 3);
    assert.deepEqual(JSON.parse(readFileSync(first.path, 'utf8')), [...maps].sort());
    assert.equal(first.source.sha256, second.source.sha256);
    assert.equal(first.source.bytes, readFileSync(first.path).length);
    assert.equal(
      first.source.sha256,
      createHash('sha256').update(readFileSync(first.path)).digest('hex'),
    );
  });

  test('a correspondence that is not a list of map URLs is rejected and leaves no file', async () => {
    const { fetch } = fakeFetch(() => new Response('[1, 2]'));
    const opts = options(fetch);
    await assert.rejects(
      downloadClassification(classificationsFor(2026)[2]!, opts),
      /not a list of map URLs/,
    );
    assert.equal(existsSync(join(opts.cacheDir, 'classifications')), false);
  });

  test('Correspondence of the geometry vintage', () => {
    assert.deepEqual(
      classificationsFor(2026).map((c) => `${c.kind} ${c.id}`),
      [
        'items alue_43_20260625',
        'items alue_44_20260101',
        'correspondence kunta_1_20260101#maakunta_1_20260101',
      ],
    );
    const correspondence = classificationsFor(2027)[2]!;
    assert.equal(correspondence.id, 'kunta_1_20270101#maakunta_1_20270101');
    assert.equal(
      classificationUrl(correspondence),
      'https://api.stat.fi/classificationservice/open/api/classifications/v2/correspondenceTables/' +
        'kunta_1_20270101%23maakunta_1_20270101/maps?format=json',
    );
    assert.equal(
      classificationFile(correspondence.id),
      'kunta_1_20270101-maakunta_1_20270101.json',
    );
  });

  test('Classification not found: the error names it and the status, no partial file', async () => {
    const { fetch } = fakeFetch(() => new Response('Cannot find classification', { status: 404 }));
    const opts = options(fetch);
    await assert.rejects(
      downloadClassification({ id: 'alue_43_20990101', kind: 'items' }, opts),
      /^Error: alue_43_20990101: download failed: HTTP 404 for https:\/\/api\.stat\.fi\//,
    );
    assert.equal(existsSync(join(opts.cacheDir, 'classifications')), false);
  });

  test('a response that is not a JSON list is rejected and leaves no file', async () => {
    const { fetch } = fakeFetch(() => new Response('<html>maintenance</html>'));
    const opts = options(fetch);
    await assert.rejects(
      downloadClassification({ id: 'alue_44_20260101', kind: 'items' }, opts),
      /^Error: alue_44_20260101: the response is not JSON \(https:\/\/api\.stat\.fi\//,
    );
    const dir = join(opts.cacheDir, 'classifications');
    assert.deepEqual(existsSync(dir) ? readdirSync(dir) : [], []);
  });

  test('Classification request: api.stat.fi, the project user agent, no credentials', async () => {
    const { fetch, calls } = fakeFetch(
      () => new Response(recorded('kunta_1_20260101#maakunta_1_20260101')),
    );
    const { items } = await downloadClassification(classificationsFor(2026)[2]!, options(fetch));
    assert.equal(items, 4);
    const call = calls[0]!;
    assert.equal(new URL(call.url).host, 'api.stat.fi');
    assert.equal(call.headers.get('user-agent'), USER_AGENT);
    assert.equal(call.headers.get('authorization'), null);
    assert.equal(call.headers.get('cookie'), null);
  });
});
