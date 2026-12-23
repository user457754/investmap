import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  type BuildingsLock,
  buildingsReleaseTag,
  buildingsReleaseTitle,
  bundleAssetName,
  formatBuildingsLock,
  lockSeriesProblems,
  parseBuildingsLock,
} from './lock.ts';
import { PERMIT_FILTER, PERMIT_ITEMS_URL } from './permits.ts';
import { buildingSeries } from './series.ts';

const CONTENT = '0123abcd'.repeat(8);
const HEX = 'f'.repeat(64);
const TAG = 'buildings-2026-12-23-0123abcd';
const RELEASE = `https://github.com/owner/repo/releases/download/${TAG}`;

const LOCK: BuildingsLock = {
  tag: TAG,
  package: {
    url: 'https://paikkatiedot.ymparisto.fi/geoserver/www/open_building.csv.gz',
    lastModified: 'Tue, 22 Dec 2026 05:01:39 GMT',
    bytes: 290_918_895,
    sha256: '9425c5ef5c76e9d09955c4b83ec534060e18c50f1bad7858c64a862f9523ca41',
  },
  permits: { url: PERMIT_ITEMS_URL, filter: PERMIT_FILTER, features: 14_718 },
  vintage: 2026,
  contentSha256: CONTENT,
  assets: [
    {
      name: 'buildings.0123abcd.json.gz',
      url: `${RELEASE}/buildings.0123abcd.json.gz`,
      sha256: HEX,
      bytes: 56_861,
    },
    {
      name: 'permits.geojson.gz',
      url: `${RELEASE}/permits.geojson.gz`,
      sha256: HEX,
      bytes: 400_000,
    },
    { name: 'summary.json', url: `${RELEASE}/summary.json`, sha256: HEX, bytes: 25_296 },
  ],
  series: buildingSeries(2026).map((s) => ({
    id: s.id,
    periods: s.periods === 'yearly' ? ['2010', '2025'] : ['2026', '2026'],
    latestOk: 2985,
    sha256: HEX,
  })),
};

type Fields = Record<string, unknown>;
/** A lock as plain JSON, for spoiling one field at a time. */
type Raw = Fields & { package: Fields; permits: Fields; assets: Fields[]; series: Fields[] };

const clone = (): Raw => JSON.parse(formatBuildingsLock(LOCK)) as Raw;

test('the tag, title and bundle name come from the date and the content SHA-256', () => {
  assert.equal(buildingsReleaseTag(new Date('2026-12-23T04:00:00Z'), CONTENT), TAG);
  assert.equal(buildingsReleaseTitle(TAG), 'Buildings 2026-12-23');
  assert.equal(bundleAssetName(CONTENT), 'buildings.0123abcd.json.gz');
});

test('a lock survives a round trip', () => {
  const text = formatBuildingsLock(LOCK);
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(parseBuildingsLock(JSON.parse(text), 'lock'), LOCK);
});

test('each malformed field fails naming it', () => {
  const cases: [string, (o: Raw) => void, RegExp][] = [
    [
      'not an object',
      (o) => Object.keys(o).forEach((k) => Reflect.deleteProperty(o, k)),
      /lock: bad tag/,
    ],
    ['tag', (o) => (o.tag = 'shops-2026-12-23-0123abcd'), /lock: bad tag/],
    ['tag hash', (o) => (o.tag = 'buildings-2026-12-23-deadbeef'), /does not match contentSha256/],
    ['contentSha256', (o) => (o.contentSha256 = 'abc'), /bad contentSha256/],
    ['package', (o) => Reflect.deleteProperty(o, 'package'), /no package/],
    ['package url', (o) => (o.package.url = 'http://x'), /package: bad url/],
    ['package date', (o) => (o.package.lastModified = 'yesterday'), /package: bad lastModified/],
    ['package size', (o) => (o.package.bytes = 0), /package: bad size/],
    ['package sha', (o) => (o.package.sha256 = 'x'), /package: bad sha256/],
    ['permits', (o) => Reflect.deleteProperty(o, 'permits'), /no permits/],
    ['permit filter', (o) => (o.permits.filter = ''), /permits: no filter/],
    ['permit count', (o) => (o.permits.features = -1), /permits: bad feature count/],
    ['vintage', (o) => (o.vintage = 26), /bad vintage/],
    ['assets', (o) => (o.assets = []), /no assets/],
    ['asset url', (o) => (o.assets[1]!.url = 'ftp://x'), /asset 1: bad url/],
    ['asset size', (o) => (o.assets[2]!.bytes = 1.5), /asset 2: bad size/],
    ['bundle asset', (o) => o.assets.shift(), /no asset buildings.0123abcd.json.gz/],
    ['summary asset', (o) => o.assets.pop(), /no asset summary.json/],
    ['series', (o) => (o.series = []), /no series/],
    [
      'series periods',
      (o) => (o.series[4]!.periods = ['2025', '2010']),
      /series dwellings_completed: bad periods/,
    ],
    [
      'series count',
      (o) => (o.series[0]!.latestOk = null),
      /series building_year_median: bad latestOk/,
    ],
    ['series sha', (o) => (o.series[7]!.sha256 = ''), /series supply_share: bad sha256/],
  ];
  for (const [what, spoil, message] of cases) {
    const lock = clone();
    spoil(lock);
    assert.throws(() => parseBuildingsLock(lock, 'lock'), message, what);
  }
  assert.throws(() => parseBuildingsLock([], 'lock'), /lock: not an object/);
});

test('the series must be exactly the building series in their order', () => {
  const ids = buildingSeries(2026).map((s) => s.id);
  assert.deepEqual(lockSeriesProblems(LOCK, ids), []);
  const swapped = { ...LOCK, series: [LOCK.series[1]!, LOCK.series[0]!, ...LOCK.series.slice(2)] };
  assert.match(
    lockSeriesProblems(swapped, ids)[0] ?? '',
    /^series are dwellings_built_2000_share, building_year_median/,
  );
  assert.equal(lockSeriesProblems({ ...LOCK, series: LOCK.series.slice(1) }, ids).length, 1);
});
