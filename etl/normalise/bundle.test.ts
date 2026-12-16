import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { CellState } from '../px/parse-px.ts';
import { encodeBundle, parseBundle, seriesJson, sha256, type Bundle } from './bundle.ts';
import { AREAS, selectFixtures, zoneFixtures } from './test-fixtures.ts';

function fixtureBundle(): Bundle {
  return { vintage: 2026, areas: AREAS, series: selectFixtures().series };
}

function zoneBundle(): Bundle {
  return { vintage: 2026, areas: AREAS, series: [...selectFixtures().series, ...zoneFixtures()] };
}

interface Doc {
  format: number;
  vintage: number;
  areas: string[];
  series: {
    id: string;
    unit: string;
    table: string;
    periods: string[];
    freq?: string;
    preliminary?: string[];
    by?: string;
    zones?: { id: string; name: string }[];
    z?: number[];
    v: (number | null)[][];
    s: number[][];
  }[];
}

const doc = (content: Buffer): Doc => JSON.parse(content.toString('utf8')) as Doc;

test('the bundle holds the vintage, the areas and every series in order', () => {
  const d = doc(encodeBundle(fixtureBundle()).content);
  assert.equal(d.format, 2);
  assert.equal(d.vintage, 2026);
  assert.deepEqual(d.areas, AREAS);
  assert.deepEqual(
    d.series.map((s) => `${s.id} ${s.unit} ${s.table}`),
    [
      'price_m2-studio EUR/m2 13mu',
      'price_m2-flat2 EUR/m2 13mu',
      'transactions-studio count 13mu',
      'population persons 12ey',
      'household_size persons 12ey',
    ],
  );
});

test('Missing value: null with state 3 at the area position', () => {
  const flat2 = doc(encodeBundle(fixtureBundle()).content).series[1];
  assert.deepEqual(flat2?.periods, ['2023', '2024', '2025']);
  // 2025: 00100 6200, 00120 5700, 00130 4200, 00140 no row
  assert.deepEqual(flat2?.v[2], [6200, 5700, 4200, null]);
  assert.deepEqual(flat2?.s[2], [0, 0, 0, 3]);
  const studio = doc(encodeBundle(fixtureBundle()).content).series[0];
  assert.deepEqual(studio?.v[2], [5200, null, null, null]);
  assert.deepEqual(studio?.s[2], [0, 2, 3, 3]);
});

test('Decimal value: 1.6 and 1.9 are written as published', () => {
  const { content } = encodeBundle(fixtureBundle());
  const size = doc(content).series[4];
  assert.deepEqual(size?.v, [
    [1.6, null, 2.1, 1.8],
    [1.6, null, 2, 1.9],
  ]);
  assert.match(content.toString('utf8'), /\[1\.6,null,2\.1,1\.8\]/);
});

test('Repeated run: the same data gives the same content SHA-256', () => {
  const a = encodeBundle(fixtureBundle());
  const b = encodeBundle(fixtureBundle());
  assert.equal(a.contentSha256, b.contentSha256);
  assert.deepEqual(a.seriesSha256, b.seriesSha256);
  assert.equal(a.seriesSha256.length, 5);
  const changed = fixtureBundle();
  changed.series[0]!.values[0] = 5001;
  const c = encodeBundle(changed);
  assert.notEqual(c.contentSha256, a.contentSha256);
  assert.notEqual(c.seriesSha256[0], a.seriesSha256[0]);
  assert.deepEqual(c.seriesSha256.slice(1), a.seriesSha256.slice(1));
});

test('gzip -> parse round trip gives the same series', () => {
  const original = fixtureBundle();
  const encoded = encodeBundle(original);
  assert.ok(encoded.gz.length < encoded.content.length);
  const parsed = parseBundle(gunzipSync(encoded.gz).toString('utf8'));
  assert.equal(parsed.vintage, 2026);
  assert.deepEqual(parsed.areas, AREAS);
  assert.deepEqual(parsed.series, original.series);
  assert.equal(encodeBundle(parsed).contentSha256, encoded.contentSha256);
});

test('parse errors name the problem and the position', () => {
  const base = (): Doc => doc(encodeBundle(fixtureBundle()).content);
  const parse = (d: Doc) => () => parseBundle(JSON.stringify(d));
  assert.throws(parse({ ...base(), format: 3 }), /format 3, expected 1 or 2/);

  const short = base();
  short.series[0]!.v[1] = [1, 2];
  assert.throws(parse(short), /series price_m2-studio: v\[1\] does not have 4 entries/);

  const valueWithMissing = base();
  valueWithMissing.series[1]!.v[2]![3] = 100;
  assert.throws(parse(valueWithMissing), /series price_m2-flat2 00140 2025: a value with state 3/);

  const badState = base();
  badState.series[3]!.s[0]![0] = 4;
  assert.throws(parse(badState), /series population 00100 2023: invalid state 4/);

  assert.throws(() => parseBundle('{'), /statistics bundle: not JSON/);
});

test('Yearly series are unchanged: same JSON and SHA-256 as in format 1, no zone keys', () => {
  const population = selectFixtures().series[3]!;
  const json = seriesJson(population, AREAS.length);
  const parsed = JSON.parse(json) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsed), ['id', 'unit', 'table', 'periods', 'v', 's']);
  // The format 1 serialisation: exactly these six keys, in this order.
  const format1 = JSON.stringify({
    id: parsed.id,
    unit: parsed.unit,
    table: parsed.table,
    periods: parsed.periods,
    v: parsed.v,
    s: parsed.s,
  });
  assert.equal(json, format1);
  assert.equal(sha256(json), sha256(format1));
});

test('Zone series fields: frequency, preliminary periods, zones and each area’s zone', () => {
  const d = doc(encodeBundle(zoneBundle()).content);
  const flat2 = d.series.find((s) => s.id === 'price_m2_q-flat2');
  assert.deepEqual(Object.keys(flat2 ?? {}), [
    'id',
    'unit',
    'table',
    'periods',
    'freq',
    'preliminary',
    'zones',
    'z',
    'v',
    's',
  ]);
  assert.equal(flat2?.freq, 'quarter');
  assert.deepEqual(flat2?.preliminary, ['2026Q3']);
  assert.deepEqual(flat2?.zones, [
    { id: '091-1', name: 'Helsinki 1' },
    { id: '091-2', name: 'Helsinki 2' },
    { id: '684', name: 'Rauma' },
  ]);
  assert.deepEqual(flat2?.z, [0, 0, 1, 1]);
  assert.deepEqual(flat2?.v[2], [6600, 6600, 6120, 6120]);
  assert.deepEqual(flat2?.s[2], [1, 1, 1, 1]);

  const region = d.series.find((s) => s.id === 'price_m2_q-flat2-region');
  assert.equal(region?.by, 'zone');
  assert.deepEqual(region?.zones, [{ id: 'MK01', name: 'Uusimaa' }]);
  assert.deepEqual(region?.v, [[4200], [4210], [4220]]);
  assert.deepEqual(region?.s, [[0], [0], [0]]);
});

test('format 2 round trip keeps the zone fields', () => {
  const original = zoneBundle();
  const encoded = encodeBundle(original);
  const parsed = parseBundle(gunzipSync(encoded.gz).toString('utf8'));
  assert.deepEqual(parsed.series, original.series);
  assert.equal(encodeBundle(parsed).contentSha256, encoded.contentSha256);
  assert.equal(parsed.series.at(-1)?.states[0], CellState.ok);
});

test('Reading an older release: a format 1 bundle is accepted as is', () => {
  const d = doc(encodeBundle(fixtureBundle()).content);
  const format1 = JSON.stringify({ ...d, format: 1 });
  const parsed = parseBundle(format1);
  assert.deepEqual(parsed.series, fixtureBundle().series);
  const withZones = doc(encodeBundle(zoneBundle()).content);
  assert.throws(
    () => parseBundle(JSON.stringify({ ...withZones, format: 1 })),
    /series price_m2_q-studio: key freq in format 1/,
  );
});

test('format 2 rules: z length, coarse without zones, zone-indexed arrays, unknown keys', () => {
  const base = (): Doc => doc(encodeBundle(zoneBundle()).content);
  const parse = (d: Doc) => () => parseBundle(JSON.stringify(d));
  const at = (d: Doc, id: string) => d.series.find((s) => s.id === id)!;

  const shortZ = base();
  at(shortZ, 'price_m2_q-flat2').z!.pop();
  assert.throws(parse(shortZ), /series price_m2_q-flat2: z does not have 4 entries/);

  const badIndex = base();
  at(badIndex, 'price_m2_q-flat2').z![0] = 3;
  assert.throws(parse(badIndex), /z has an entry that is neither -1 nor a zone index/);

  const coarse = base();
  at(coarse, 'population').s[0]![0] = 1;
  assert.throws(parse(coarse), /series population 00100 2023: state 1 in a series without zones/);

  const okInZone = base();
  at(okInZone, 'price_m2_q-flat2').s[0]![0] = 0;
  assert.throws(parse(okInZone), /series price_m2_q-flat2 00100 2026Q1: state 0 in a zone series/);

  const areaLength = base();
  const region = at(areaLength, 'price_m2_q-flat2-region');
  region.v = region.v.map(() => [1, 2, 3, 4]);
  region.s = region.s.map(() => [0, 0, 0, 0]);
  assert.throws(
    parse(areaLength),
    /series price_m2_q-flat2-region: v\[0\] does not have 1 entries/,
  );

  const unknown = base();
  (at(unknown, 'population') as Record<string, unknown>).level = 'x';
  assert.throws(parse(unknown), /series population: unknown key level/);

  const lonely = base();
  delete at(lonely, 'price_m2_q-flat2').z;
  assert.throws(parse(lonely), /zones and z come together/);

  const prelim = base();
  at(prelim, 'price_m2_q-flat2').preliminary = ['2027Q1'];
  assert.throws(parse(prelim), /preliminary is not a list of its periods/);

  const period = base();
  at(period, 'price_m2_q-flat2').periods[0] = '2026';
  assert.throws(parse(period), /period "2026" does not fit its frequency/);
});
