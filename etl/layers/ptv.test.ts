import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { fakeFetch } from '../test-fetch.ts';
import {
  batchUrl,
  listingUrl,
  municipalityCodes,
  pacedJson,
  readServiceLocations,
  trimChannel,
} from './ptv.ts';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`fixtures/ptv/${name}.json`, import.meta.url), 'utf8'));

// Real channels of Jyväskylä (179) and Uurainen (892): four published service locations, a phone
// and an e-service channel, and an unpublished copy of one location. The two listing pages repeat
// one id, and list one id that no batch returns.
const CHANNELS = fixture('channels') as { id: string }[];
const POOL = new Map(CHANNELS.map((c) => [c.id, c]));
const LISTING: Record<string, unknown> = {
  [listingUrl(1)]: fixture('listing-page1'),
  [listingUrl(2)]: fixture('listing-page2'),
};
const MISSING = '0f0f0f0f-0000-4000-8000-00000000dead';
const VESANKA = 'b513a58b-49e7-40f5-874f-d5ccc955b841';

const idsOf = (url: string): string[] =>
  (new URL(url).searchParams.get('guids') ?? '').split(',').filter((id) => id !== '');

/** Answers listing pages from the fixtures and batches from the channel pool. */
const answer = (url: string): Response => {
  if (url.includes('/ServiceChannel/list?')) {
    return Response.json(idsOf(url).flatMap((id) => POOL.get(id) ?? []));
  }
  const body = LISTING[url];
  return body === undefined ? new Response('not found', { status: 404 }) : Response.json(body);
};

/** A clock that only moves when the code sleeps, so pacing is exact and instant. */
function fakeTime(): { sleep: (ms: number) => Promise<void>; now: () => number; slept: number[] } {
  let t = 0;
  const slept: number[] = [];
  return {
    sleep: (ms) => {
      slept.push(ms);
      t += ms;
      return Promise.resolve();
    },
    now: () => t,
    slept,
  };
}

/** The fixture lists 8 ids and 1 is missing, more than the default 1 %. */
const LENIENT = { maxMissingShare: 0.2 };

test('reads the listing, then the channels in batches, and keeps published service locations', async () => {
  const { fetch, calls } = fakeFetch((call) => answer(call.url));
  const read = await readServiceLocations({ fetch, ...fakeTime(), ...LENIENT });
  assert.deepEqual(
    calls.slice(0, 2).map((c) => c.url),
    [listingUrl(1), listingUrl(2)],
  );
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(2).every((c) => c.url.startsWith(batchUrl([]))));
  assert.equal(calls[0]?.headers.get('user-agent'), USER_AGENT);
  // The repeated id is asked once; the retry asks only the missing id.
  assert.equal(idsOf(calls[2]?.url ?? '').length, 8);
  assert.deepEqual(idsOf(calls[3]?.url ?? ''), [MISSING]);
  assert.equal(read.listed, 8);
  assert.equal(read.listingPages, 2);
  assert.equal(read.batches, 2);
  assert.equal(read.requests, 4);
  assert.deepEqual(read.missing, [MISSING]);
  assert.equal(read.unpublished, 1);
  assert.equal(read.otherType, 2);
  assert.deepEqual(
    read.channels.map((c) => c.id),
    [
      VESANKA,
      'e27f767a-3c62-4260-9463-84121bd6713a',
      'e352fb35-aae4-4ff9-a1b4-6ce9bf6b2bfa',
      'f6e4fd9e-0482-4278-96f0-1eb124a05850',
    ],
  );
  assert.deepEqual(read.byMunicipality, { '179': 2, '892': 2 });
});

test('more than 1 % of the listed ids missing fails, naming the numbers', async () => {
  const { fetch } = fakeFetch((call) => answer(call.url));
  await assert.rejects(
    readServiceLocations({ fetch, ...fakeTime() }),
    new RegExp(
      `1 of 8 listed service locations could not be read \\(more than 1 %\\), e.g. ${MISSING}`,
    ),
  );
});

test('a channel is trimmed to its names, services, addresses and municipality', async () => {
  const { fetch } = fakeFetch((call) => answer(call.url));
  const read = await readServiceLocations({ fetch, ...fakeTime(), ...LENIENT });
  const vesanka = read.channels.find((c) => c.id === VESANKA);
  assert.deepEqual(vesanka?.names, [
    { language: 'fi', value: 'Vesangan päiväkotikoulu', type: 'Name' },
  ]);
  assert.deepEqual(vesanka?.displayTypes, { fi: 'Name' });
  assert.equal(vesanka?.organizationId, 'd0888725-7909-478e-a74d-9c2e01eaf28c');
  assert.ok(vesanka?.serviceIds.includes('69cd72de-f9cc-4cf7-9b4e-e51c4b2d9f5f'));
  assert.deepEqual(vesanka?.addresses, [
    {
      type: 'Location',
      latitude: '6905009.209',
      longitude: '425919.062',
      coordinateState: 'Ok',
      postalCode: '41940',
      municipality: '179',
    },
  ]);
  assert.equal(vesanka?.municipality, '179');
});

test('the municipality is the first visiting address, else the first address, else empty', () => {
  const channel = (addresses: unknown[]) =>
    trimChannel({
      id: 'x',
      serviceChannelType: 'ServiceLocation',
      publishingStatus: 'Published',
      addresses,
    });
  const at = (type: string, code: string) => ({
    type,
    streetAddress: { municipality: { code } },
  });
  assert.equal(channel([at('Postal', '091'), at('Location', '179')])?.municipality, '179');
  assert.equal(channel([at('Postal', '091')])?.municipality, '091');
  assert.equal(channel([])?.municipality, '');
});

test('the channels are read 100 ids at a time', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => `id-${String(i).padStart(3, '0')}`);
  const listing = {
    pageNumber: 1,
    pageSize: 1000,
    pageCount: 1,
    itemList: ids.map((id) => ({ id })),
  };
  const { fetch, calls } = fakeFetch((call) =>
    call.url.includes('/ServiceChannel/list?') ? Response.json([]) : Response.json(listing),
  );
  const read = await readServiceLocations({ fetch, ...fakeTime(), maxMissingShare: 1 });
  // Three batches, then the same three again for the ids none of them returned.
  assert.deepEqual(
    calls.slice(1).map((c) => idsOf(c.url).length),
    [100, 100, 50, 100, 100, 50],
  );
  assert.equal(read.missing.length, 250);
});

test('requests are paced to at most 4 a second', async () => {
  const time = fakeTime();
  const started: number[] = [];
  const { fetch } = fakeFetch((call) => {
    started.push(time.now());
    return answer(call.url);
  });
  await readServiceLocations({ fetch, ...time, ...LENIENT });
  assert.deepEqual(started, [0, 250, 500, 750]);
});

test('a 429 then success is retried after 30 s', async () => {
  const time = fakeTime();
  const { fetch, calls } = fakeFetch((call, n) =>
    n === 1 ? new Response('slow down', { status: 429 }) : answer(call.url),
  );
  const read = await readServiceLocations({ fetch, ...time, ...LENIENT });
  assert.equal(read.channels.length, 4);
  assert.equal(calls.length, 5);
  assert.deepEqual(
    time.slept.filter((ms) => ms === 30_000),
    [30_000],
  );
});

test('a 5xx that persists fails after 4 retries', async () => {
  const { fetch, calls } = fakeFetch(() => new Response('down', { status: 503 }));
  await assert.rejects(
    readServiceLocations({ fetch, ...fakeTime() }),
    /HTTP 503 for .*ServiceLocation\?page=1 \(after 4 retries\)/,
  );
  assert.equal(calls.length, 5);
});

test('a network error is retried; a 404 fails at once', async () => {
  const flaky = fakeFetch((call, n) => {
    if (n === 1) throw new TypeError('fetch failed');
    return answer(call.url);
  });
  const read = await readServiceLocations({ fetch: flaky.fetch, ...fakeTime(), ...LENIENT });
  assert.equal(read.channels.length, 4);
  const gone = fakeFetch(() => new Response('not found', { status: 404 }));
  await assert.rejects(readServiceLocations({ fetch: gone.fetch, ...fakeTime() }), /HTTP 404 for/);
  assert.equal(gone.calls.length, 1);
});

test('a page that is not a listing, or a batch that is not a list, fails', async () => {
  const notListing = fakeFetch(() => Response.json({ hello: 'world' }));
  await assert.rejects(
    readServiceLocations({ fetch: notListing.fetch, ...fakeTime() }),
    /listing page 1: not a channel listing/,
  );
  const notList = fakeFetch((call) =>
    call.url.includes('/ServiceChannel/list?')
      ? Response.json({ hello: 'world' })
      : answer(call.url),
  );
  await assert.rejects(
    readServiceLocations({ fetch: notList.fetch, ...fakeTime() }),
    /batch from .*: not a list of channels/,
  );
});

test('an empty listing gives no channels and reads no batches', async () => {
  const { fetch, calls } = fakeFetch(() =>
    Response.json({ pageNumber: 1, pageSize: 1000, pageCount: 0, itemList: null }),
  );
  const read = await readServiceLocations({ fetch, ...fakeTime() });
  assert.equal(calls.length, 1);
  assert.deepEqual(read.channels, []);
  assert.equal(read.listed, 0);
  assert.equal(read.batches, 0);
});

test('pacedJson counts its requests', async () => {
  const { fetch } = fakeFetch(() => Response.json([]));
  const http = pacedJson({ fetch, ...fakeTime() });
  await http.get('https://ptv.test/a');
  await http.get('https://ptv.test/b');
  assert.equal(http.count(), 2);
});

test('the municipalities come from the area list, once each, in code order', () => {
  const csv = [
    'postal_code,name_fi,name_sv,municipality_code,municipality_fi',
    '00100,Keskusta,Centrum,091,Helsinki',
    '40100,Keskus,Centrum,179,Jyväskylä',
    '40520,Kuokkala,Kuokkala,179,Jyväskylä',
    '',
  ].join('\n');
  assert.deepEqual(municipalityCodes(csv), ['091', '179']);
});
