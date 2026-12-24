import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { writeZip } from '../test-zip.ts';
import { dayCount, readTimetable, zipCsv, zipNames } from './gtfs.ts';

let dir: string;
let zip: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gtfs-'));
  zip = join(dir, 'a.zip');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function rowsOf(...args: Parameters<typeof zipCsv>): Promise<string[][]> {
  const rows: string[][] = [];
  for await (const row of zipCsv(...args)) rows.push(row);
  return rows;
}

describe('zipCsv', () => {
  test('reads a named file with a byte order mark, quotes and an absent optional column', async () => {
    writeZip(zip, { 'other.txt': 'x\n1\n', 'a.txt': '\uFEFFid,name\r\n1,"Kamppi, M"\r\n' });
    assert.deepEqual([...zipNames(zip)], ['other.txt', 'a.txt']);
    assert.deepEqual(await rowsOf(zip, 'a.txt', ['name', 'id'], ['parent']), [
      ['Kamppi, M', '1', ''],
    ]);
  });

  test('a missing file and a missing column fail, naming them', async () => {
    writeZip(zip, { 'a.txt': 'id\n1\n' });
    await assert.rejects(rowsOf(zip, 'b.txt', ['id']), /b\.txt: unzip failed/);
    await assert.rejects(rowsOf(zip, 'a.txt', ['name']), /a\.txt: .*lacks column\(s\): name/);
  });

  test('a damaged zip fails', async () => {
    writeFileSync(zip, 'not a zip');
    assert.throws(() => zipNames(zip), /not a readable zip/);
    writeZip(zip, { 'a.txt': 'id\n1\n' });
    const bytes = readFileSync(zip);
    bytes.write('2', bytes.indexOf('id\n1') + 3);
    writeFileSync(zip, bytes);
    await assert.rejects(rowsOf(zip, 'a.txt', ['id']), /a\.txt: unzip failed: .*bad CRC/s);
  });

  test('without unzip the error says what to install', async () => {
    writeZip(zip, { 'a.txt': 'id\n1\n' });
    const path = process.env.PATH;
    process.env.PATH = dir;
    try {
      assert.throws(() => zipNames(zip), /install the unzip package/);
      await assert.rejects(rowsOf(zip, 'a.txt', ['id']), /install the unzip package/);
    } finally {
      process.env.PATH = path;
    }
  });
});

const RUN = '2026-12-24'; // a Thursday
const kindOf = (type: number) =>
  type === 1 ? 'metro' : type === 0 || type === 900 ? 'tram' : undefined;

/** One line of each type, each with a trip `t<type>` that stops at `s<type>` every day. */
function feed(changes: Readonly<Record<string, string | undefined>> = {}): void {
  const types = [0, 1, 109, 900];
  const files: Record<string, string | undefined> = {
    'stops.txt':
      'stop_id,stop_name,stop_lat,stop_lon,parent_station\n' +
      types.map((t) => `s${t},Stop ${t},60.1,24.9, \n`).join(''),
    'routes.txt': 'route_id,route_type\n' + types.map((t) => `r${t},${t}\n`).join(''),
    'trips.txt': 'route_id,service_id,trip_id\n' + types.map((t) => `r${t},all,t${t}\n`).join(''),
    'stop_times.txt':
      'trip_id,stop_id,pickup_type,drop_off_type\n' +
      types.map((t) => `t${t},s${t},0,0\n`).join(''),
    'calendar.txt': calendar('all,1,1,1,1,1,1,1,20261201,20270228'),
    ...changes,
  };
  const present = Object.entries(files).filter((f): f is [string, string] => f[1] !== undefined);
  writeZip(zip, Object.fromEntries(present));
}

const calendar = (...lines: string[]): string =>
  [
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date',
    ...lines,
    '',
  ].join('\n');

const servedDays = async (): Promise<Record<string, [string, number]>> =>
  Object.fromEntries(
    (await readTimetable(zip, kindOf, RUN)).served.map((s) => [s.id, [s.kind, dayCount(s.days)]]),
  );

describe('readTimetable', () => {
  test('keeps the wanted route types and gives the last day', async () => {
    feed();
    assert.deepEqual(await servedDays(), {
      s0: ['tram', 30],
      s1: ['metro', 30],
      s900: ['tram', 30],
    });
    const { lastDay, served, stops } = await readTimetable(zip, kindOf, RUN);
    assert.equal(lastDay, '2027-02-28');
    assert.equal(served[0]?.parent, '');
    assert.equal(stops.size, 4);
  });

  test('counts weekdays, added dates and removed dates in the 30 days from the run date', async () => {
    feed({
      'calendar.txt': calendar(
        'all,1,1,1,1,1,1,1,20261201,20270228',
        'thu,0,0,0,1,0,0,0,20261201,20270228',
      ),
      'trips.txt': 'route_id,service_id,trip_id\nr0,all,t0\nr1,thu,t1\nr900,dates,t900\n',
      // Christmas Day off; an extra Friday; a service of single dates, two of them outside.
      'calendar_dates.txt':
        'service_id,date,exception_type\nall,20261225,2\nthu,20270101,1\n' +
        'dates,20261223,1\ndates,20261224,1\ndates,20270122,1\ndates,20270123,1\n',
    });
    // Thursdays 24 and 31 December, 7, 14 and 21 January, and the added 1 January.
    assert.deepEqual(await servedDays(), {
      s0: ['tram', 29],
      s1: ['metro', 6],
      s900: ['tram', 2],
    });
  });

  test('reads a timetable that has only calendar_dates.txt', async () => {
    const dates = ['20261224', '20270110'].map((d) => `all,${d},1\n`).join('');
    feed({
      'calendar.txt': undefined,
      'calendar_dates.txt': `service_id,date,exception_type\n${dates}`,
    });
    assert.deepEqual((await servedDays()).s0, ['tram', 2]);
  });

  test('a stop time without boarding or alighting is not service', async () => {
    feed({
      'stop_times.txt':
        'trip_id,stop_id,pickup_type,drop_off_type\nt0,s0,1,1\nt1,s1,1,0\nt900,s900,0,1\n',
    });
    assert.deepEqual(Object.keys(await servedDays()), ['s1', 's900']);
  });

  test('two trips on different days add up at one stop', async () => {
    feed({
      'calendar.txt': calendar(
        'all,1,1,1,1,1,0,0,20261201,20270228',
        'end,0,0,0,0,0,1,1,20261201,20270228',
      ),
      'trips.txt': 'route_id,service_id,trip_id\nr0,all,t0\nr900,end,t900\n',
      'stop_times.txt': 'trip_id,stop_id\nt0,s0\nt900,s0\n',
    });
    assert.deepEqual(await servedDays(), { s0: ['tram', 30] });
  });

  test('a timetable that ends too soon fails with its last day', async () => {
    feed({ 'calendar.txt': calendar('all,1,1,1,1,1,1,1,20261201,20261229') });
    await assert.rejects(readTimetable(zip, kindOf, RUN), /ends on 2026-12-29, less than 14 days/);
    feed({ 'calendar.txt': calendar('all,1,1,1,1,1,1,1,20261201,20270107') });
    assert.equal((await readTimetable(zip, kindOf, RUN)).lastDay, '2027-01-07');
    feed({ 'calendar.txt': calendar('all,1,1,1,1,1,1,1,20261101,20261201') });
    await assert.rejects(readTimetable(zip, kindOf, RUN), /no trips of the wanted lines/);
  });

  test('a missing file or an unknown stop fails, naming it', async () => {
    feed({ 'trips.txt': undefined, 'calendar.txt': undefined });
    await assert.rejects(readTimetable(zip, kindOf, RUN), /no file trips\.txt, calendar\.txt/);
    feed({ 'stop_times.txt': 'trip_id,stop_id\nt0,nowhere\n' });
    await assert.rejects(readTimetable(zip, kindOf, RUN), /unknown stop nowhere/);
  });
});
