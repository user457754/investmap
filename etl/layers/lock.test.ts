import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  comparableCounts,
  formatLayersLock,
  layersReleaseTag,
  layersReleaseTitle,
  lockedSources,
  parseLayersLock,
  pointsAssetName,
  SUMMARY_ASSET,
  zonesAssetName,
  type LayersLock,
} from './lock.ts';
import { contentSha256, writeShops, writeSummary, writeZones, type Asset } from './polygons.ts';
import type { Shop } from './select.ts';

const DAY = new Date('2026-12-23T10:00:00Z');

const SHOPS: Shop[] = [
  {
    type: 'node',
    id: 1,
    kind: 'supermarket',
    name: 'S-market',
    chain: 'S-market',
    lon: 25.7,
    lat: 62.2,
  },
  {
    type: 'way',
    id: 2,
    kind: 'convenience',
    name: undefined,
    chain: undefined,
    lon: 25.8,
    lat: 62.3,
  },
];

const ZONES = [
  JSON.stringify({
    type: 'Feature',
    properties: { km: 4 },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [25.7, 62.2],
          [25.8, 62.2],
          [25.8, 62.3],
          [25.7, 62.2],
        ],
      ],
    },
  }),
].join('\n');

/** Writes one layer release the way the pipeline does, into a fresh directory. */
async function release(summary: unknown, shops = SHOPS): Promise<{ dir: string; assets: Asset[] }> {
  const dir = mkdtempSync(join(tmpdir(), 'layers-release-'));
  const geojsonl = join(dir, 'zones.geojsonl');
  writeFileSync(geojsonl, ZONES);
  const assets = [
    writeShops(dir, pointsAssetName('shops'), shops),
    await writeZones(dir, zonesAssetName('shops'), geojsonl, [1]),
    writeSummary(dir, summary),
  ];
  return { dir, assets };
}

test('asset names: points and zones per layer, one summary', async () => {
  assert.equal(pointsAssetName('shops'), 'shops.points.geojson.gz');
  assert.equal(zonesAssetName('daycare'), 'daycare.zones.geojson.gz');
  const { dir, assets } = await release({ a: 1 });
  try {
    assert.deepEqual(
      assets.map((a) => a.name),
      ['shops.points.geojson.gz', 'shops.zones.geojson.gz', SUMMARY_ASSET],
    );
    assert.ok(assets.every((a) => a.path === join(dir, a.name)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the tag is layers-<UTC date>-<8 hex digits of the hash over all assets>', () => {
  const sha = 'ab12cd34'.padEnd(64, '0');
  assert.equal(layersReleaseTag(DAY, sha), 'layers-2026-12-23-ab12cd34');
  assert.equal(layersReleaseTitle('layers-2026-12-23-ab12cd34'), 'Distance layers 2026-12-23');
});

test('two identical runs give the same tag, and a change in any asset changes it', async () => {
  const runs = await Promise.all([
    release({ a: 1 }),
    release({ a: 1 }),
    release({ a: 2 }),
    release({ a: 1 }, SHOPS.slice(0, 1)),
  ]);
  try {
    const [first, second, otherSummary, otherPoints] = runs.map((r) =>
      layersReleaseTag(DAY, contentSha256(r.assets)),
    );
    assert.equal(second, first);
    assert.notEqual(otherSummary, first);
    assert.notEqual(otherPoints, first);
    // Byte-identical files too, not only the same content hashes.
    assert.deepEqual(
      runs[1].assets.map((a) => [a.name, a.sha256, a.bytes]),
      runs[0].assets.map((a) => [a.name, a.sha256, a.bytes]),
    );
  } finally {
    for (const r of runs) rmSync(r.dir, { recursive: true, force: true });
  }
});

test('the hash covers asset names, so a renamed asset changes the tag', () => {
  const asset = (name: string): Asset => ({
    name,
    path: name,
    contentSha256: 'c'.repeat(64),
    sha256: 's'.repeat(64),
    bytes: 1,
  });
  assert.notEqual(
    contentSha256([asset('shops.points.geojson.gz')]),
    contentSha256([asset('shops.geojson.gz')]),
  );
});

const HEX = (c: string): string => c.repeat(64);

function lock(): LayersLock {
  const asset = (name: string, c: string) => ({
    name,
    url: `https://github.com/o/r/releases/download/layers-2026-12-23-ab12cd34/${name}`,
    sha256: HEX(c),
    bytes: 10,
  });
  return {
    tag: 'layers-2026-12-23-ab12cd34',
    osm: '2026-12-22T21:21:19Z',
    layers: { shops: 2850 },
    contentSha256: HEX('a'),
    assets: [
      asset('shops.points.geojson.gz', 'b'),
      asset('shops.zones.geojson.gz', 'c'),
      asset('summary.json', 'd'),
    ],
  };
}

test('the layer lock round-trips', () => {
  const text = formatLayersLock(lock());
  assert.deepEqual(parseLayersLock(JSON.parse(text), 'lock'), lock());
  assert.ok(text.endsWith('}\n'));
});

/** The lock of a release with all six layers. */
function fullLock(): LayersLock {
  const l = lock();
  const [points, zones, summary] = l.assets;
  const named = (id: string) =>
    [points!, zones!].map((a) => ({ ...a, name: a.name.replace('shops', id) }));
  const ids = ['shops', 'school', 'upper', 'daycare', 'rail', 'tram'];
  return {
    ...l,
    layers: { shops: 2850, school: 1965, upper: 373, daycare: 3441, rail: 195, tram: 241 },
    schoolYear: 2025,
    ptvRead: '2026-12-23',
    transitRead: '2026-12-24',
    assets: [...ids.flatMap(named), summary!],
  };
}

test('the register year and the read dates of PTV and the timetables are in the lock of a release with those layers', () => {
  const full = fullLock();
  assert.deepEqual(parseLayersLock(JSON.parse(formatLayersLock(full)), 'lock'), full);
  const sources = {
    schools: { year: 2025 },
    ptv: { readDate: '2026-12-23' },
    transit: { readDate: '2026-12-24' },
  };
  assert.deepEqual(lockedSources(full.layers, sources), {
    schoolYear: 2025,
    ptvRead: '2026-12-23',
    transitRead: '2026-12-24',
  });
  assert.deepEqual(lockedSources({ shops: 1 }, sources), {});
  assert.deepEqual(lockedSources({ tram: 1 }, sources), { transitRead: '2026-12-24' });
  assert.deepEqual(lockedSources({ shops: 1 }), {});
  for (const [bad, error] of [
    [{ schoolYear: undefined }, /lock: bad school register year/],
    [{ schoolYear: '2025' }, /bad school register year/],
    [{ ptvRead: undefined }, /bad PTV read date/],
    [{ ptvRead: '23.12.2026' }, /bad PTV read date/],
    [{ transitRead: undefined }, /bad timetable read date/],
    [{ transitRead: '2026-13-24' }, /bad timetable read date/],
  ] as const) {
    assert.throws(() => parseLayersLock({ ...full, ...bad }, 'lock'), error);
  }
  assert.throws(() => parseLayersLock({ ...lock(), ptvRead: '2026-12-23' }, 'lock'), /PTV/);
  assert.throws(
    () => parseLayersLock({ ...lock(), transitRead: '2026-12-24' }, 'lock'),
    /bad timetable read date/,
  );
});

test('a malformed layer lock fails naming the problem', () => {
  const cases: [string, (l: Record<string, unknown>) => void, RegExp][] = [
    ['shop tag', (l) => (l.tag = 'shops-2026-12-23-ab12cd34'), /lock: bad tag/],
    ['no osm', (l) => (l.osm = ''), /no OpenStreetMap timestamp/],
    ['no layers', (l) => (l.layers = {}), /no layers/],
    ['layers list', (l) => (l.layers = [1]), /no layers/],
    ['bad id', (l) => (l.layers = { Shops: 1 }), /bad layer id "Shops"/],
    ['bad count', (l) => (l.layers = { shops: -1 }), /bad count for layer shops/],
    ['bad content', (l) => (l.contentSha256 = 'x'), /bad contentSha256/],
    ['no assets', (l) => (l.assets = []), /no assets/],
    [
      'missing zones',
      (l) => (l.assets = (l.assets as { name: string }[]).filter((a) => !a.name.includes('zones'))),
      /no asset shops\.zones\.geojson\.gz/,
    ],
    [
      'missing summary',
      (l) => (l.assets = (l.assets as { name: string }[]).filter((a) => a.name !== 'summary.json')),
      /no asset summary\.json/,
    ],
    ['bad url', (l) => ((l.assets as { url: string }[])[0]!.url = 'http://x'), /asset 0: bad url/],
  ];
  for (const [what, change, error] of cases) {
    const l = structuredClone(lock()) as unknown as Record<string, unknown>;
    change(l);
    assert.throws(() => parseLayersLock(l, 'lock'), error, what);
  }
});

test('the tram count of a release without a metro layer is not compared: it had both', () => {
  assert.deepEqual(comparableCounts({ rail: 195, tram: 241 }), { rail: 195 });
  const split = { rail: 195, metro: 30, tram: 211 };
  assert.deepEqual(comparableCounts(split), split);
});
