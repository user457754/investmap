import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { fakeFetch } from '../test-fetch.ts';
import { listingUrl, municipalityCodes, pacedJson, readServiceLocations } from './ptv.ts';

// Real listing pages of Uurainen (892, two pages) and Jyväskylä (179), trimmed to a few channels.
// Page 2 of Uurainen holds a copy of a channel marked unpublished, and Jyväskylä's page repeats
// Uurainen's first service location.
const page = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`fixtures/ptv/${name}.json`, import.meta.url), 'utf8'));
const PAGES: Record<string, unknown> = {
  [listingUrl('892', 1)]: page('892-page1'),
  [listingUrl('892', 2)]: page('892-page2'),
  [listingUrl('179', 1)]: page('179-page1'),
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

const answer = (url: string): Response => {
  const body = PAGES[url];
  return body === undefined ? new Response('not found', { status: 404 }) : Response.json(body);
};

test('reads every page of one municipality and keeps the published service locations', async () => {
  const time = fakeTime();
  const { fetch, calls } = fakeFetch((call) => answer(call.url));
  const read = await readServiceLocations(['892'], { fetch, ...time });
  assert.deepEqual(
    calls.map((c) => c.url),
    [listingUrl('892', 1), listingUrl('892', 2)],
  );
  assert.equal(calls[0]?.headers.get('user-agent'), USER_AGENT);
  assert.deepEqual(read.municipalities, [{ code: '892', pages: 2, locations: 3 }]);
  assert.equal(read.requests, 2);
  // Phone and e-service channels are dropped, and so is the unpublished copy.
  assert.deepEqual(
    read.channels.map((c) => c.id),
    [
      'e27f767a-3c62-4260-9463-84121bd6713a',
      'e352fb35-aae4-4ff9-a1b4-6ce9bf6b2bfa',
      'f6e4fd9e-0482-4278-96f0-1eb124a05850',
    ],
  );
  assert.ok(!read.channels.some((c) => c.id === '00000000-0000-4000-8000-000000000001'));
});

test('a channel listed by two municipalities is kept once, from the first', async () => {
  const { fetch } = fakeFetch((call) => answer(call.url));
  const read = await readServiceLocations(['892', '179'], { fetch, ...fakeTime() });
  const repeated = read.channels.filter((c) => c.id === 'e27f767a-3c62-4260-9463-84121bd6713a');
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0]?.listedIn, '892');
  assert.deepEqual(read.municipalities[1], { code: '179', pages: 1, locations: 2 });
  assert.equal(read.channels.length, 4);
});

test('a channel is trimmed to its names, services and addresses', async () => {
  const { fetch } = fakeFetch((call) => answer(call.url));
  const read = await readServiceLocations(['179'], { fetch, ...fakeTime() });
  const vesanka = read.channels.find((c) => c.id === 'b513a58b-49e7-40f5-874f-d5ccc955b841');
  assert.deepEqual(vesanka?.names, [
    { language: 'fi', value: 'Vesangan päiväkotikoulu', type: 'Name' },
  ]);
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
  assert.equal(vesanka?.listedIn, '179');
});

test('requests are paced to at most 4 a second', async () => {
  const time = fakeTime();
  const started: number[] = [];
  const { fetch } = fakeFetch((call) => {
    started.push(time.now());
    return answer(call.url);
  });
  await readServiceLocations(['892', '179'], { fetch, ...time });
  assert.deepEqual(started, [0, 250, 500]);
});

test('a 429 then success is retried after 30 s', async () => {
  const time = fakeTime();
  const { fetch, calls } = fakeFetch((call, n) =>
    n === 1 ? new Response('slow down', { status: 429 }) : answer(call.url),
  );
  const read = await readServiceLocations(['179'], { fetch, ...time });
  assert.equal(read.channels.length, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(time.slept, [30_000]);
  assert.equal(read.requests, 2);
});

test('a 5xx that persists fails after 4 retries', async () => {
  const time = fakeTime();
  const { fetch, calls } = fakeFetch(() => new Response('down', { status: 503 }));
  await assert.rejects(
    readServiceLocations(['179'], { fetch, ...time }),
    /HTTP 503 for .*code\/179\?page=1 \(after 4 retries\)/,
  );
  assert.equal(calls.length, 5);
});

test('a network error is retried; a 404 fails at once', async () => {
  const time = fakeTime();
  const flaky = fakeFetch((call, n) => {
    if (n === 1) throw new TypeError('fetch failed');
    return answer(call.url);
  });
  const read = await readServiceLocations(['179'], { fetch: flaky.fetch, ...time });
  assert.equal(read.channels.length, 2);
  const missing = fakeFetch((call) => answer(call.url));
  await assert.rejects(
    readServiceLocations(['999'], { fetch: missing.fetch, ...fakeTime() }),
    /HTTP 404 for .*code\/999/,
  );
  assert.equal(missing.calls.length, 1);
});

test('a page that is not a listing fails naming the municipality', async () => {
  const { fetch } = fakeFetch(() => Response.json({ hello: 'world' }));
  await assert.rejects(
    readServiceLocations(['179'], { fetch, ...fakeTime() }),
    /municipality 179, page 1: not a channel listing/,
  );
});

test('an empty listing gives no channels', async () => {
  const { fetch } = fakeFetch(() =>
    Response.json({ pageNumber: 1, pageSize: 100, pageCount: 0, itemList: null }),
  );
  const read = await readServiceLocations(['179'], { fetch, ...fakeTime() });
  assert.deepEqual(read, {
    channels: [],
    municipalities: [{ code: '179', pages: 1, locations: 0 }],
    requests: 1,
  });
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
