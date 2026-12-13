import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { formatAreasCsv } from '../etl/geometry/areas-csv.ts';
import type { AreaRecord } from '../etl/geometry/validate.ts';
import type { AreaIndex } from '../src/core/area-index.ts';
import type { DataManifest } from '../src/core/data-manifest.ts';
import { buildData, checkTippecanoe, type Run } from './build-data.ts';

const AREAS: AreaRecord[] = [
  {
    code: '00100' as AreaRecord['code'],
    nameFi: 'Helsinki keskusta - Etu-Töölö',
    nameSv: 'Helsingfors centrum - Främre Tölö',
    municipalityCode: '091',
    municipalityFi: 'Helsinki',
  },
  {
    code: '40100' as AreaRecord['code'],
    nameFi: 'Jyväskylä Keskus',
    nameSv: 'Jyväskylä centrum',
    municipalityCode: '179',
    municipalityFi: 'Jyväskylä',
  },
];

function layerGz(codes: string[]): Buffer {
  const features = codes.map((code) => ({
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
    properties: { posti_alue: code, nimi: code, namn: code, kunta: '179' },
  }));
  return gzipSync(JSON.stringify({ type: 'FeatureCollection', features }), { level: 9 });
}

const ASSET_URL = 'https://github.com/o/r/releases/download/geometry-2026/pno_2026.test.geojson.gz';

const base = mkdtempSync(join(tmpdir(), 'investmap-build-data-'));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

/** A project root with data/ for the given asset and area list, and an empty dist/. */
function project(asset: Buffer, areas: AreaRecord[] = AREAS) {
  const root = join(base, `p${n++}`);
  mkdirSync(join(root, 'data'), { recursive: true });
  mkdirSync(join(root, 'dist'), { recursive: true });
  const lock = {
    vintage: 2026,
    layer: 'postialue:pno_2026',
    source: 'https://geo.stat.fi/…',
    fetched: '2026-12-13',
    url: ASSET_URL,
    sha256: createHash('sha256').update(asset).digest('hex'),
    bytes: asset.byteLength,
  };
  writeFileSync(join(root, 'data', 'geometry.lock.json'), JSON.stringify(lock));
  writeFileSync(join(root, 'data', 'areas.csv'), formatAreasCsv(areas));
  return { root, distDir: join(root, 'dist') };
}

function serving(bytes: Buffer, calls: string[] = []): typeof fetch {
  return (input) => {
    calls.push(input instanceof Request ? input.url : input.toString());
    return Promise.resolve(new Response(new Uint8Array(bytes)));
  };
}

/** Stands in for mapshaper and tippecanoe at the process boundary. */
function fakeTools(version = 'tippecanoe v2.53.0', tileBytes = 'tile'): Run {
  return (file, args) => {
    if (file === 'tippecanoe' && args[0] === '--version')
      return Promise.resolve({ stdout: '', stderr: version });
    if (file === 'tippecanoe') {
      const out = args[args.indexOf('-e') + 1] ?? '';
      mkdirSync(join(out, '4', '8'), { recursive: true });
      writeFileSync(join(out, '4', '8', '4.pbf'), tileBytes);
      writeFileSync(join(out, 'metadata.json'), '{}');
      return Promise.resolve({ stdout: '', stderr: '' });
    }
    // mapshaper: write the simplified output
    writeFileSync(args[args.indexOf('-o') + 1] ?? '', '{}');
    return Promise.resolve({ stdout: '', stderr: '' });
  };
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

describe('build-data', () => {
  test('builds tiles, the area index and the manifest', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
      now: () => new Date('2026-12-13T00:00:00Z'),
    });

    assert.match(manifest.tiles, /^t\/[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/);
    assert.match(manifest.areas, /^data\/areas\.[0-9a-f]{8}\.json$/);
    assert.deepEqual(readJson<DataManifest>(join(distDir, 'data-manifest.json')), manifest);
    assert.equal(manifest.areaVintage, 2026);

    const tileDir = join(distDir, manifest.tiles.split('/{z}')[0] ?? '');
    assert.ok(existsSync(join(tileDir, '4', '8', '4.pbf')));
    assert.ok(!existsSync(join(tileDir, 'metadata.json')), 'metadata.json is not published');
  });

  test('looking up an area: 40100 is Jyväskylä Keskus in Jyväskylä', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({ root, distDir, fetch: serving(asset), run: fakeTools() });
    const index = readJson<AreaIndex>(join(distDir, manifest.areas));
    const i = index.codes.indexOf('40100');
    assert.equal(index.names[i], 'Jyväskylä Keskus');
    assert.equal(index.municipalities[i], 'Jyväskylä');
    assert.deepEqual(index.codes, ['00100', '40100']);
    assert.equal(index.vintage, 2026);
  });

  test('changed data gets a new file name, and the manifest names it', async () => {
    const asset = layerGz(['00100', '40100']);
    const a = project(asset);
    const renamed = AREAS.map((r) =>
      r.code === '40100' ? { ...r, nameFi: 'Jyväskylä keskusta' } : r,
    );
    const b = project(asset, renamed);
    const ma = await buildData({ ...a, fetch: serving(asset), run: fakeTools() });
    const mb = await buildData({ ...b, fetch: serving(asset), run: fakeTools() });
    assert.notEqual(ma.areas, mb.areas);
    assert.ok(existsSync(join(b.distDir, mb.areas)));
    assert.equal(ma.tiles, mb.tiles, 'unchanged tiles keep their hash');

    const c = project(asset);
    const mc = await buildData({
      ...c,
      fetch: serving(asset),
      run: fakeTools('tippecanoe v2.53.0', 'other tile'),
    });
    assert.notEqual(ma.tiles, mc.tiles, 'changed tiles get a new hash');
  });

  test('replaced asset: the build fails with the expected and actual SHA-256', async () => {
    const asset = layerGz(['00100', '40100']);
    const replaced = layerGz(['00100', '40100', '40200']);
    const { root, distDir } = project(asset);
    const expected = createHash('sha256').update(asset).digest('hex');
    const actual = createHash('sha256').update(replaced).digest('hex');
    await assert.rejects(
      buildData({ root, distDir, fetch: serving(replaced), run: fakeTools() }),
      (e: Error) => {
        assert.match(e.message, new RegExp(`expected sha256 ${expected}, got ${actual}`));
        return true;
      },
    );
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
  });

  test('snapshot and area list disagree: the build names the code', async () => {
    const asset = layerGz(['00100', '40100', '40200']);
    const { root, distDir } = project(asset);
    await assert.rejects(
      buildData({ root, distDir, fetch: serving(asset), run: fakeTools() }),
      /in the snapshot but not in data\/areas\.csv: 40200/,
    );

    const asset2 = layerGz(['00100']);
    const p2 = project(asset2);
    await assert.rejects(
      buildData({ ...p2, fetch: serving(asset2), run: fakeTools() }),
      /in data\/areas\.csv but not in the snapshot: 40100/,
    );
  });

  test('a verified cached asset is not downloaded again', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const calls: string[] = [];
    await buildData({ root, distDir, fetch: serving(asset, calls), run: fakeTools() });
    await buildData({ root, distDir, fetch: serving(asset, calls), run: fakeTools() });
    assert.deepEqual(calls, [ASSET_URL]);
  });

  test('a different tippecanoe version stops the build', async () => {
    await assert.rejects(
      checkTippecanoe(fakeTools('tippecanoe v2.49.0')),
      /tippecanoe v2\.53\.0 is required, found v2\.49\.0/,
    );
  });
});
