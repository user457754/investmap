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
import { encodeBundle, type EncodedBundle } from '../etl/normalise/bundle.ts';
import type { Catalogue } from '../etl/normalise/catalogue.ts';
import type { StatsLock } from '../etl/normalise/lock.ts';
import { buildData, checkStatistics, checkTippecanoe, type Run } from './build-data.ts';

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

// A one-series statistics bundle for the two test areas, and the catalogue it is checked against.
const STATS_URL =
  'https://github.com/o/r/releases/download/stats-2026-12-13-00000000/stats.00000000.json.gz';
const STATS_CATALOGUE: Catalogue = {
  tables: [],
  series: [
    {
      id: 'population',
      unit: 'persons',
      table: '12ey',
      select: {},
      bounds: [0, 100_000],
      coverage: [2, 2],
    },
  ],
  acknowledged: [],
};

function statsBundle(values = [18_000, 13_000], states = [0, 0], vintage = 2026): EncodedBundle {
  return encodeBundle({
    vintage,
    areas: ['00100', '40100'],
    series: [
      {
        id: 'population',
        unit: 'persons',
        table: '12ey',
        periods: ['2024'],
        values: Float64Array.from(values),
        states: Uint8Array.from(states),
      },
    ],
  });
}
const STATS = statsBundle();

function statsLock(stats: EncodedBundle, vintage = 2026): StatsLock {
  return {
    tag: 'stats-2026-12-13-00000000',
    url: STATS_URL,
    sha256: stats.sha256,
    bytes: stats.gz.length,
    contentSha256: stats.contentSha256,
    vintage,
    sources: [],
    series: [],
  };
}

const base = mkdtempSync(join(tmpdir(), 'investmap-build-data-'));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;

/** A project root with data/ for the given asset and area list, and an empty dist/. */
function project(
  asset: Buffer,
  areas: AreaRecord[] = AREAS,
  stats: StatsLock | null = statsLock(STATS),
) {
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
  if (stats) writeFileSync(join(root, 'data', 'stats.lock.json'), JSON.stringify(stats));
  return { root, distDir: join(root, 'dist') };
}

/** Serves `bytes` as the geometry asset and `stats` as the statistics bundle. */
function serving(bytes: Buffer, calls: string[] = [], stats: Uint8Array = STATS.gz): typeof fetch {
  return (input) => {
    const url = input instanceof Request ? input.url : input.toString();
    calls.push(url);
    return Promise.resolve(new Response(new Uint8Array(url === STATS_URL ? stats : bytes)));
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
      catalogue: STATS_CATALOGUE,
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
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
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
    const ma = await buildData({
      catalogue: STATS_CATALOGUE,
      ...a,
      fetch: serving(asset),
      run: fakeTools(),
    });
    const mb = await buildData({
      catalogue: STATS_CATALOGUE,
      ...b,
      fetch: serving(asset),
      run: fakeTools(),
    });
    assert.notEqual(ma.areas, mb.areas);
    assert.ok(existsSync(join(b.distDir, mb.areas)));
    assert.equal(ma.tiles, mb.tiles, 'unchanged tiles keep their hash');

    const c = project(asset);
    const mc = await buildData({
      catalogue: STATS_CATALOGUE,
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
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(replaced),
        run: fakeTools(),
      }),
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
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset),
        run: fakeTools(),
      }),
      /in the snapshot but not in data\/areas\.csv: 40200/,
    );

    const asset2 = layerGz(['00100']);
    const p2 = project(asset2);
    await assert.rejects(
      buildData({ catalogue: STATS_CATALOGUE, ...p2, fetch: serving(asset2), run: fakeTools() }),
      /in data\/areas\.csv but not in the snapshot: 40100/,
    );
  });

  test('a verified cached asset is not downloaded again', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const calls: string[] = [];
    await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset, calls),
      run: fakeTools(),
    });
    await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset, calls),
      run: fakeTools(),
    });
    assert.deepEqual(calls, [ASSET_URL, STATS_URL]);
  });

  test('Tampered asset: a statistics bundle that differs from the lock fails with both checksums', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const other = statsBundle([18_001, 13_000]);
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset, [], other.gz),
        run: fakeTools(),
      }),
      new RegExp(
        `statistics bundle does not match the lock file: expected sha256 ${STATS.sha256}, got ${other.sha256}`,
      ),
    );
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
  });

  test('Asset that fails the data tests: the build names the series', async () => {
    const asset = layerGz(['00100', '40100']);
    const thin = statsBundle([18_000, NaN], [0, 3]);
    const { root, distDir } = project(asset, AREAS, statsLock(thin));
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset, [], thin.gz),
        run: fakeTools(),
      }),
      /statistics bundle stats-2026-12-13-00000000 fails 1 data tests:\n- population: 1 areas with a value in 2024, expected 2–2/,
    );
  });

  test('statistics of another vintage than the geometry stop the build', async () => {
    const asset = layerGz(['00100', '40100']);
    const old = statsBundle(undefined, undefined, 2025);
    const { root, distDir } = project(asset, AREAS, statsLock(old, 2025));
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset, [], old.gz),
        run: fakeTools(),
      }),
      /statistics vintage 2025 \(lock 2025\) differs from the geometry vintage 2026/,
    );
  });

  test('a format 2 bundle with a zone series and its region context passes the checks', async () => {
    const catalogue: Catalogue = {
      tables: [],
      series: [
        ...STATS_CATALOGUE.series,
        {
          id: 'rent_m2-all',
          unit: 'EUR/m2',
          table: '15fa',
          select: {},
          bounds: [3, 60],
          coverage: [1, 2],
        },
        {
          id: 'rent_m2-all-region',
          unit: 'EUR/m2',
          table: '15fa',
          select: {},
          bounds: [3, 60],
          coverage: [1, 1],
          by: 'zone',
        },
      ],
      acknowledged: [],
    };
    const zoneStats = (coarse: number): EncodedBundle =>
      encodeBundle({
        vintage: 2026,
        areas: ['00100', '40100'],
        series: [
          {
            id: 'population',
            unit: 'persons',
            table: '12ey',
            periods: ['2024'],
            values: Float64Array.from([18_000, 13_000]),
            states: Uint8Array.from([0, 0]),
          },
          {
            id: 'rent_m2-all',
            unit: 'EUR/m2',
            table: '15fa',
            periods: ['2026Q3'],
            freq: 'quarter',
            zones: [{ id: '091_1', name: 'Helsinki 1' }],
            z: Int32Array.from([0, -1]),
            values: Float64Array.from([24.5, NaN]),
            states: Uint8Array.from([coarse, 3]),
          },
          {
            id: 'rent_m2-all-region',
            unit: 'EUR/m2',
            table: '15fa',
            periods: ['2026Q3'],
            freq: 'quarter',
            by: 'zone',
            zones: [{ id: 'MK01', name: 'Uusimaa' }],
            z: Int32Array.from([0, -1]),
            values: Float64Array.from([22.1]),
            states: Uint8Array.from([0]),
          },
        ],
      });
    const asset = layerGz(['00100', '40100']);
    const good = zoneStats(1);
    const { root } = project(asset, AREAS, statsLock(good));
    const lock = await checkStatistics(
      root,
      2026,
      ['00100', '40100'],
      catalogue,
      serving(asset, [], good.gz),
    );
    assert.equal(lock.sha256, good.sha256);

    // An area-indexed zone series must carry coarse values, never ok ones.
    const bad = zoneStats(0);
    const p2 = project(asset, AREAS, statsLock(bad));
    await assert.rejects(
      checkStatistics(p2.root, 2026, ['00100', '40100'], catalogue, serving(asset, [], bad.gz)),
      /statistics bundle: series rent_m2-all 00100 2026Q3: state 0 in a zone series/,
    );
  });

  test('Reading an older release: a format 1 bundle passes the checks as before', async () => {
    const content = Buffer.from(
      statsBundle().content.toString('utf8').replace('"format":2', '"format":1'),
    );
    const gz = gzipSync(content, { level: 9 });
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    const old: EncodedBundle = {
      content,
      gz,
      contentSha256: sha(content),
      sha256: sha(gz),
      seriesSha256: [],
    };
    const asset = layerGz(['00100', '40100']);
    const { root } = project(asset, AREAS, statsLock(old));
    const lock = await checkStatistics(
      root,
      2026,
      ['00100', '40100'],
      STATS_CATALOGUE,
      serving(asset, [], gz),
    );
    assert.equal(lock.contentSha256, old.contentSha256);
  });

  test('without a statistics lock file the build stops and says what to do', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset, AREAS, null);
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset),
        run: fakeTools(),
      }),
      /data\/stats\.lock\.json not found: run npm run etl:normalise and publish the release/,
    );
  });

  test('a different tippecanoe version stops the build', async () => {
    await assert.rejects(
      checkTippecanoe(fakeTools('tippecanoe v2.49.0')),
      /tippecanoe v2\.53\.0 is required, found v2\.49\.0/,
    );
  });
});
