import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { fakeFetch, instantSleep } from '../test-fetch.ts';
import {
  BUS_CITIES,
  BUS_TIMETABLE_URL,
  busKind,
  checkBus,
  cityStops,
  fetchBus,
  withoutDirection,
} from './bus.ts';
import { writeTimetable } from './fixture-sources.ts';
import type { TransitPlace } from './places-merge.ts';

const RUN = '2026-12-24';
let dir: string;
let zip: Buffer;
let sha256: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bus-'));
  writeTimetable(join(dir, 'a.zip'), 'bus');
  zip = readFileSync(join(dir, 'a.zip'));
  sha256 = createHash('sha256').update(zip).digest('hex');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The timetable's address, with the published checksums in the order they are asked for. */
function published(...sums: string[]): typeof fetch {
  return fakeFetch(({ url }) => {
    if (url === BUS_TIMETABLE_URL) return new Response(new Uint8Array(zip));
    if (url !== `${BUS_TIMETABLE_URL}.sha256`) return new Response('no', { status: 404 });
    return new Response(`${sums.length > 1 ? sums.shift() : sums[0]}  finland_gtfs.zip\n`);
  }).fetch;
}

test('keeps the stops of regular buses, one per place, without the direction letter', async () => {
  const work = join(dir, 'work');
  const read = await fetchBus(work, RUN, { fetch: published(sha256) });
  // Not the stops of only a school bus, a bus on demand or a ferry, nor one the bus drives past.
  assert.deepEqual(
    read.places.map((p) => [p.id, p.name]),
    [
      ['fintraffic:FSR:Quay:101', 'Autiosillantie'],
      ['fintraffic:FSR:Quay:103', 'Koulu'],
      ['fintraffic:FSR:Quay:104', 'Koulu'],
      ['fintraffic:FSR:Quay:105', 'Rinne MH'],
      ['fintraffic:FSR:StopPlace:9', 'Matkakeskus'],
    ],
  );
  assert.ok(read.places.every((p) => p.kind === 'bussipysäkki' && p.source === 'fintraffic'));
  assert.equal(read.rare, 1);
  assert.deepEqual(
    read.abroad.map((p) => p.name),
    ['Kielikoulu Haaparanta'],
  );
  assert.equal(read.source.lastDay, '2027-06-30');
  assert.deepEqual(readdirSync(work), []);
});

test('a file with another checksum than the published one fails, named', async () => {
  const work = join(dir, 'work');
  await assert.rejects(
    fetchBus(work, RUN, { fetch: published('0'.repeat(64)) }),
    /^Error: Fintraffic's national timetable: the download has SHA-256 [0-9a-f]{64}, the published one is 0{64}$/,
  );
  assert.deepEqual(readdirSync(work), []);
  await assert.rejects(fetchBus(work, RUN, { fetch: published('moved') }), /no SHA-256 in/);
});

test('a file replaced between the checksum and the download is accepted', async () => {
  const read = await fetchBus(dir, RUN, { fetch: published('0'.repeat(64), sha256) });
  assert.equal(read.places.length, 5);
});

test('a source that is down fails the read, named', async () => {
  const { sleep } = instantSleep();
  const down = fakeFetch(() => new Response('down', { status: 503 })).fetch;
  await assert.rejects(fetchBus(dir, RUN, { fetch: down, sleep }), /national timetable: .*503/);
});

test('route types: buses and coaches, not school buses or buses on demand', () => {
  assert.deepEqual([3, 200, 299, 700, 701, 799].map(busKind), Array(6).fill('bussipysäkki'));
  assert.deepEqual([0, 1, 2, 4, 109, 712, 715, 800, 900].map(busKind), Array(9).fill(undefined));
});

test('only a direction letter at the end is removed', () => {
  assert.equal(withoutDirection('Autiosillantie P'), 'Autiosillantie');
  assert.equal(withoutDirection('Kappelin salmi L'), 'Kappelin salmi');
  for (const name of ['Terminaali A', 'Rinne MH', 'P', 'Tori', 'Linja E3']) {
    assert.equal(withoutDirection(name), name);
  }
});

test('the total, the drop and each city have their bounds', () => {
  const cities = BUS_CITIES.map((city) => ({ ...city, count: city.minimum }));
  assert.deepEqual(checkBus(37_800, cities, 37_900), []);
  assert.deepEqual(checkBus(31_999, cities, undefined), [
    '31999 bus stops; expected between 32000 and 45000',
  ]);
  assert.equal(checkBus(45_001, cities, undefined).length, 1);
  assert.match(checkBus(33_000, cities, 37_900).join(), /33000 bus stops is 12\.9 % fewer/);
  for (const { code, name, minimum } of BUS_CITIES) {
    assert.ok(minimum > 0, name);
    const short = cities.map((c) => (c.code === code ? { ...c, count: 0 } : c));
    assert.deepEqual(checkBus(37_800, short, undefined), [
      `0 bus stops in ${name}; expected at least ${minimum}`,
    ]);
  }
});

test('stops are counted by the municipality they are in', () => {
  const at = (lon: number) => ({ lon, lat: 62 }) as TransitPlace;
  const counts = cityStops([at(1), at(1), at(2), at(3)], (lon) =>
    lon === 1 ? '853' : lon === 2 ? '009' : null,
  );
  assert.deepEqual(
    counts.filter((c) => c.count > 0).map((c) => [c.name, c.count]),
    [['Turku', 2]],
  );
  assert.equal(counts.length, 10);
});
