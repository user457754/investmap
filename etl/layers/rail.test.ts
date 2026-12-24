import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { fakeFetch, instantSleep } from '../test-fetch.ts';
import { writeTimetable } from './fixture-sources.ts';
import type { TransitPlace } from './places-merge.ts';
import {
  fetchRail,
  parseStationCountries,
  RAIL_STATIONS_URL,
  RAIL_TIMETABLE_URL,
  railKind,
  railLayer,
  type RailRead,
  readRail,
} from './rail.ts';

const RUN = '2026-12-24';
const LIST = JSON.parse(
  readFileSync(join(import.meta.dirname, 'fixtures', 'rail-stations.json'), 'utf8'),
) as unknown;

let dir: string;
let zip: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rail-'));
  zip = join(dir, 'a.zip');
  writeTimetable(zip, 'rail');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test('keeps served Finnish stations and tells what was left out', async () => {
  const read = await readRail(zip, parseStationCountries(LIST), RUN);
  // Laihia is passed without boarding or alighting, so it is in no list.
  assert.deepEqual(
    read.places.map((p) => [p.id, p.name, p.kind, p.source, p.days]),
    [
      ['digitraffic:TK', 'Tervajoki', 'juna-asema', 'digitraffic', 30],
      ['digitraffic:TPE', 'Tampere', 'juna-asema', 'digitraffic', 30],
    ],
  );
  assert.deepEqual(
    read.rare.map((p) => [p.name, p.days]),
    [['Hamina', 5]],
  );
  assert.deepEqual(
    read.abroad.map((p) => p.name),
    ['Haaparanta pohjoinen'],
  );
  assert.equal(read.source.lastDay, '2027-12-31');
});

test('a served station missing from the station list fails, naming it', async () => {
  const countries = parseStationCountries(LIST);
  countries.delete('TK');
  await assert.rejects(readRail(zip, countries, RUN), /station Tervajoki \(digitraffic:TK\)/);
});

test('fetches both with the Digitraffic header and leaves no download behind', async () => {
  const { fetch, calls } = fakeFetch(({ url }) =>
    url === RAIL_STATIONS_URL ? Response.json(LIST) : new Response(readFileSync(zip)),
  );
  const work = join(dir, 'work');
  const read = await fetchRail(work, RUN, { fetch });
  assert.equal(read.places.length, 2);
  assert.deepEqual(
    calls.map((c) => [c.url, c.headers.get('digitraffic-user')]),
    [
      [RAIL_STATIONS_URL, USER_AGENT],
      [RAIL_TIMETABLE_URL, USER_AGENT],
    ],
  );
  assert.deepEqual(readdirSync(work), []);
});

test('a failed download names the source', async () => {
  const { sleep } = instantSleep();
  const { fetch } = fakeFetch(() => new Response('down', { status: 503 }));
  await assert.rejects(
    fetchRail(dir, RUN, { fetch, sleep }),
    /Fintraffic \/ digitraffic\.fi timetable: .*503/,
  );
});

test('only train route types count, and a malformed station list fails', () => {
  assert.deepEqual([2, 102, 109, 117].map(railKind), Array(4).fill('juna-asema'));
  assert.deepEqual([0, 1, 3, 99, 118, 714].map(railKind), Array(6).fill(undefined));
  assert.throws(() => parseStationCountries({}), /not a list/);
  assert.throws(() => parseStationCountries([{ stationShortCode: 'X' }]), /without a short code/);
});

test('the count is checked against its bounds and the locked release', () => {
  const layer = railLayer({ places: [] as TransitPlace[] } as RailRead);
  const check = (n: number, previous?: number) =>
    layer.check(Array<TransitPlace>(n).fill({} as TransitPlace), previous);
  assert.deepEqual(check(195, 195), []);
  assert.match(check(174).join(), /174 railway stations; expected between 175 and 230/);
  assert.match(check(231).join(), /231 railway stations/);
  assert.match(check(176, 200).join(), /12\.0 % fewer than the 200/);
});
