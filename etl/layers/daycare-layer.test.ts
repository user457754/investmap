import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fakeFetch } from '../test-fetch.ts';
import type { Daycare } from './daycare-fill.ts';
import {
  checkDaycares,
  DAYCARE_RANGE,
  daycareLayer,
  MIN_PTV_DAYCARES,
  type PtvDaycares,
  readPtvDaycares,
} from './daycare-layer.ts';
import type { DaycarePoint } from './daycares.ts';
import type { Kindergarten } from './load.ts';
import type { LayerContext } from './layer.ts';
import { listingUrl } from './ptv.ts';
import { daycareLayerSummary } from './summary.ts';
import { fromTm35 } from './tm35fin.ts';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`fixtures/ptv/${name}.json`, import.meta.url), 'utf8'));

const noSleep = (): Promise<void> => Promise.resolve();
const idsOf = (url: string): string[] =>
  (new URL(url).searchParams.get('guids') ?? '').split(',').filter((id) => id !== '');

const daycares = (ptv: number, osm: number): Daycare[] => [
  ...Array.from({ length: ptv }, (_, i): Daycare => ({
    source: 'ptv',
    sourceId: `p${i}`,
    name: `P ${i}`,
    lon: 25,
    lat: 62,
    municipality: '179',
  })),
  ...Array.from({ length: osm }, (_, i): Daycare => ({
    source: 'osm',
    sourceId: `node/${i}`,
    name: '',
    lon: 25,
    lat: 62,
    municipality: null,
  })),
];

test('daycare counts within the bounds, with enough from PTV, pass', () => {
  assert.deepEqual(checkDaycares(daycares(2500, 500), 3000), []);
  assert.deepEqual(checkDaycares(daycares(MIN_PTV_DAYCARES, 800), undefined), []);
});

test('too few or too many daycares fail', () => {
  assert.deepEqual(checkDaycares(daycares(1600, 300), undefined), [
    `1900 daycares; expected between ${DAYCARE_RANGE[0]} and ${DAYCARE_RANGE[1]}`,
  ]);
  assert.deepEqual(checkDaycares(daycares(4000, 501), undefined), [
    '4501 daycares; expected between 2400 and 4500',
  ]);
});

test('fewer than 1,600 daycares from PTV fail, however many OpenStreetMap adds', () => {
  assert.deepEqual(checkDaycares(daycares(1599, 1000), undefined), [
    '1599 daycares from PTV; expected at least 1600',
  ]);
});

test('a drop of more than 10 % from the locked release fails', () => {
  assert.deepEqual(checkDaycares(daycares(2600, 100), 3000), []);
  assert.deepEqual(checkDaycares(daycares(2600, 99), 3000), [
    '2699 daycares is 10.0 % fewer than the 3000 of the locked release; at most 10 % is allowed',
  ]);
});

test('PTV down after its retries: the read fails naming the PTV step', async () => {
  const { answers } = fixture('failure') as {
    answers: { path: string; status: number; body: unknown }[];
  };
  const { fetch, calls } = fakeFetch(({ url }) => {
    const found = answers.find((a) => new URL(url).pathname.endsWith(a.path));
    if (found === undefined) return new Response('not found', { status: 404 });
    return found.status === 200
      ? Response.json(found.body)
      : new Response(String(found.body), { status: found.status });
  });
  await assert.rejects(
    readPtvDaycares({ fetch, sleep: noSleep }),
    /^Error: PTV daycare read failed at service locations: HTTP 503 for .*\/ServiceChannel\/list\?guids=b513a58b.* \(after 4 retries\)$/,
  );
  // The listing page, then the batch and its four retries.
  assert.equal(calls.length, 6);
});

test('a failing service read fails naming that step', async () => {
  const channels = fixture('channels') as { id: string }[];
  const pool = new Map(channels.map((c) => [c.id, c]));
  const vesanka = 'b513a58b-49e7-40f5-874f-d5ccc955b841';
  const { fetch } = fakeFetch(({ url }) => {
    if (url === listingUrl(1)) {
      return Response.json({ pageNumber: 1, pageCount: 1, itemList: [{ id: vesanka }] });
    }
    if (url.includes('/ServiceChannel/list?')) {
      return Response.json(idsOf(url).flatMap((id) => pool.get(id) ?? []));
    }
    return new Response('forbidden', { status: 403 });
  });
  await assert.rejects(
    readPtvDaycares({ fetch, sleep: noSleep }),
    /PTV daycare read failed at services: HTTP 403 for .*\/Service\/list\?/,
  );
});

test('a full read selects the daycares, and the layer fills them and sums them up', async () => {
  const channels = fixture('channels') as { id: string }[];
  const pool = new Map(channels.map((c) => [c.id, c]));
  const services = fixture('services') as { id: string }[];
  const servicePool = new Map(services.map((s) => [s.id, s]));
  const listing: Record<string, unknown> = {
    [listingUrl(1)]: fixture('listing-page1'),
    [listingUrl(2)]: fixture('listing-page2'),
  };
  const { fetch } = fakeFetch(({ url }) => {
    if (url.includes('/ServiceChannel/list?')) {
      return Response.json(idsOf(url).flatMap((id) => pool.get(id) ?? []));
    }
    if (url.includes('/Service/list?')) {
      return Response.json(idsOf(url).flatMap((id) => servicePool.get(id) ?? []));
    }
    const body = listing[url];
    return body === undefined ? new Response('not found', { status: 404 }) : Response.json(body);
  });
  const ptv = await readPtvDaycares({ fetch, sleep: noSleep, maxMissingShare: 0.2 });
  assert.equal(ptv.read.missing.length, 1);
  assert.ok(ptv.services > 0);
  // Vesanka's only daycare service is for the pre-school year.
  assert.equal(ptv.selection.preschoolOnly, 1);

  // A hand-made PTV daycare in Jyväskylä and two kindergartens: one beside it, one far away.
  const [lon, lat] = fromTm35(434970, 6902048);
  const point: DaycarePoint = {
    id: 'p1',
    name: 'PTV',
    lon,
    lat,
    municipality: '179',
    source: 'ptv',
  };
  const withPoint: PtvDaycares = { ...ptv, selection: { ...ptv.selection, points: [point] } };
  const kindergarten = (id: number, east: number, tags = {}): Kindergarten => {
    const [kLon, kLat] = fromTm35(434970 + east, 6902048);
    return { type: 'node', id, tags: { amenity: 'kindergarten', ...tags }, lon: kLon, lat: kLat };
  };
  const { layer, fill } = daycareLayer(withPoint);
  assert.equal(fill(), undefined);
  const kindergartens = [
    kindergarten(1, 40),
    kindergarten(2, 5000, { name: 'Far' }),
    kindergarten(3, 9000, { 'disused:amenity': 'kindergarten' }),
  ];
  const ctx = { loaded: { kindergartens } } as unknown as LayerContext;
  const points = layer.points(ctx);
  assert.deepEqual(
    points.map((d) => d.sourceId),
    ['p1', 'node/2'],
  );
  assert.equal(layer.nameOf(points[1]!), 'Far');

  const summary = daycareLayerSummary({
    label: layer.label,
    fill: fill()!,
    ptv: withPoint,
    municipalities: ['091', '179', '892'],
    municipalityOf: (x) => (x > 25.8 ? '179' : null),
    unsnapped: [],
    zones: { bands: [500, 1000], features: 4 },
  });
  assert.deepEqual(summary.bySource, { ptv: 1, osm: 1 });
  assert.deepEqual(summary.byMunicipality, [
    { code: '091', ptv: 0, osm: 0 },
    { code: '179', ptv: 1, osm: 1 },
    { code: '892', ptv: 0, osm: 0 },
  ]);
  assert.deepEqual(summary.noPtv, ['091', '892']);
  assert.deepEqual(summary.osm, { seen: 3, closed: 1, duplicates: 1, added: 1 });
  assert.equal(summary.ptv.preschoolOnly, 1);
  assert.equal(summary.ptv.byName, 0);
  assert.equal(summary.ptv.missing, 1);
  assert.equal(summary.total, 2);
});

test('the summary counts OpenStreetMap kindergartens with no municipality, and codes outside the list', () => {
  const fill = {
    daycares: [
      { source: 'ptv', sourceId: 'a', name: 'A', lon: 25, lat: 60, municipality: '999' },
      { source: 'osm', sourceId: 'node/1', name: '', lon: 25, lat: 60, municipality: null },
    ] satisfies Daycare[],
    seen: 1,
    closed: 0,
    duplicates: 0,
    added: 1,
  };
  const ptv = {
    read: { listed: 1, missing: [], channels: [] },
    services: 0,
    selection: {
      byName: 0,
      byNameOnly: 0,
      notOpen: [],
      notDaycares: 0,
      preschoolOnly: 0,
      offices: [],
      noAddress: [],
    },
  } as unknown as PtvDaycares;
  const summary = daycareLayerSummary({
    label: 'Päiväkodit',
    fill,
    ptv,
    municipalities: ['091'],
    unsnapped: [],
    zones: { bands: [], features: 0 },
  });
  assert.deepEqual(summary.byMunicipality, [
    { code: '091', ptv: 0, osm: 0 },
    { code: '999', ptv: 1, osm: 0 },
  ]);
  assert.deepEqual(summary.noPtv, ['091']);
  assert.equal(summary.osmUnplaced, 1);
});
