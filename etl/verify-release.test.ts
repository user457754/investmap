import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import type { LockSource, StatsLock } from './normalise/lock.ts';
import { verifyBuildingsRelease, verifyLayersRelease, verifyRelease } from './verify-release.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const BASE = 'https://github.com/o/r/releases/download/stats-2026-12-16-0123abcd';

const FILES: Record<string, string> = {
  'stats.0123abcd.json.gz': 'bundle bytes',
  '13mu.px': 'prices',
  '15fa.px': 'rents',
  'alue_43_20260625.json': '{"classification":true}',
};

function source(file: string, table: string): LockSource {
  const text = FILES[file] ?? '';
  return {
    table,
    url: `https://pxdata.stat.fi/database/StatFin/x/${file}`,
    updated: '2026-12-01T08:00:00',
    bytes: Buffer.byteLength(text),
    sha256: sha(text),
    fetchedAt: '2026-12-16T10:00:00.000Z',
    file,
    releaseUrl: `${BASE}/${file}`,
  };
}

const LOCK: StatsLock = {
  tag: 'stats-2026-12-16-0123abcd',
  url: `${BASE}/stats.0123abcd.json.gz`,
  sha256: sha(FILES['stats.0123abcd.json.gz'] ?? ''),
  bytes: Buffer.byteLength(FILES['stats.0123abcd.json.gz'] ?? ''),
  contentSha256: '0123abcd'.padEnd(64, '0'),
  vintage: 2026,
  sources: [
    source('13mu.px', '13mu'),
    source('15fa.px', '15fa'),
    source('alue_43_20260625.json', 'alue_43_20260625'),
  ],
  series: [],
};

/** Serves the published assets; `published` maps file name to content. */
function release(published: Record<string, string>, requested: string[] = []): typeof fetch {
  return (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    requested.push(url);
    const file = url.slice(BASE.length + 1);
    const body = url.startsWith(`${BASE}/`) ? published[file] : undefined;
    return Promise.resolve(
      body === undefined ? new Response('', { status: 404 }) : new Response(body),
    );
  };
}

test('Published release: one line per asset and a match', async () => {
  const requested: string[] = [];
  const result = await verifyRelease(LOCK, release(FILES, requested));
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines, [
    'ok       stats.0123abcd.json.gz (12 bytes)',
    'ok       13mu.px (6 bytes)',
    'ok       15fa.px (5 bytes)',
    'ok       alue_43_20260625.json (23 bytes)',
    'Release stats-2026-12-16-0123abcd: all 4 assets match the lock file.',
  ]);
  // Every asset is downloaded, even though no cache exists to hide a bad upload.
  assert.equal(requested.length, 4);
});

test('Missing asset: 15fa.px is named as missing and the run fails', async () => {
  const rest = Object.fromEntries(Object.entries(FILES).filter(([file]) => file !== '15fa.px'));
  const result = await verifyRelease(LOCK, release(rest));
  assert.equal(result.ok, false);
  assert.match(result.lines[2] ?? '', /^missing {2}15fa\.px: HTTP 404 /);
  assert.equal(
    result.lines.at(-1),
    'Release stats-2026-12-16-0123abcd: 1 of 4 assets missing or different: 15fa.px',
  );
});

test('a differing asset is named, and every other asset is still checked', async () => {
  const result = await verifyRelease(
    LOCK,
    release({ ...FILES, '13mu.px': 'prices, revised', 'alue_43_20260625.json': '{}' }),
  );
  assert.equal(result.ok, false);
  assert.match(
    result.lines[1] ?? '',
    /^differs {2}13mu\.px: 13mu\.px does not match the lock file/,
  );
  assert.match(result.lines[3] ?? '', /^differs {2}alue_43_20260625\.json: /);
  assert.equal(
    result.lines.at(-1),
    'Release stats-2026-12-16-0123abcd: 2 of 4 assets missing or different: 13mu.px, alue_43_20260625.json',
  );
});

test('a network error is reported as failed, not as a match', async () => {
  const result = await verifyRelease(LOCK, () => Promise.reject(new Error('socket hang up')));
  assert.equal(result.ok, false);
  assert.match(result.lines[0] ?? '', /^failed {3}stats\.0123abcd\.json\.gz: socket hang up$/);
});

test('a layer release is verified from its own lock file, naming a differing asset', async () => {
  const base = 'https://github.com/o/r/releases/download/layers-2026-12-23-0123abcd';
  const files: Record<string, string> = {
    'shops.points.geojson.gz': 'points',
    'shops.zones.geojson.gz': 'zones',
    'summary.json': '{}',
  };
  const lock = {
    tag: 'layers-2026-12-23-0123abcd',
    osm: '2026-12-18T21:21:19Z',
    layers: { shops: 2850 },
    contentSha256: '0'.repeat(64),
    assets: Object.entries(files).map(([name, text]) => ({
      name,
      url: `${base}/${name}`,
      sha256: sha(text),
      bytes: Buffer.byteLength(text),
    })),
  };
  const serve =
    (published: Record<string, string>): typeof fetch =>
    (input) => {
      const url = input instanceof Request ? input.url : input.toString();
      const body = published[url.slice(base.length + 1)];
      return Promise.resolve(
        body === undefined ? new Response('', { status: 404 }) : new Response(body),
      );
    };
  const ok = await verifyLayersRelease(lock, serve(files));
  assert.equal(ok.ok, true);
  assert.equal(
    ok.lines.at(-1),
    'Release layers-2026-12-23-0123abcd: all 3 assets match the lock file.',
  );
  const bad = await verifyLayersRelease(lock, serve({ ...files, 'summary.json': '{"x":1}' }));
  assert.equal(bad.ok, false);
  assert.match(bad.lines[2] ?? '', /^differs {2}summary\.json: /);
});

test('a building release is verified from its own lock file, naming a missing asset', async () => {
  const tag = 'buildings-2026-12-23-0123abcd';
  const base = `https://github.com/o/r/releases/download/${tag}`;
  const files: Record<string, string> = {
    'buildings.0123abcd.json.gz': 'bundle',
    'permits.geojson.gz': 'permits',
    'summary.json': '{}',
  };
  const lock = {
    tag,
    package: {
      url: 'https://ryhti.test/open_building.csv.gz',
      lastModified: 'Wed, 23 Dec 2026 05:01:38 GMT',
      bytes: 1,
      sha256: '0'.repeat(64),
    },
    permits: { url: 'https://ryhti.test/items', filter: 'x', features: 0 },
    vintage: 2026,
    contentSha256: `0123abcd${'0'.repeat(56)}`,
    assets: Object.entries(files).map(([name, text]) => ({
      name,
      url: `${base}/${name}`,
      sha256: sha(text),
      bytes: Buffer.byteLength(text),
    })),
    series: [],
  };
  const serve =
    (published: Record<string, string>): typeof fetch =>
    (input) => {
      const url = input instanceof Request ? input.url : input.toString();
      const body = published[url.slice(base.length + 1)];
      return Promise.resolve(
        body === undefined ? new Response('', { status: 404 }) : new Response(body),
      );
    };
  const ok = await verifyBuildingsRelease(lock, serve(files));
  assert.equal(ok.ok, true);
  assert.equal(ok.lines.at(-1), `Release ${tag}: all 3 assets match the lock file.`);
  const withoutPermits = Object.fromEntries(
    Object.entries(files).filter(([name]) => name !== 'permits.geojson.gz'),
  );
  const bad = await verifyBuildingsRelease(lock, serve(withoutPermits));
  assert.equal(bad.ok, false);
  assert.match(bad.lines[1] ?? '', /^missing {2}permits\.geojson\.gz: HTTP 404/);
  assert.equal(
    bad.lines.at(-1),
    `Release ${tag}: 1 of 3 assets missing or different: permits.geojson.gz`,
  );
});
