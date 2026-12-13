import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { USER_AGENT } from '../http.ts';
import { parseAreasCsv } from './areas-csv.ts';
import {
  createSnapshot,
  layerUrl,
  municipalitiesUrl,
  releaseCommand,
  runSnapshot,
} from './snapshot.ts';

// Recorded responses (2026-12-13), trimmed: the WFS features 00100 and 40100, and the
// municipality classification items 091 Helsinki and 179 Jyväskylä.
const here = import.meta.dirname;
const WFS_SAMPLE = JSON.parse(
  readFileSync(join(here, 'fixtures', 'wfs-pno_2026-sample.json'), 'utf8'),
) as { features: unknown[] } & Record<string, unknown>;
const KUNTA_SAMPLE = readFileSync(join(here, 'fixtures', 'kunta_1_20260101-sample.json'), 'utf8');

/** The recorded layer padded with synthetic Jyväskylä areas up to `total` features. */
function layerBody(total = 3018, mutate?: (features: Record<string, unknown>[]) => void): string {
  const features = structuredClone(WFS_SAMPLE.features) as Record<string, unknown>[];
  for (let i = 0; features.length < total; i++) {
    features.push({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [25, 62],
            [25.01, 62],
            [25.01, 62.01],
            [25, 62],
          ],
        ],
      },
      properties: {
        posti_alue: String(41000 + i),
        nimi: `Alue ${i}`,
        namn: `Område ${i}`,
        kunta: '179',
      },
    });
  }
  mutate?.(features);
  return JSON.stringify({ ...WFS_SAMPLE, features });
}

interface Recorded {
  url: string;
  headers: Headers;
}

function fakeFetch(body: string, requests: Recorded[] = []): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    requests.push({ url, headers: new Headers(init?.headers) });
    if (url === layerUrl(2026)) return Promise.resolve(new Response(body));
    if (url === municipalitiesUrl(2026)) return Promise.resolve(new Response(KUNTA_SAMPLE));
    return Promise.resolve(new Response('not found', { status: 404 }));
  };
}

const NOW = () => new Date('2026-12-13T10:00:00Z');
const tmp = mkdtempSync(join(tmpdir(), 'investmap-snapshot-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

describe('geometry snapshot', () => {
  test('snapshot for 2026 fetches pno_2026 with names and municipality codes', async () => {
    const requests: Recorded[] = [];
    const s = await createSnapshot({
      year: 2026,
      repo: 'owner/investmap',
      fetch: fakeFetch(layerBody(), requests),
      now: NOW,
    });
    const wfs = new URL(requests.find((r) => r.url.startsWith('https://geo.stat.fi/'))?.url ?? '');
    assert.equal(wfs.searchParams.get('typeNames'), 'postialue:pno_2026');
    assert.equal(wfs.searchParams.get('srsName'), 'EPSG:4326');
    assert.equal(wfs.searchParams.get('propertyName'), 'posti_alue,nimi,namn,kunta,geom');
    assert.equal(s.records.length, 3018);
    assert.deepEqual(
      s.records.find((r) => r.code === '40100'),
      {
        code: '40100',
        nameFi: 'Jyväskylä Keskus',
        nameSv: 'Jyväskylä centrum',
        municipalityCode: '179',
        municipalityFi: 'Jyväskylä',
      },
    );
    // The asset is the raw layer, with geometry.
    const raw = JSON.parse(gunzipSync(s.asset.gz).toString('utf8')) as {
      features: { geometry: unknown }[];
    };
    assert.equal(raw.features.length, 3018);
    assert.ok(raw.features[0]?.geometry);
  });

  test('Helsinki: municipality code 091 is named Helsinki in the area list', async () => {
    const s = await createSnapshot({
      year: 2026,
      repo: 'owner/investmap',
      fetch: fakeFetch(layerBody()),
      now: NOW,
    });
    const helsinki = parseAreasCsv(s.csv)[0];
    assert.equal(helsinki?.code, '00100');
    assert.equal(helsinki?.municipalityFi, 'Helsinki');
  });

  test('lock file names the Release asset, its checksum, size, vintage and layer', async () => {
    const s = await createSnapshot({
      year: 2026,
      repo: 'owner/investmap',
      fetch: fakeFetch(layerBody()),
      now: NOW,
    });
    const sha = createHash('sha256').update(s.asset.gz).digest('hex');
    assert.deepEqual(s.lock, {
      vintage: 2026,
      layer: 'postialue:pno_2026',
      source: layerUrl(2026),
      fetched: '2026-12-13',
      url: `https://github.com/owner/investmap/releases/download/geometry-2026/pno_2026.${sha.slice(0, 8)}.geojson.gz`,
      sha256: sha,
      bytes: s.asset.gz.byteLength,
    });
    assert.equal(s.asset.name, `pno_2026.${sha.slice(0, 8)}.geojson.gz`);
  });

  test('the same input gives byte-identical gzip output', async () => {
    const a = await createSnapshot({
      year: 2026,
      repo: 'o/r',
      fetch: fakeFetch(layerBody()),
      now: NOW,
    });
    const b = await createSnapshot({
      year: 2026,
      repo: 'o/r',
      fetch: fakeFetch(layerBody()),
      now: () => new Date(),
    });
    assert.equal(a.lock.sha256, b.lock.sha256);
    assert.deepEqual(a.asset.gz, b.asset.gz);
  });

  test('requests use the generic user agent and no credentials', async () => {
    const requests: Recorded[] = [];
    await createSnapshot({
      year: 2026,
      repo: 'o/r',
      fetch: fakeFetch(layerBody(), requests),
      now: NOW,
    });
    assert.equal(requests.length, 2);
    for (const r of requests) {
      assert.equal(r.headers.get('user-agent'), USER_AGENT);
      assert.equal(r.headers.get('authorization'), null);
      assert.equal(r.headers.get('cookie'), null);
    }
  });

  test('writes the asset, area list and lock file', async () => {
    const dirs = { dataDir: join(tmp, 'ok', 'data'), cacheDir: join(tmp, 'ok', 'cache') };
    const { snapshot, assetPath } = await runSnapshot(
      { year: 2026, repo: 'o/r', fetch: fakeFetch(layerBody()), now: NOW },
      dirs,
    );
    assert.deepEqual(readdirSync(dirs.dataDir).sort(), ['areas.csv', 'geometry.lock.json']);
    assert.ok(Buffer.from(snapshot.asset.gz).equals(readFileSync(assetPath)));
    assert.deepEqual(
      JSON.parse(readFileSync(join(dirs.dataDir, 'geometry.lock.json'), 'utf8')),
      snapshot.lock,
    );
    assert.match(
      releaseCommand(snapshot, assetPath, 'o/r'),
      /^gh release create geometry-2026 ".*pno_2026\.[0-9a-f]{8}\.geojson\.gz" --repo o\/r/,
    );
  });

  test('a rejected snapshot writes nothing', async () => {
    const dirs = { dataDir: join(tmp, 'bad', 'data'), cacheDir: join(tmp, 'bad', 'cache') };
    const duplicate = layerBody(3018, (f) => {
      (f[2]!['properties'] as Record<string, unknown>)['posti_alue'] = '00100';
    });
    await assert.rejects(
      runSnapshot({ year: 2026, repo: 'o/r', fetch: fakeFetch(duplicate), now: NOW }, dirs),
      /00100: postal code occurs more than once/,
    );
    assert.deepEqual(readdirSync(tmp).includes('bad'), false);
  });

  test('an HTTP error names the URL and writes nothing', async () => {
    const failing: typeof fetch = () => Promise.resolve(new Response('', { status: 503 }));
    await assert.rejects(
      runSnapshot(
        { year: 2026, repo: 'o/r', fetch: failing, now: NOW },
        { dataDir: join(tmp, 'x'), cacheDir: join(tmp, 'y') },
      ),
      /HTTP 503 for https:\/\//,
    );
    assert.equal(readdirSync(tmp).includes('x'), false);
  });
});
