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
import { gzipSync } from 'node:zlib';

import { formatAreasCsv } from '../etl/geometry/areas-csv.ts';
import type { AreaRecord } from '../etl/geometry/validate.ts';
import type { AreaIndex } from '../src/core/area-index.ts';
import type { DataManifest } from '../src/core/data-manifest.ts';
import { encodeBundle, type Bundle, type EncodedBundle } from '../etl/normalise/bundle.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import { KUNTA_METRICS } from '../src/core/kunta-metrics.ts';
import { BUILDING_SOURCE, FREQUENCIES, MAP_METRICS, allSeries } from '../src/core/map-metrics.ts';
import type { Catalogue } from '../etl/normalise/catalogue.ts';
import type { StatsLock } from '../etl/normalise/lock.ts';
import { parseManifest, parseSearchData } from '../src/core/data-manifest.ts';
import { parseSources } from '../src/core/sources.ts';
import { buildData, checkStatistics, checkTippecanoe, listFiles, type Run } from './build-data.ts';
import { LAYER_TILE_ARGS, SHARED_TILE_BYTES, SPLIT_SQL } from './layer-tiles.ts';
import { buildingBundleOf, buildingRelease, twoAreas } from './test-buildings.ts';
import { DERIVED, inputsOf } from './derive.ts';
import { MERGE_SQL } from './kunta-tiles.ts';
import { writeValueFiles } from './value-files.ts';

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
    properties: { posti_alue: code, nimi: code, namn: code, kunta: code < '01' ? '091' : '179' },
  }));
  return gzipSync(JSON.stringify({ type: 'FeatureCollection', features }), { level: 9 });
}

const ASSET_URL = 'https://github.com/o/r/releases/download/geometry-2026/pno_2026.test.geojson.gz';

// A statistics bundle for the two test areas with every published map metric series and every
// input of the derived series, and the catalogue it is checked against. Population has one year;
// the price series two, so the default is 2025. The quarterly series have two quarters, the latest
// preliminary; 00100 lies in a price or rent area and 40100 in none.
const STATS_URL =
  'https://github.com/o/r/releases/download/stats-2026-12-13-00000000/stats.00000000.json.gz';
// The building metrics come from their own release, not from the statistics.
const STATISTICS_METRICS = MAP_METRICS.filter((m) => m.sources.year !== BUILDING_SOURCE);
const BUILDING_METRICS = MAP_METRICS.filter((m) => m.sources.year === BUILDING_SOURCE);
const PUBLISHED_METRICS = STATISTICS_METRICS.filter((m) => !m.derived);
// Every quarterly series is published, also that of the derived yearly price change.
const PUBLISHED_SERIES = STATISTICS_METRICS.flatMap((m) =>
  FREQUENCIES.filter((f) => f === 'quarter' || !m.derived).flatMap((f) =>
    allSeries(m, f).map((id) => ({ id, unit: m.unit, table: m.sources[f] ?? '' })),
  ),
);
const QUARTERLY_TABLES = ['15is', '15fa'];
const QUARTERS = ['2026Q2', '2026Q3'];
const MAP_SERIES = [
  ...PUBLISHED_SERIES,
  ...DERIVED.flatMap((d) =>
    inputsOf(d).map((id) => ({ id, unit: 'count', table: d.table })),
  ).filter(
    (s, i, all) =>
      !PUBLISHED_SERIES.some((p) => p.id === s.id) && all.findIndex((x) => x.id === s.id) === i,
  ),
];
const yearsOf = (table: string) => (table === '13mu' ? ['2024', '2025'] : ['2024']);
const STATS_CATALOGUE: Catalogue = {
  tables: [],
  series: MAP_SERIES.map((s) => ({
    ...s,
    select: {},
    bounds: [0, 100_000] as [number, number],
    coverage: s.id === 'population' ? [2, 2] : [0, 2],
  })),
  acknowledged: [],
};

interface BundleOptions {
  /** Population values and states of the two areas. */
  values?: number[];
  states?: number[];
  vintage?: number;
  areas?: string[];
  /** Extra series objects appended to the bundle, e.g. a quarterly one. */
  extra?: object[];
}

function statsBundleData(options: BundleOptions = {}): Bundle {
  const { values = [18_000, 13_000], states = [0, 0], vintage = 2026 } = options;
  const areas = options.areas ?? ['00100', '40100'];
  const series = MAP_SERIES.map((s): SeriesData => {
    if (QUARTERLY_TABLES.includes(s.table)) {
      return {
        ...s,
        periods: QUARTERS,
        freq: 'quarter',
        preliminary: ['2026Q3'],
        zones: [{ id: `${s.table}_1`, name: `${s.table} area 1` }],
        z: Int32Array.from([0, -1]),
        values: Float64Array.from([10, NaN, 11, NaN]),
        states: Uint8Array.from([1, 3, 1, 3]),
      };
    }
    const periods = yearsOf(s.table);
    if (s.id === 'population') {
      return { ...s, periods, values: Float64Array.from(values), states: Uint8Array.from(states) };
    }
    // price_m2-flat2 2025: a value for 00100 only; 40100 is missing.
    const v = periods.flatMap((p, i) => [
      100 + i,
      s.id === 'price_m2-flat2' && p === '2025' ? NaN : 200 + i,
    ]);
    const st = periods.flatMap((p) => [0, s.id === 'price_m2-flat2' && p === '2025' ? 3 : 0]);
    return { ...s, periods, values: Float64Array.from(v), states: Uint8Array.from(st) };
  });
  return { vintage, areas, series: [...series, ...((options.extra ?? []) as SeriesData[])] };
}

function statsBundle(options: BundleOptions = {}): EncodedBundle {
  return encodeBundle(statsBundleData(options));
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

/** Stands in for mapshaper, tippecanoe and ogr2ogr at the process boundary. */
function fakeTools(version = 'tippecanoe v2.53.0', tileBytes = 'tile'): Run {
  let kuntaAreas = '';
  return (file, args) => {
    if (file === 'ogr2ogr') {
      // The areas loaded for the merge: the last argument is the input.
      if (args.includes('kunta') && args.includes('areas')) kuntaAreas = args.at(-1) ?? '';
      // The merged municipalities: the postal code areas' polygons grouped by municipality.
      else if (args.includes(MERGE_SQL) && kuntaAreas)
        writeFileSync(args.at(-2) ?? '', merged(kuntaAreas));
      // The cut zones: the last but one argument is the output.
      else if (args.includes('-sql')) writeFileSync(args.at(-2) ?? '', SPLIT_ZONES);
      return Promise.resolve({ stdout: '', stderr: '' });
    }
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

interface TestFeature {
  properties: { kunta: string };
  geometry: { coordinates: unknown };
}

/** The areas in `path` merged by municipality, each a multipolygon of its areas' polygons. */
function merged(path: string): string {
  const parts = new Map<string, unknown[]>();
  for (const f of readJson<{ features: TestFeature[] }>(path).features) {
    const list = parts.get(f.properties.kunta) ?? [];
    list.push(f.geometry.coordinates);
    parts.set(f.properties.kunta, list);
  }
  return JSON.stringify({
    type: 'FeatureCollection',
    features: [...parts].map(([kunta, coordinates]) => ({
      type: 'Feature',
      properties: { kunta },
      geometry: { type: 'MultiPolygon', coordinates },
    })),
  });
}

const SPLIT_ZONES = JSON.stringify({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: { km: 1, pno: 100 }, geometry: null }],
});

const SHOPS_TAG = 'layers-2026-12-19-00000000';
const SHOPS_BASE = `https://github.com/o/r/releases/download/${SHOPS_TAG}`;

/**
 * Writes data/layers.lock.json for a one-shop release with every distance band and returns a
 * fetch that serves its assets, one of them tampered when named.
 */
function shopRelease(
  root: string,
  { count = 1, kms = Array.from({ length: 20 }, (_, i) => i + 1) } = {},
) {
  const shops = gzipSync(
    JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { type: 'node', id: 1, kind: 'supermarket', name: 'Sale', chain: 'Sale' },
          geometry: { type: 'Point', coordinates: [25.7, 62.2] },
        },
      ],
    }),
  );
  const zones = gzipSync(
    JSON.stringify({
      type: 'FeatureCollection',
      features: kms.map((km) => ({
        type: 'Feature',
        properties: { km },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [25.7, 62.2],
              [25.71, 62.2],
              [25.71, 62.21],
              [25.7, 62.2],
            ],
          ],
        },
      })),
    }),
  );
  const files: Record<string, Buffer> = {
    'shops.points.geojson.gz': shops,
    'shops.zones.geojson.gz': zones,
    'summary.json': Buffer.from('{}'),
  };
  const assets = Object.entries(files).map(([name, bytes]) => ({
    name,
    url: `${SHOPS_BASE}/${name}`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
  }));
  const lock = {
    tag: SHOPS_TAG,
    osm: '2026-12-18T21:21:19Z',
    layers: { shops: count },
    contentSha256: '0'.repeat(64),
    assets,
  };
  writeFileSync(join(root, 'data', 'layers.lock.json'), JSON.stringify(lock));
  return {
    urls: assets.map((a) => a.url),
    serving(rest: typeof fetch, tampered?: string): typeof fetch {
      return (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        const name = url.startsWith(`${SHOPS_BASE}/`) ? url.slice(SHOPS_BASE.length + 1) : '';
        const bytes = files[name];
        if (!bytes) return rest(input, init);
        const body = name === tampered ? Buffer.concat([bytes, Buffer.from('x')]) : bytes;
        return rest(input, init).then(() => new Response(new Uint8Array(body)));
      };
    },
  };
}

const LAYERS_TAG = 'layers-2027-01-03-00000000';
const LAYERS_BASE = `https://github.com/o/r/releases/download/${LAYERS_TAG}`;

/**
 * Writes data/layers.lock.json for a release with one place in each layer of `ids`, each layer's
 * zones its own, and returns a fetch that serves its assets, one of them tampered when named.
 */
function layerRelease(root: string, ids: readonly string[]) {
  const files: Record<string, Buffer> = { 'summary.json': Buffer.from('{}') };
  ids.forEach((id, n) => {
    const point = { type: 'Point', coordinates: [25.7, 62.2] };
    // The identifying property differs by layer, as in the release.
    const transit = ['rail', 'metro', 'tram', 'bus'].includes(id);
    const key = transit || id === 'shops' ? 'id' : id === 'daycare' ? 'source_id' : 'code';
    const places = [{ type: 'Feature', properties: { [key]: `${id}-1` }, geometry: point }];
    const zones = Array.from({ length: 20 }, (_, i) => ({
      type: 'Feature',
      properties: { km: i + 1, n },
      geometry: null,
    }));
    const gz = (features: unknown[]) =>
      gzipSync(JSON.stringify({ type: 'FeatureCollection', features }));
    files[`${id}.points.geojson.gz`] = gz(places);
    files[`${id}.zones.geojson.gz`] = gz(zones);
  });
  const lock = {
    tag: LAYERS_TAG,
    osm: '2027-01-02T21:21:19Z',
    layers: Object.fromEntries(ids.map((id) => [id, 1])),
    ...(ids.includes('school') || ids.includes('upper') ? { schoolYear: 2025 } : {}),
    ...(ids.includes('daycare') ? { ptvRead: '2027-01-03' } : {}),
    ...(['rail', 'metro', 'tram', 'bus'].some((id) => ids.includes(id))
      ? { transitRead: '2027-01-03' }
      : {}),
    contentSha256: '0'.repeat(64),
    assets: Object.entries(files).map(([name, bytes]) => ({
      name,
      url: `${LAYERS_BASE}/${name}`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
    })),
  };
  writeFileSync(join(root, 'data', 'layers.lock.json'), JSON.stringify(lock));
  return {
    serving(rest: typeof fetch, tampered?: string): typeof fetch {
      return (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        const name = url.startsWith(`${LAYERS_BASE}/`) ? url.slice(LAYERS_BASE.length + 1) : '';
        const bytes = files[name];
        if (!bytes) return rest(input, init);
        const body = name === tampered ? Buffer.concat([bytes, Buffer.from('x')]) : bytes;
        return rest(input, init).then(() => new Response(new Uint8Array(body)));
      };
    },
  };
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

// Two lock sources as in data/stats.lock.json: a table and a classification.
const LOCK_SOURCES: StatsLock['sources'] = [
  {
    table: '13mu',
    url: 'https://pxdata.stat.fi/PXWeb/api/v1/fi/StatFin/ashi/statfin_ashi_pxt_13mu.px',
    updated: '2026-07-01T17:44:10',
    bytes: 1,
    sha256: '0'.repeat(64),
    fetchedAt: '2026-12-13T20:29:48.796Z',
    file: '13mu.px',
    releaseUrl: 'https://github.com/o/r/releases/download/stats-2026-12-13-00000000/13mu.px',
  },
  {
    table: 'alue_43_20260625',
    kind: 'classification',
    url: 'https://data.stat.fi/api/classifications/v2/classifications/alue_43_20260625',
    bytes: 1,
    sha256: '0'.repeat(64),
    fetchedAt: '2026-12-16T17:28:26.195Z',
    file: 'alue_43_20260625.json',
    releaseUrl:
      'https://github.com/o/r/releases/download/stats-2026-12-13-00000000/alue_43_20260625.json',
  },
];

describe('build-data', () => {
  test('a building release is verified, named in the sources and published as map metrics; without one they are left out', async () => {
    const asset = layerGz(['00100', '40100']);
    const relative = (dir: string) => listFiles(dir).map((f) => f.slice(dir.length));
    const now = () => new Date('2026-12-23T12:00:00Z');

    const without = project(asset);
    const plain = await buildData({
      catalogue: STATS_CATALOGUE,
      ...without,
      fetch: serving(asset),
      run: fakeTools(),
      now,
    });

    const withBuildings = project(asset);
    const building = buildingRelease(withBuildings.root, buildingBundleOf());
    const statistics = serving(asset);
    const both: typeof fetch = (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      return url.includes('/buildings-') ? building.doFetch(input, init) : statistics(input, init);
    };
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      ...withBuildings,
      fetch: both,
      run: fakeTools(),
      now,
      buildingSeries: twoAreas,
    });
    assert.equal(building.calls.length, 1);
    const ids = BUILDING_METRICS.map((m) => m.id);
    assert.equal(ids.length, 8);
    assert.ok(ids.every((id) => plain.metrics[id] === undefined));
    // The statistics are published as before, with the building metrics after them.
    const { metrics } = manifest;
    assert.deepEqual(
      Object.fromEntries(Object.entries(metrics).filter(([id]) => !ids.some((b) => b === id))),
      plain.metrics,
    );
    const median = metrics.building_year_median;
    assert.equal(median?.unit, 'year');
    assert.equal(median?.kind, 'level');
    assert.deepEqual(median?.sources, { year: 'ryhti' });
    const files = median?.series['building_year_median'];
    assert.deepEqual(files?.periods, ['2026']);
    const path = files?.files['2026'] ?? '';
    assert.match(path, /^data\/m\/building_year_median-2026\.[0-9a-f]{8}\.json$/);
    assert.deepEqual(readJson(join(withBuildings.distDir, path)), { v: [1990, 1990], s: [0, 0] });
    assert.ok(files?.reference && files.percentiles?.['2026']);
    assert.equal(metrics.supply_share?.kind, 'share');
    assert.equal(metrics.supply_share?.derived, undefined);
    // The app reads the manifest, and the area panel's files have the figures.
    const read = parseManifest(readJson(join(withBuildings.distDir, 'data-manifest.json')));
    assert.ok(ids.every((id) => read.metrics[id] !== undefined));
    const prefix = JSON.stringify(
      readJson(join(withBuildings.distDir, manifest.series?.['00'] ?? '')),
    );
    assert.ok(ids.every((id) => prefix.includes(`"${id}"`)));
    const sourcesOf = (dir: string, name = '') => parseSources(readJson(join(dir, name)));
    const plainSources = sourcesOf(without.distDir, plain.sources);
    assert.equal(plainSources.buildings, undefined);
    assert.deepEqual(sourcesOf(withBuildings.distDir, manifest.sources), {
      ...plainSources,
      buildings: {
        tag: building.lock.tag,
        date: '2026-12-23',
        url: `https://github.com/o/r/releases/tag/${building.lock.tag}`,
      },
    });
    // The value files of the statistics are the same files.
    const values = (dir: string) =>
      relative(dir).filter((f) => /[\\/]data[\\/][mrpz][\\/]/.test(f));
    const own = values(without.distDir);
    assert.ok(own.length > 0);
    const all = new Set(values(withBuildings.distDir));
    assert.ok(own.every((f) => all.has(f)));
    assert.ok(
      [...all].filter((f) => !own.includes(f)).every((f) => ids.some((id) => f.includes(id))),
    );
  });

  test('Sources match the lock file', async () => {
    const asset = layerGz(['00100', '40100']);
    const build = async () => {
      const { root, distDir } = project(asset, AREAS, {
        ...statsLock(STATS),
        sources: LOCK_SOURCES,
      });
      const manifest = await buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset),
        run: fakeTools(),
      });
      return { manifest, distDir };
    };
    const { manifest, distDir } = await build();

    assert.match(manifest.sources ?? '', /^data\/sources\.[0-9a-f]{8}\.json$/);
    assert.equal(
      parseManifest(readJson(join(distDir, 'data-manifest.json'))).sources,
      manifest.sources,
    );
    const sources = parseSources(readJson(join(distDir, manifest.sources ?? '')));
    assert.deepEqual(sources, {
      release: { tag: 'stats-2026-12-13-00000000', date: '2026-12-13' },
      sources: [
        {
          id: '13mu',
          kind: 'table',
          updated: '2026-07-01T17:44:10',
          fetchedAt: '2026-12-13T20:29:48.796Z',
        },
        { id: 'alue_43_20260625', kind: 'classification', fetchedAt: '2026-12-16T17:28:26.195Z' },
      ],
    });

    // The same lock gives the same file name.
    assert.equal((await build()).manifest.sources, manifest.sources);
  });

  test('writes the search file, named in the manifest, with one entry per area', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });

    assert.match(manifest.search ?? '', /^data\/search\.[0-9a-f]{8}\.json$/);
    assert.equal(
      parseManifest(readJson(join(distDir, 'data-manifest.json'))).search,
      manifest.search,
    );
    const search = parseSearchData(readJson(join(distDir, manifest.search ?? '')), 2);
    assert.deepEqual(search.sv, ['Helsingfors centrum - Främre Tölö', 'Jyväskylä centrum']);
    assert.deepEqual(search.bbox, [
      [25, 62, 25.01, 62.01],
      [25, 62, 25.01, 62.01],
    ]);
  });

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
    const other = statsBundle({ values: [18_001, 13_000] });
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
    const thin = statsBundle({ values: [18_000, NaN], states: [0, 3] });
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
    const old = statsBundle({ vintage: 2025 });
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
        ...STATS_CATALOGUE.series.filter((x) => !x.id.startsWith('rent_m2-all')),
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
    const zoneStats = (coarse: number): EncodedBundle => {
      const data = statsBundleData();
      data.series = data.series.filter((x) => !x.id.startsWith('rent_m2-all'));
      data.series.push(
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
      );
      return encodeBundle(data);
    };
    const asset = layerGz(['00100', '40100']);
    const good = zoneStats(1);
    const { root } = project(asset, AREAS, statsLock(good));
    const { lock } = await checkStatistics(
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
    // Format 1 has no quarterly series.
    const data = statsBundleData();
    data.series = data.series.filter((x) => x.freq === undefined);
    const yearly = new Set(data.series.map((x) => x.id));
    const catalogue = {
      ...STATS_CATALOGUE,
      series: STATS_CATALOGUE.series.filter((x) => yearly.has(x.id)),
    };
    const content = Buffer.from(
      encodeBundle(data)
        .content.toString('utf8')
        .replace('"format":3', '"format":1')
        .replace(',"municipalities":[]', ''),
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
    const { lock } = await checkStatistics(
      root,
      2026,
      ['00100', '40100'],
      catalogue,
      serving(asset, [], gz),
    );
    assert.equal(lock.contentSha256, old.contentSha256);
  });

  test('Bundle format 3: municipality series are checked against the municipality list', async () => {
    const kunta = (id: string, rows: number[]): SeriesData => ({
      id,
      level: 'kunta',
      unit: 'persons',
      table: '142h',
      periods: ['2024', '2025'],
      values: Float64Array.from(rows),
      states: Uint8Array.from(rows.map(() => 0)),
    });
    const catalogue: Catalogue = {
      ...STATS_CATALOGUE,
      series: [
        ...STATS_CATALOGUE.series,
        ...['population', 'net_migration', 'crimes'].map((id) => ({
          id,
          level: 'kunta' as const,
          unit: 'persons',
          table: '142h',
          select: {},
          bounds: [-100_000, 1_000_000] as [number, number],
          coverage: [2, 2] as [number, number],
        })),
      ],
    };
    const withMunicipalities = (names: string[]): EncodedBundle =>
      encodeBundle({
        ...statsBundleData(),
        municipalities: [
          { code: '091', name: names[0]! },
          { code: '179', name: names[1]! },
        ],
        municipalSeries: [
          kunta('population', [674_500, 146_000, 684_018, 148_000]),
          kunta('net_migration', [5_000, 1_240, 6_054, 900]),
          kunta('crimes', [60_000, 9_100, 61_000, 9_000]),
        ],
      });
    const asset = layerGz(['00100', '40100']);
    const good = withMunicipalities(['Helsinki', 'Jyväskylä']);
    const { root } = project(asset, AREAS, statsLock(good));
    const { bundle } = await checkStatistics(
      root,
      2026,
      ['00100', '40100'],
      catalogue,
      serving(asset, [], good.gz),
    );
    assert.deepEqual(
      bundle.municipalSeries?.map((x) => x.id),
      ['population', 'net_migration', 'crimes'],
    );
    assert.ok(bundle.series.every((x) => x.level === undefined));

    const renamed = withMunicipalities(['Helsinki', 'Jyväskylän kaupunki']);
    const p2 = project(asset, AREAS, statsLock(renamed));
    await assert.rejects(
      checkStatistics(p2.root, 2026, ['00100', '40100'], catalogue, serving(asset, [], renamed.gz)),
      /- municipalities: 179 is "Jyväskylän kaupunki", data\/areas\.csv says "Jyväskylä"/,
    );

    // A municipality series without its catalogue entry is reported like a postal one.
    const p3 = project(asset, AREAS, statsLock(good));
    await assert.rejects(
      checkStatistics(
        p3.root,
        2026,
        ['00100', '40100'],
        STATS_CATALOGUE,
        serving(asset, [], good.gz),
      ),
      /- kunta population: not in the catalogue/,
    );
  });

  test('Kunta level: the build writes the municipality index, value files and rates', async () => {
    // Every municipality series the Kunta metrics need, and the inputs of the rates.
    const ids = [
      ...KUNTA_METRICS.filter((m) => !m.derived).flatMap((m) =>
        FREQUENCIES.flatMap((f) => allSeries(m, f).map((id) => ({ id, f }))),
      ),
      ...['population', 'net_migration', 'crimes'].map((id) => ({ id, f: 'year' as const })),
    ];
    const kuntaSeries = ids.map(({ id, f }): SeriesData => {
      const population = id === 'population';
      return {
        id,
        level: 'kunta',
        unit: 'x',
        table: 't',
        periods: f === 'quarter' ? QUARTERS : ['2024', '2025'],
        ...(f === 'quarter' ? { freq: 'quarter' as const } : {}),
        values: Float64Array.from(
          population ? [150_000, 2_000, 150_000, 2_000] : [1240, 5, 1240, 5],
        ),
        states: Uint8Array.from([0, 0, 0, 0]),
      };
    });
    const catalogue: Catalogue = {
      ...STATS_CATALOGUE,
      series: [
        ...STATS_CATALOGUE.series,
        ...kuntaSeries.map((x) => ({
          id: x.id,
          level: 'kunta' as const,
          unit: 'x',
          table: 't',
          select: {},
          bounds: [-1_000_000, 1_000_000] as [number, number],
          coverage: [0, 2] as [number, number],
        })),
      ],
    };
    const stats = encodeBundle({
      ...statsBundleData(),
      municipalities: [
        { code: '091', name: 'Helsinki' },
        { code: '179', name: 'Jyväskylä' },
      ],
      municipalSeries: kuntaSeries,
    });
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset, AREAS, statsLock(stats));
    // Tiles of an earlier build are replaced.
    mkdirSync(join(distDir, 'data', 't-kunta-00000000'), { recursive: true });
    const tools = fakeTools();
    const calls: (readonly string[])[] = [];
    const manifest = await buildData({
      catalogue,
      root,
      distDir,
      fetch: serving(asset, [], stats.gz),
      run: (file, args) => {
        calls.push([file, ...args]);
        return tools(file, args);
      },
    });
    const parsed = parseManifest(readJson(join(distDir, 'data-manifest.json')));
    // The municipality tiles: the postal code areas merged by municipality code, then simplified
    // and tiled like the areas, into layer `kunta` with the code as the feature id.
    assert.match(
      manifest.kunta?.tiles ?? '',
      /^data\/t-kunta-[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/,
    );
    const tileDir = join(distDir, (manifest.kunta?.tiles ?? '').split('/{z}')[0] ?? '');
    assert.deepEqual(listFiles(tileDir), [join(tileDir, '4', '8', '4.pbf')]);
    assert.ok(!existsSync(join(distDir, 'data', 't-kunta-00000000')));
    assert.ok(calls.some((c) => c[0] === 'ogr2ogr' && c.includes(MERGE_SQL)));
    const kuntaTiling = calls.find((c) => c[0] === 'tippecanoe' && c.includes('kunta'));
    assert.ok(kuntaTiling?.includes('--use-attribute-for-id=kunta_id'));
    assert.ok(
      calls.some((c) => c.includes('-filter-fields') && c.includes('kunta_id=Number(kunta)')),
    );
    assert.deepEqual(parsed.kunta, manifest.kunta);
    assert.deepEqual(
      Object.keys(manifest.kunta?.metrics ?? {}),
      KUNTA_METRICS.map((m) => m.id),
    );
    assert.equal(manifest.kunta?.metrics.households_single_share, undefined);
    const rate = manifest.kunta?.metrics.net_migration_rate?.series['net_migration_rate'];
    assert.deepEqual(rate?.periods, ['2024', '2025']);
    // 1 240 ÷ 150 000 × 1 000 = 8.3 for Helsinki; 5 ÷ 2 000 × 1 000 = 2.5 for Jyväskylä.
    assert.deepEqual(readJson(join(distDir, rate?.files['2025'] ?? '')), {
      v: [8.3, 2.5],
      s: [0, 0],
    });
    assert.deepEqual(readJson(join(distDir, manifest.kunta?.areas ?? '')), {
      vintage: 2026,
      codes: ['091', '179'],
      names: ['Helsinki', 'Jyväskylä'],
    });

    // The current release has no municipality series: no Kunta level.
    const p2 = project(asset, AREAS, statsLock(STATS));
    const without = await buildData({
      catalogue: STATS_CATALOGUE,
      root: p2.root,
      distDir: p2.distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
    assert.equal(without.kunta, undefined);
    assert.ok(!readdirSync(join(p2.distDir, 'data')).some((n) => n.startsWith('t-kunta-')));

    // A municipality without a shape stops the build.
    const p3 = project(asset, AREAS, statsLock(stats));
    await assert.rejects(
      buildData({
        catalogue,
        root: p3.root,
        distDir: p3.distDir,
        fetch: serving(asset, [], stats.gz),
        run: async (file, args) => {
          const result = await tools(file, args);
          if (args.includes(MERGE_SQL)) {
            const out = args.at(-2) ?? '';
            const json = readJson<{ features: TestFeature[] }>(out);
            json.features = json.features.filter((f) => f.properties.kunta === '091');
            writeFileSync(out, JSON.stringify(json));
          }
          return result;
        },
      }),
      /municipality shapes fail 1 checks:\n- no shape for municipalities 179/,
    );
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

  test('Default metric file: the latest year of two-room flat prices is the default', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
    assert.equal(manifest.version, 3);
    assert.deepEqual(manifest.default, {
      metric: 'price_m2',
      dwellingType: 'flat2',
      period: '2025',
    });
    const price = manifest.metrics.price_m2;
    assert.equal(price?.unit, 'EUR/m2');
    assert.deepEqual(price.sources, { year: '13mu', quarter: '15is' });
    assert.deepEqual(price.dwellingTypes, ['studio', 'flat2', 'flat3', 'row']);
    const file = price.series['price_m2-flat2']?.files['2025'] ?? '';
    assert.match(file, /^data\/m\/price_m2-flat2-2025\.[0-9a-f]{8}\.json$/);
    assert.ok(existsSync(join(distDir, file)));
    assert.equal(manifest.metrics.population?.dwellingTypes, undefined);
    assert.deepEqual(manifest.metrics.population?.series['population']?.periods, ['2024']);
    assert.deepEqual(manifest.metrics.population.sources, { year: '12ey' });
    assert.deepEqual(manifest.metrics.rent_m2?.dwellingTypes, ['all', 'studio', 'flat2', 'flat3']);
    assert.deepEqual(readJson<DataManifest>(join(distDir, 'data-manifest.json')), manifest);
    // The manifest the build writes is one the app accepts.
    assert.deepEqual(parseManifest(manifest), manifest);
  });

  test('Area without a price: null value and state 3, in area index order', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
    const path = manifest.metrics.price_m2?.series['price_m2-flat2']?.files['2025'] ?? '';
    assert.deepEqual(readJson(join(distDir, path)), { v: [101, null], s: [0, 3] });
    const pop = manifest.metrics.population?.series['population']?.files['2024'] ?? '';
    // Area order: the first entry of every value file belongs to 00100, the first area.
    assert.deepEqual(readJson(join(distDir, pop)), { v: [18_000, 13_000], s: [0, 0] });
  });

  test('a year in which no area has a value gets no file and is not listed', () => {
    const dist = mkdtempSync(join(base, 'empty-year-'));
    const data = statsBundleData();
    const flat2 = data.series.find((x) => x.id === 'price_m2-flat2');
    flat2?.states.fill(3, 0, 2);
    const out = writeValueFiles(data, ['00100', '40100'], dist, PUBLISHED_METRICS);
    assert.deepEqual(out.metrics.price_m2?.series['price_m2-flat2']?.periods, ['2025']);
    assert.ok(!out.files.some((f) => f.startsWith('data/m/price_m2-flat2-2024.')));
  });

  test('Price per m² quarterly: value files, preliminary quarters and the assignment file', () => {
    const dist = mkdtempSync(join(base, 'quarterly-'));
    const out = writeValueFiles(statsBundleData(), ['00100', '40100'], dist, PUBLISHED_METRICS);
    const q = out.metrics.price_m2?.series['price_m2_q-flat2'];
    assert.deepEqual(q?.periods, QUARTERS);
    assert.deepEqual(q.preliminary, ['2026Q3']);
    assert.match(q.files['2026Q3'] ?? '', /^data\/m\/price_m2_q-flat2-2026Q3\.[0-9a-f]{8}\.json$/);
    // 00100 gets the value of its price area (state 1); 40100 lies in none.
    assert.deepEqual(readJson(join(dist, q.files['2026Q3'] ?? '')), { v: [11, null], s: [1, 3] });
    assert.match(q.zones ?? '', /^data\/z\/15is\.[0-9a-f]{8}\.json$/);
    assert.deepEqual(readJson(join(dist, q.zones ?? '')), {
      areas: [{ id: '15is_1', name: '15is area 1' }],
      z: [0, -1],
    });
    // One assignment file per table, shared by its series.
    assert.equal(out.metrics.transactions?.series['transactions_q-row']?.zones, q.zones);
    assert.match(out.metrics.rent_m2?.series['rent_m2-all']?.zones ?? '', /^data\/z\/15fa\./);
    assert.equal(listFiles(join(dist, 'data', 'z')).length, 2);
    assert.equal(q.reference, undefined);
  });

  test('two series of one table with different area assignments fail the build', () => {
    const dist = mkdtempSync(join(base, 'zones-differ-'));
    const data = statsBundleData();
    const row = data.series.find((x) => x.id === 'price_m2_q-row');
    if (row) row.z = Int32Array.from([0, 0]);
    assert.throws(
      () => writeValueFiles(data, ['00100', '40100'], dist, PUBLISHED_METRICS),
      /price_m2_q-\w+ assigns the areas differently from price_m2_q-\w+ of table 15is/,
    );
  });

  test('region series in the bundle get no value file', () => {
    const dist = mkdtempSync(join(base, 'region-'));
    const data = statsBundleData();
    const q = data.series.find((x) => x.id === 'price_m2_q-flat2');
    assert.ok(q);
    const region = { ...q, id: 'price_m2_q-flat2-region', by: 'zone' as const };
    data.series.push(region);
    const out = writeValueFiles(data, ['00100', '40100'], dist, PUBLISHED_METRICS);
    assert.ok(out.files.every((f) => !f.includes('-region')));
    assert.equal(
      listFiles(join(dist, 'data', 'm')).length + listFiles(join(dist, 'data', 'z')).length,
      out.files.length,
    );
  });

  test('a quarterly series never stands in for a yearly map series of the same id', () => {
    const dist = mkdtempSync(join(base, 'same-id-'));
    const fake = {
      id: 'population',
      unit: 'persons',
      table: '12ey',
      freq: 'quarter' as const,
      periods: ['2026Q1'],
      values: Float64Array.from([1, 1]),
      states: Uint8Array.from([0, 0]),
    };
    const data = statsBundleData();
    data.series.unshift(fake);
    const out = writeValueFiles(data, ['00100', '40100'], dist, PUBLISHED_METRICS);
    assert.deepEqual(out.metrics.population?.series['population']?.periods, ['2024']);
  });

  test('Build derives from the checked bundle: price change and shares get value files', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
    const change = manifest.metrics.price_change;
    assert.equal(change?.kind, 'change');
    assert.equal(change.derived, true);
    assert.equal(change.unit, '%');
    // 2024 is the first year, so only 2025 has a change: 101 after 100 is +1.0 %; 40100 has no
    // 2025 two-room price.
    const flat2 = change.series['price_change-flat2'];
    assert.deepEqual(flat2?.periods, ['2025']);
    assert.deepEqual(readJson(join(distDir, flat2.files['2025'] ?? '')), {
      v: [1, null],
      s: [0, 3],
    });
    // Each input is 100 + period for 00100 and 200 + period for 40100: owner / households = 100 %.
    const owner = manifest.metrics.households_owner_share?.series['households_owner_share'];
    assert.deepEqual(readJson(join(distDir, owner?.files['2024'] ?? '')), {
      v: [100, 100],
      s: [0, 0],
    });
    assert.equal(manifest.metrics.population?.kind, 'level');
    assert.equal(manifest.metrics.population.derived, undefined);
    assert.deepEqual(parseManifest(manifest), manifest);
  });

  test('Files are listed in the manifest: every reference and percentile file exists', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
    const named: string[] = [];
    for (const metric of Object.values(manifest.metrics)) {
      for (const entry of Object.values(metric.series)) {
        if (entry.zones) {
          assert.equal(entry.reference, undefined, 'quarterly series have no reference values');
          assert.ok(existsSync(join(distDir, entry.zones)), entry.zones);
          continue;
        }
        assert.ok(entry.reference, 'every yearly series has reference values');
        named.push(entry.reference, ...Object.values(entry.percentiles ?? {}));
        assert.deepEqual(Object.keys(entry.percentiles ?? {}), entry.periods);
      }
    }
    for (const path of named) assert.ok(existsSync(join(distDir, path)), path);
    const written = [
      ...listFiles(join(distDir, 'data', 'r')),
      ...listFiles(join(distDir, 'data', 'p')),
    ];
    assert.equal(written.length, named.length, 'no unlisted reference or percentile file');

    const pop = manifest.metrics.population?.series['population'];
    assert.deepEqual(readJson(join(distDir, pop?.reference ?? '')), {
      years: [2024],
      national: [15_500],
      municipalities: { '091': [null], '179': [null] },
    });
    assert.deepEqual(readJson(join(distDir, pop?.percentiles?.['2024'] ?? '')), [100, 0]);
  });

  test("Jyväskylä's file: every prefix of the area index has an area series file", async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
    assert.deepEqual(Object.keys(manifest.series ?? {}).sort(), ['00', '40']);
    for (const path of Object.values(manifest.series ?? {})) {
      assert.ok(existsSync(join(distDir, path)), path);
    }
    assert.equal(listFiles(join(distDir, 'data', 's')).length, 2, 'no unlisted area series file');
    const file = readJson<{ areas: string[]; latest: Record<string, { v: unknown[] }> }>(
      join(distDir, manifest.series?.['40'] ?? ''),
    );
    assert.deepEqual(file.areas, ['40100']);
    assert.deepEqual(file.latest['population']?.v, [13_000]);
    assert.deepEqual(parseManifest(manifest).series, manifest.series);
  });

  test('two builds of the same bundle give identical file names', async () => {
    const asset = layerGz(['00100', '40100']);
    const a = project(asset);
    const b = project(asset);
    const build = (p: { root: string; distDir: string }) =>
      buildData({ catalogue: STATS_CATALOGUE, ...p, fetch: serving(asset), run: fakeTools() });
    const [ma, mb] = [await build(a), await build(b)];
    assert.deepEqual(ma.metrics, mb.metrics);
    assert.deepEqual(
      listFiles(join(a.distDir, 'data')).map((f) => f.slice(a.distDir.length)),
      listFiles(join(b.distDir, 'data')).map((f) => f.slice(b.distDir.length)),
    );
  });

  test('Failed statistics check stops before deriving: nothing is written', async () => {
    const asset = layerGz(['00100', '40100']);
    const bad = statsBundle({ values: [999_999, 13_000] });
    const { root, distDir } = project(asset, AREAS, statsLock(bad));
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset, [], bad.gz),
        run: fakeTools(),
      }),
      /fails 1 data tests/,
    );
    assert.ok(!existsSync(join(distDir, 'data')));
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
  });

  test('Share above 100: the build fails naming the series, the year and the postal code', async () => {
    const asset = layerGz(['00100', '40100']);
    const data = statsBundleData();
    const rented = data.series.find((x) => x.id === 'households_rented');
    if (rented) rented.values[1] = 450; // 40100: 450 rented of 200 households
    const bad = encodeBundle(data);
    const { root, distDir } = project(asset, AREAS, statsLock(bad));
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset, [], bad.gz),
        run: fakeTools(),
      }),
      /derived figures fail 1 data tests:\n- households_rented_share 2024 40100: 225 is outside 0–100/,
    );
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
  });

  test('Different area order: the build fails naming the first differing position', async () => {
    const asset = layerGz(['00100', '40100']);
    const swapped = statsBundle({ areas: ['40100', '00100'] });
    const { root, distDir } = project(asset, AREAS, statsLock(swapped));
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: serving(asset, [], swapped.gz),
        run: fakeTools(),
      }),
      /statistics bundle areas differ from the area index at position 0: bundle 40100, area index 00100/,
    );
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
  });

  test('Shop release: the tiles go into k/<hash>/ and the manifest names them', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const shops = shopRelease(root);
    const calls: string[] = [];
    const tippecanoe: (readonly string[])[] = [];
    let shopMinZoom: unknown;
    const ogr: (readonly string[])[] = [];
    const tools = fakeTools();
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: shops.serving(serving(asset, calls)),
      run: (file, args) => {
        if (file === 'ogr2ogr') ogr.push(args);
        if (file === 'tippecanoe' && args.includes('-L')) {
          tippecanoe.push(args);
          const shopsPath = args.find((a) => a.startsWith('shops:'))?.slice('shops:'.length);
          shopMinZoom = readJson<{ features: { tippecanoe: unknown }[] }>(shopsPath ?? '')
            .features[0]?.tippecanoe;
        }
        return tools(file, args);
      },
    });

    assert.match(manifest.shops?.tiles ?? '', /^k\/[0-9a-f]{8}\/\{z\}\/\{x\}\/\{y\}\.pbf$/);
    assert.deepEqual(Object.keys(manifest.shops ?? {}), ['tiles', 'minKm', 'maxKm']);
    // The release has no band 0.5, so the distance control starts at 1 km.
    assert.equal(manifest.shops?.minKm, 1);
    assert.deepEqual(
      parseManifest(readJson(join(distDir, 'data-manifest.json'))).shops,
      manifest.shops,
    );
    const dir = join(distDir, (manifest.shops?.tiles ?? '').split('/{z}')[0] ?? '');
    assert.deepEqual(listFiles(dir), [join(dir, '4', '8', '4.pbf')]);
    assert.ok(calls.includes(shops.urls[0] ?? '') && calls.includes(shops.urls[1] ?? ''));
    // One tippecanoe run with both layers; the shops carry their minimum zoom.
    assert.equal(tippecanoe.length, 1);
    const args = tippecanoe[0] ?? [];
    const layers = args.filter((_, i) => args[i - 1] === '-L');
    assert.deepEqual(
      layers.map((l) => l.split(':')[0]),
      ['zones', 'shops'],
    );
    assert.deepEqual(shopMinZoom, { minzoom: 8 });
    // The zones are cut along the area borders once, and the cut zones are kept for next time.
    const zonesPath = layers[0]?.slice('zones:'.length) ?? '';
    assert.match(zonesPath, /\.cache\/shop-split\/zones\.[0-9a-f]{16}\.geojson$/);
    assert.equal(readFileSync(zonesPath, 'utf8'), SPLIT_ZONES);
    assert.deepEqual(ogr.filter((a) => a.includes(SPLIT_SQL)).length, 1);
    await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: shops.serving(serving(asset)),
      run: (file, args) => {
        if (file === 'ogr2ogr') ogr.push(args);
        return tools(file, args);
      },
    });
    assert.deepEqual(ogr.filter((a) => a.includes(SPLIT_SQL)).length, 1);
    // The about view's sources file names the same release.
    assert.deepEqual(parseSources(readJson(join(distDir, manifest.sources ?? ''))).shops, {
      tag: SHOPS_TAG,
      osm: '2026-12-18T21:21:19Z',
      count: 1,
      url: `https://github.com/o/r/releases/tag/${SHOPS_TAG}`,
    });
  });

  test('Shop release with band 0.5: the manifest says the shortest distance is 0.5 km', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const shops = shopRelease(root, {
      kms: [0.5, ...Array.from({ length: 21 }, (_, i) => i + 1)],
    });
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: shops.serving(serving(asset)),
      run: fakeTools(),
    });
    assert.equal(manifest.shops?.minKm, 0.5);
    assert.equal(parseManifest(readJson(join(distDir, 'data-manifest.json'))).shops?.minKm, 0.5);
  });

  test('Shop release with the shared distances: the manifest says 0.25 to 10 km', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const shops = shopRelease(root, { kms: [0.25, 0.5, 1, 2, 3, 4, 5, 10, 21] });
    await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: shops.serving(serving(asset)),
      run: fakeTools(),
    });
    const { minKm, maxKm } = parseManifest(readJson(join(distDir, 'data-manifest.json'))).shops!;
    assert.deepEqual([minKm, maxKm], [0.25, 10]);
  });

  test('Tampered shop asset: the build fails naming it and writes no manifest', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const shops = shopRelease(root);
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: shops.serving(serving(asset), 'shops.zones.geojson.gz'),
        run: fakeTools(),
      }),
      /layer asset shops\.zones\.geojson\.gz does not match the lock file/,
    );
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
    assert.ok(!existsSync(join(distDir, 'k')));
  });

  test('Shop release failing its checks stops the build', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const shops = shopRelease(root, { count: 5 });
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: shops.serving(serving(asset)),
        run: fakeTools(),
      }),
      /layer release layers-2026-12-19-00000000 fails 1 checks:\n- shops: 1 places, the lock file says 5/,
    );
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
  });

  test('Layer release: one tile set per layer; a missing layer is left out', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const tools = fakeTools();
    const tippecanoe: (readonly string[])[] = [];
    let cuts = 0;
    const build = (release: ReturnType<typeof layerRelease>) =>
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: release.serving(serving(asset)),
        run: async (file, args) => {
          if (file === 'ogr2ogr' && args.includes(SPLIT_SQL)) cuts += 1;
          const result = await tools(file, args);
          if (file === 'tippecanoe' && args.includes('-L')) {
            tippecanoe.push(args);
            // Tiles of its own for each layer, as with real data.
            const id = args.at(-1)?.split(':')[0] ?? '';
            const out = args[args.indexOf('-e') + 1] ?? '';
            writeFileSync(join(out, '4', '8', '4.pbf'), id);
          }
          return result;
        },
      });

    const manifest = await build(layerRelease(root, ['shops', 'school', 'daycare']));
    const sourceLayers = tippecanoe.map((args) =>
      args.filter((_, i) => args[i - 1] === '-L').map((l) => l.split(':')[0]),
    );
    assert.deepEqual(sourceLayers, [
      ['zones', 'shops'],
      ['zones', 'school'],
      ['zones', 'daycare'],
    ]);
    for (const args of tippecanoe) {
      assert.deepEqual(args.slice(0, LAYER_TILE_ARGS.length), LAYER_TILE_ARGS);
    }
    const parsed = parseManifest(readJson(join(distDir, 'data-manifest.json')));
    for (const id of ['shops', 'school', 'daycare'] as const) {
      assert.deepEqual(parsed[id], manifest[id]);
      assert.equal(parsed[id]?.minKm, 1);
      const dir = join(distDir, (parsed[id]?.tiles ?? '').split('/{z}')[0] ?? '');
      assert.equal(readFileSync(join(dir, '4', '8', '4.pbf'), 'utf8'), id);
    }
    assert.equal(parsed.upper, undefined);
    assert.equal(readdirSync(join(distDir, 'k')).length, 3);
    // The about view's sources file names the layer release.
    const sources = parseSources(readJson(join(distDir, manifest.sources ?? '')));
    assert.equal(sources.shops?.tag, LAYERS_TAG);
    // The register year, the read date and the counts are those of the lock file.
    assert.deepEqual(sources.places, {
      tag: LAYERS_TAG,
      osm: '2027-01-02T21:21:19Z',
      url: `https://github.com/o/r/releases/tag/${LAYERS_TAG}`,
      schools: { year: 2025, school: 1, upper: 0 },
      daycares: { read: '2027-01-03', count: 1 },
    });
    // A release without stations and stops says nothing of them.
    assert.equal(sources.transit, undefined);
    assert.equal(parsed.rail, undefined);
    assert.equal(parsed.tram, undefined);

    // Every layer's cut zones are kept for the next build; those of a dropped layer are removed.
    assert.equal(cuts, 3);
    await build(layerRelease(root, ['shops', 'school', 'daycare']));
    assert.equal(cuts, 3);
    const fewer = await build(layerRelease(root, ['shops', 'school']));
    assert.equal(cuts, 3);
    assert.equal(fewer.daycare, undefined);
    assert.equal(readdirSync(join(distDir, 'k')).length, 2);
    assert.equal(readdirSync(join(root, '.cache', 'shop-split')).length, 2);
  });

  /** Builds a release with the layers `ids`; the tile layers of each tile set that was made. */
  async function transitBuild(ids: readonly string[]) {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const tools = fakeTools();
    const sets: (string | undefined)[][] = [];
    const lowered: boolean[] = [];
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: layerRelease(root, ids).serving(serving(asset)),
      run: async (file, args) => {
        if (file === 'tippecanoe' && args.includes('-L')) {
          sets.push(args.filter((_, i) => args[i - 1] === '-L').map((l) => l.split(':')[0]));
          lowered.push(args.includes(SHARED_TILE_BYTES));
        }
        return tools(file, args);
      },
    });
    const parsed = parseManifest(readJson(join(distDir, 'data-manifest.json')));
    const sources = parseSources(readJson(join(distDir, manifest.sources ?? '')));
    return { parsed, sources, sets, lowered };
  }

  const TRANSIT_SOURCE = {
    tag: LAYERS_TAG,
    osm: '2027-01-02T21:21:19Z',
    url: `https://github.com/o/r/releases/tag/${LAYERS_TAG}`,
    read: '2027-01-03',
  };

  test('Public transport: stations, metro and tram share their tiles, and buses have their own', async () => {
    const { parsed, sources, sets, lowered } = await transitBuild([
      'shops',
      'rail',
      'metro',
      'tram',
      'bus',
    ]);
    assert.deepEqual(sets, [
      ['zones', 'shops'],
      ['rail-zones', 'rail', 'metro-zones', 'metro', 'tram-zones', 'tram'],
      ['zones', 'bus'],
    ]);
    // Only the shared set has the lower size from which a tile loses detail.
    assert.deepEqual(lowered, [false, true, false]);
    const { rail, metro, tram, bus } = parsed;
    assert.ok(rail && metro && tram && bus);
    assert.deepEqual(
      [rail.zones, metro.zones, tram.zones],
      ['rail-zones', 'metro-zones', 'tram-zones'],
    );
    assert.deepEqual([metro.tiles, tram.tiles], [rail.tiles, rail.tiles]);
    assert.equal(bus.zones, undefined);
    // The read date and the counts are those of the lock file.
    assert.deepEqual(sources.transit, { ...TRANSIT_SOURCE, rail: 1, metro: 1, tram: 1, bus: 1 });
    assert.equal(sources.places, undefined);
  });

  test('A release with metro and tram as one layer: only the stations are built', async () => {
    const { parsed, sources, sets } = await transitBuild(['shops', 'rail', 'tram']);
    assert.deepEqual(sets, [
      ['zones', 'shops'],
      ['rail-zones', 'rail'],
    ]);
    assert.ok(parsed.rail);
    assert.deepEqual([parsed.metro, parsed.tram, parsed.bus], [undefined, undefined, undefined]);
    assert.deepEqual(sources.transit, { ...TRANSIT_SOURCE, rail: 1 });
  });

  test('Tampered layer asset: the build fails naming it and writes no manifest', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const release = layerRelease(root, ['shops', 'school']);
    await assert.rejects(
      buildData({
        catalogue: STATS_CATALOGUE,
        root,
        distDir,
        fetch: release.serving(serving(asset), 'school.zones.geojson.gz'),
        run: fakeTools(),
      }),
      /layer asset school\.zones\.geojson\.gz does not match the lock file/,
    );
    assert.ok(!existsSync(join(distDir, 'data-manifest.json')));
    assert.ok(!existsSync(join(distDir, 'k')));
  });

  test('without a layer lock file the manifest has no layers', async () => {
    const asset = layerGz(['00100', '40100']);
    const { root, distDir } = project(asset);
    const manifest = await buildData({
      catalogue: STATS_CATALOGUE,
      root,
      distDir,
      fetch: serving(asset),
      run: fakeTools(),
    });
    assert.equal(manifest.shops, undefined);
    assert.ok(!existsSync(join(distDir, 'k')));
  });

  test('a different tippecanoe version stops the build', async () => {
    await assert.rejects(
      checkTippecanoe(fakeTools('tippecanoe v2.49.0')),
      /tippecanoe v2\.53\.0 is required, found v2\.49\.0/,
    );
  });
});
