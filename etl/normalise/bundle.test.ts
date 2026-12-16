import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { encodeBundle, parseBundle, type Bundle } from './bundle.ts';
import { AREAS, selectFixtures } from './test-fixtures.ts';

function fixtureBundle(): Bundle {
  return { vintage: 2026, areas: AREAS, series: selectFixtures().series };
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
    v: (number | null)[][];
    s: number[][];
  }[];
}

const doc = (content: Buffer): Doc => JSON.parse(content.toString('utf8')) as Doc;

test('the bundle holds the vintage, the areas and every series in order', () => {
  const d = doc(encodeBundle(fixtureBundle()).content);
  assert.equal(d.format, 1);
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
  assert.throws(parse({ ...base(), format: 2 }), /format 2, expected 1/);

  const short = base();
  short.series[0]!.v[1] = [1, 2];
  assert.throws(parse(short), /series price_m2-studio: v\[1\] does not have 4 entries/);

  const valueWithMissing = base();
  valueWithMissing.series[1]!.v[2]![3] = 100;
  assert.throws(parse(valueWithMissing), /series price_m2-flat2 00140 2025: a value with state 3/);

  const badState = base();
  badState.series[3]!.s[0]![0] = 1;
  assert.throws(parse(badState), /series population 00100 2023: invalid state 1/);

  assert.throws(() => parseBundle('{'), /statistics bundle: not JSON/);
});
