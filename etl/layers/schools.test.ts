import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { USER_AGENT } from '../http.ts';
import { fakeFetch, instantSleep } from '../test-fetch.ts';
import type { LayerContext } from './layer.ts';
import {
  fetchSchoolRegister,
  leftOutByStatus,
  parseSchoolRegister,
  SCHOOL_REGISTER_URL,
  schoolLayers,
} from './schools.ts';
import { schoolLayerSummary } from './summary.ts';

type Body = {
  crs: { properties: { name: string } };
  features: { properties: Record<string, unknown>; geometry: unknown }[];
};

const FIXTURE = (): Body =>
  JSON.parse(readFileSync(new URL('fixtures/schools.json', import.meta.url), 'utf8')) as Body;

const NO_CONTEXT = {} as LayerContext;

test('reads every institution of the recorded register, sorted by code', () => {
  const register = parseSchoolRegister(FIXTURE());
  assert.equal(register.year, 2025);
  assert.deepEqual(
    register.schools.map((s) => `${s.code} ${s.type} ${s.status}`),
    [
      '00594 15 2',
      '00827 15 0',
      '03175 11 1',
      '03391 19 0',
      '03874 12 0',
      '06566 11 2',
      '08871 11 0',
      '08888 11 0',
    ],
  );
});

test('the school layer has operating types 11 and 19; closed, merged and special schools are out', () => {
  const { school } = schoolLayers(parseSchoolRegister(FIXTURE()));
  assert.equal(school.id, 'school');
  assert.equal(school.label, 'Peruskoulut');
  const points = school.points(NO_CONTEXT);
  assert.deepEqual(
    points.map((s) => [s.code, s.kind]),
    [
      ['03391', 'perus- ja lukioasteen koulu'],
      ['08871', 'peruskoulu'],
      ['08888', 'peruskoulu'],
    ],
  );
  assert.ok(!points.some((s) => s.code === '03175'), 'the closed school (olo 1) is shown');
  assert.ok(!points.some((s) => s.code === '06566'), 'the merged school (olo 2) is shown');
  assert.ok(!points.some((s) => s.code === '03874'), 'the special school (type 12) is shown');
  assert.equal(school.nameOf(points[2]!), 'Tusby träsk svenska skola');
});

test('the upper layer has operating types 15 and 19', () => {
  const { upper } = schoolLayers(parseSchoolRegister(FIXTURE()));
  assert.equal(upper.id, 'upper');
  assert.equal(upper.label, 'Lukiot');
  assert.deepEqual(
    upper.points(NO_CONTEXT).map((s) => [s.code, s.name, s.kind, s.year, s.source]),
    [
      ['00827', 'Akaan lukio', 'lukio', 2025, 'Tilastokeskus'],
      ['03391', 'Apollon yhteiskoulu', 'perus- ja lukioasteen koulu', 2025, 'Tilastokeskus'],
    ],
  );
});

test('points are converted from ETRS-TM35FIN to WGS84', () => {
  const { upper } = schoolLayers(parseSchoolRegister(FIXTURE()));
  // Akaan lukio in Toijala, at E 331679, N 6784866.
  const akaa = upper.points(NO_CONTEXT)[0]!;
  assert.ok(Math.abs(akaa.lon - 23.872) < 0.01, `lon ${akaa.lon}`);
  assert.ok(Math.abs(akaa.lat - 61.169) < 0.01, `lat ${akaa.lat}`);
});

test('institutions left out of both layers are counted by validity code', () => {
  assert.deepEqual(leftOutByStatus(parseSchoolRegister(FIXTURE())), { '1': 1, '2': 2 });
});

test('an unknown institution type fails naming the institution', () => {
  const body = FIXTURE();
  body.features[0]!.properties.oltyp = '13';
  assert.throws(
    () => parseSchoolRegister(body),
    /institution "08888": unknown institution type "13"/,
  );
});

test('coordinates in another CRS fail', () => {
  const body = FIXTURE();
  body.crs.properties.name = 'urn:ogc:def:crs:EPSG::4326';
  assert.throws(() => parseSchoolRegister(body), /not EPSG:3067/);
});

test('two statistics years or a repeated code fail', () => {
  const years = FIXTURE();
  years.features[1]!.properties.til_vuosi = 2024;
  assert.throws(() => parseSchoolRegister(years), /2 statistics years/);
  const repeated = FIXTURE();
  repeated.features[1]!.properties.tunn = '08888';
  assert.throws(() => parseSchoolRegister(repeated), /"08888": code appears twice/);
});

test('one GetFeature with the project user agent, retried once on a 5xx', async () => {
  const { sleep } = instantSleep();
  const { fetch, calls } = fakeFetch((_call, n) =>
    n === 1 ? new Response('busy', { status: 502 }) : Response.json(FIXTURE()),
  );
  const register = await fetchSchoolRegister({ fetch, sleep });
  assert.equal(register.schools.length, 8);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.url, SCHOOL_REGISTER_URL);
  assert.equal(calls[0]?.headers.get('user-agent'), USER_AGENT);
  const url = new URL(SCHOOL_REGISTER_URL);
  assert.equal(url.searchParams.get('typeNames'), 'oppilaitokset:oppilaitokset');
  assert.equal(url.searchParams.get('outputFormat'), 'application/json');
});

test('the layer writes its points with code, name, kind, year and source', () => {
  const { upper } = schoolLayers(parseSchoolRegister(FIXTURE()));
  const dir = mkdtempSync(join(tmpdir(), 'schools-'));
  try {
    const asset = upper.write(dir, 'upper.points.geojson.gz', upper.points(NO_CONTEXT));
    const text = gunzipSync(readFileSync(asset.path)).toString('utf8');
    const collection = JSON.parse(text) as { features: { properties: unknown }[] };
    assert.deepEqual(collection.features[0]?.properties, {
      code: '00827',
      name: 'Akaan lukio',
      kind: 'lukio',
      year: 2025,
      source: 'Tilastokeskus',
    });
    assert.equal(asset.name, 'upper.points.geojson.gz');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A layer's check sees only the count, so any list of the right length stands in for the places.
const places = (n: number) => Array.from({ length: n }, () => SAMPLE);
const SAMPLE = schoolLayers(parseSchoolRegister(FIXTURE())).school.points({} as LayerContext)[0]!;

test('the school layer: counts inside 1,700–2,600 pass, outside fail naming the count', () => {
  const { school } = schoolLayers(parseSchoolRegister(FIXTURE()));
  assert.deepEqual(school.check(places(1965), undefined), []);
  assert.deepEqual(school.check(places(1700), undefined), []);
  assert.deepEqual(school.check(places(2600), undefined), []);
  assert.deepEqual(school.check(places(1699), undefined), [
    '1699 comprehensive schools; expected between 1700 and 2600',
  ]);
  assert.deepEqual(school.check(places(2601), undefined), [
    '2601 comprehensive schools; expected between 1700 and 2600',
  ]);
});

test('the upper layer: counts inside 280–480 pass, outside fail naming the count', () => {
  const { upper } = schoolLayers(parseSchoolRegister(FIXTURE()));
  assert.deepEqual(upper.check(places(373), undefined), []);
  assert.deepEqual(upper.check(places(279), undefined), [
    '279 upper secondary schools; expected between 280 and 480',
  ]);
  assert.deepEqual(upper.check(places(481), undefined), [
    '481 upper secondary schools; expected between 280 and 480',
  ]);
});

test('a drop of more than 10 % from the locked release fails; exactly 10 % passes', () => {
  const { school, upper } = schoolLayers(parseSchoolRegister(FIXTURE()));
  assert.deepEqual(school.check(places(1800), 2000), []);
  assert.deepEqual(school.check(places(1799), 2000), [
    '1799 comprehensive schools is 10.1 % fewer than the 2000 of the locked release; at most 10 % is allowed',
  ]);
  assert.deepEqual(upper.check(places(300), 400), [
    '300 upper secondary schools is 25.0 % fewer than the 400 of the locked release; at most 10 % is allowed',
  ]);
});

test('without a locked count there is no drop check', () => {
  const { school } = schoolLayers(parseSchoolRegister(FIXTURE()));
  assert.deepEqual(school.check(places(1700), undefined), []);
});

test('the summary entry counts kinds and the left-out institutions by validity code', () => {
  const register = parseSchoolRegister(FIXTURE());
  const { school } = schoolLayers(register);
  const schools = school.points({} as LayerContext);
  const entry = schoolLayerSummary({
    label: school.label,
    year: register.year,
    schools,
    unsnapped: [],
    zones: { bands: [0.5, 1], features: 2 },
    leftOutByStatus: { '7': 5, '1': 73, '2': 62, '6': 7 },
  });
  assert.deepEqual(entry, {
    label: 'Peruskoulut',
    total: schools.length,
    unsnapped: [],
    zones: { bands: [0.5, 1], features: 2 },
    year: 2025,
    byKind: { 'perus- ja lukioasteen koulu': 1, peruskoulu: 2 },
    leftOutByStatus: { '1': 73, '2': 62, '6': 7, '7': 5 },
  });
  assert.deepEqual(Object.keys(entry.leftOutByStatus), ['1', '2', '6', '7']);
});
