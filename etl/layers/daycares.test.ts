import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fakeFetch } from '../test-fetch.ts';
import {
  channelName,
  DAYCARE_TERM,
  isDaycareService,
  type PtvService,
  readServices,
  selectDaycares,
  serviceBatchUrl,
  trimService,
} from './daycares.ts';
import { type PtvChannel, trimChannel } from './ptv.ts';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`fixtures/ptv/${name}.json`, import.meta.url), 'utf8'));

// The real services linked to the Vesanka channel: afternoon care, early childhood education at a
// daycare (with the term "päiväkotihoito") and the meal service shared by daycares and schools.
const SERVICES = new Map(
  (fixture('services') as unknown[]).map((item) => {
    const s = trimService(item);
    return [s.id, s] as const;
  }),
);
const DAYCARE = '69cd72de-f9cc-4cf7-9b4e-e51c4b2d9f5f';
const MEALS = 'c395191f-8f20-4cbb-be9b-143c48a7caee';

const CHANNELS = (fixture('channels') as unknown[]).flatMap((item) => trimChannel(item) ?? []);
const VESANKA = CHANNELS.find((c) => c.id === 'b513a58b-49e7-40f5-874f-d5ccc955b841')!;

const channel = (over: Partial<PtvChannel>): PtvChannel => ({
  id: 'c0000000-0000-4000-8000-000000000000',
  organizationId: null,
  names: [{ language: 'fi', value: 'Testin päiväkoti' }],
  serviceIds: [DAYCARE],
  addresses: [],
  municipality: '179',
  ...over,
});

test('the daycare term is found by URI; P3.4 alone is not a daycare', () => {
  const daycare = SERVICES.get(DAYCARE)!;
  const meals = SERVICES.get(MEALS)!;
  assert.ok(daycare.terms.some((t) => t.uri === DAYCARE_TERM && t.label === 'päiväkotihoito'));
  assert.equal(isDaycareService(daycare), true);
  assert.ok(meals.classes.includes('P3.4'));
  assert.equal(isDaycareService(meals), false);
  // A relabelled term still matches by URI; a term without a URI matches by its label.
  const relabelled: PtvService = { ...daycare, terms: [{ uri: DAYCARE_TERM, label: 'muu' }] };
  assert.equal(isDaycareService(relabelled), true);
  const noUri: PtvService = { ...meals, terms: [{ uri: null, label: 'päiväkotihoito' }] };
  assert.equal(isDaycareService(noUri), true);
});

test('Vesanka: a daycare, its point from the TM35FIN easting and northing', () => {
  const { points } = selectDaycares([VESANKA], SERVICES);
  assert.equal(points.length, 1);
  const [vesanka] = points;
  assert.equal(vesanka?.name, 'Vesangan päiväkotikoulu');
  assert.equal(vesanka?.municipality, '179');
  assert.equal(vesanka?.source, 'ptv');
  // longitude 425919.062 is the easting and latitude 6905009.209 the northing.
  assert.ok(Math.abs((vesanka?.lon ?? 0) - 25.572929) < 1e-6, String(vesanka?.lon));
  assert.ok(Math.abs((vesanka?.lat ?? 0) - 62.269403) < 1e-6, String(vesanka?.lat));
});

test('a location linked only to the meal service is left out', () => {
  const mealsOnly = { ...VESANKA, id: 'meals', serviceIds: [MEALS] };
  const selection = selectDaycares([mealsOnly], SERVICES);
  assert.deepEqual(selection.points, []);
  assert.equal(selection.notDaycares, 1);
});

test('a daycare without a usable visiting address is reported, not placed', () => {
  const location = (state: string | null, easting: string | null) => ({
    type: 'Location',
    latitude: '6905009.209',
    longitude: easting,
    coordinateState: state,
    postalCode: '41940',
    municipality: '179',
  });
  const selection = selectDaycares(
    [
      channel({ id: 'a', addresses: [location('NotReceived', '425919.062')] }),
      channel({ id: 'b', addresses: [location('Ok', null)] }),
      channel({ id: 'c', addresses: [{ ...location('Ok', '425919.062'), type: 'Postal' }] }),
      channel({ id: 'd', addresses: [] }),
      channel({ id: 'e', addresses: [location('NotReceived', '1'), location('Ok', '425919.062')] }),
    ],
    SERVICES,
  );
  assert.deepEqual(
    selection.noAddress.map((n) => n.id),
    ['a', 'b', 'c', 'd'],
  );
  assert.equal(selection.noAddress[0]?.name, 'Testin päiväkoti');
  assert.deepEqual(
    selection.points.map((p) => p.id),
    ['e'],
  );
});

test('names: Finnish, then Swedish, then English', () => {
  assert.equal(
    channelName([
      { language: 'en', value: 'Daycare' },
      { language: 'sv', value: 'Daghem' },
      { language: 'fi', value: 'Päiväkoti' },
    ]),
    'Päiväkoti',
  );
  assert.equal(
    channelName([
      { language: 'en', value: 'Daycare' },
      { language: 'sv', value: 'Daghem' },
    ]),
    'Daghem',
  );
  assert.equal(channelName([{ language: 'en', value: 'Daycare' }]), 'Daycare');
  assert.equal(channelName([]), '');
});

test('services not returned by the read are counted', () => {
  const school = CHANNELS.find((c) => c.id === 'e27f767a-3c62-4260-9463-84121bd6713a')!;
  const selection = selectDaycares([VESANKA, school], SERVICES);
  assert.equal(selection.unknownServices, 2);
  assert.equal(selection.notDaycares, 1);
});

test('services are read once each, 100 ids at a time, in id order', async () => {
  const pool = fixture('services') as { id: string }[];
  const { fetch, calls } = fakeFetch((call) => {
    const ids = new URL(call.url).searchParams.get('guids')?.split(',') ?? [];
    return Response.json(pool.filter((s) => ids.includes(s.id)));
  });
  const services = await readServices([VESANKA, VESANKA], {
    fetch,
    sleep: () => Promise.resolve(),
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, serviceBatchUrl([...VESANKA.serviceIds].sort()));
  assert.deepEqual([...services.keys()].sort(), [...VESANKA.serviceIds].sort());

  const many = channel({ serviceIds: Array.from({ length: 150 }, (_, i) => `s${i}`) });
  const split = fakeFetch(() => Response.json([]));
  await readServices([many], { fetch: split.fetch, sleep: () => Promise.resolve() });
  assert.deepEqual(
    split.calls.map((c) => new URL(c.url).searchParams.get('guids')?.split(',').length),
    [100, 50],
  );
});

test('a service answer that is not a list fails', async () => {
  const { fetch } = fakeFetch(() => Response.json({ hello: 'world' }));
  await assert.rejects(
    readServices([VESANKA], { fetch, sleep: () => Promise.resolve() }),
    /service batch from .*: not a list/,
  );
});
