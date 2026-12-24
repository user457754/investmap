import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fakeFetch, instantSleep } from '../test-fetch.ts';
import { fetchPermits, firstPageUrl, PERMIT_FILTER } from './permits.ts';

type Page = { numberMatched: number; features: unknown[]; links: { rel: string }[] };

const fixture = (name: string): Page =>
  JSON.parse(readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8')) as Page;

const PAGE1 = fixture('permits-page1.json');
const PAGE2 = fixture('permits-page2.json');
const URL_BASE = 'https://ryhti.test/collections/open_permit_building/items';

const json = (body: unknown): Response => Response.json(body);

test('the first page asks for JSON, the page size and the CQL2 filter', () => {
  const url = new URL(firstPageUrl(URL_BASE, 2));
  assert.equal(url.searchParams.get('f'), 'application/json');
  assert.equal(url.searchParams.get('limit'), '2');
  assert.equal(url.searchParams.get('filter-lang'), 'cql2-text');
  assert.equal(url.searchParams.get('filter'), PERMIT_FILTER);
  assert.match(PERMIT_FILTER, /Rakentamistoimenpide\/code\/01'/);
  assert.match(PERMIT_FILTER, /avoin_rakennusluokitus\/code\/05','.*\/code\/06'\)/);
  assert.match(PERMIT_FILTER, /rakkohteen-toimenpiteen-tila\/code\/1','.*\/code\/2'\)/);
});

test('follows the next link over two pages and trims each feature', async () => {
  const { fetch, calls } = fakeFetch((_call, n) => json(n === 1 ? PAGE1 : PAGE2));
  const read = await fetchPermits({ fetch, url: URL_BASE, pageSize: 2 });
  assert.equal(read.matched, 4);
  assert.equal(read.pages, 2);
  assert.equal(calls.length, 2);
  assert.match(calls[1]?.url ?? '', /startIndex=2$/);
  assert.deepEqual(
    read.permits.map((p) => p.buildingKey.slice(0, 8)),
    ['00074194', '000acd68', '000cc935', '0013f546'],
  );
  assert.deepEqual(read.permits[0], {
    buildingKey: '00074194-2c55-443c-b7cd-6d69eb91b09e',
    permit: '302412177H',
    municipality: '049',
    lon: 24.60037,
    lat: 60.16773999,
    status: '2',
    decisionDate: '2026-09-24',
    startDate: '2026-10-12',
    expiryDate: null,
    apartments: 1,
  });
  assert.equal(read.permits[2]?.startDate, null);
});

test('a count that differs from numberMatched fails naming both numbers', async () => {
  const page2 = { ...PAGE2, features: PAGE2.features.slice(0, 1) };
  const { fetch } = fakeFetch((_call, n) => json(n === 1 ? PAGE1 : page2));
  await assert.rejects(
    fetchPermits({ fetch, url: URL_BASE, pageSize: 2 }),
    /read 3 permit buildings, but the service reports 4/,
  );
});

test('a missing next link mid-way fails on the count', async () => {
  const page1 = { ...PAGE1, links: [] };
  const { fetch, calls } = fakeFetch(() => json(page1));
  await assert.rejects(
    fetchPermits({ fetch, url: URL_BASE, pageSize: 2 }),
    /read 2 permit buildings, but the service reports 4/,
  );
  assert.equal(calls.length, 1);
});

test('a next link that points back to a page already read fails', async () => {
  const first = firstPageUrl(URL_BASE, 2);
  const looping = { ...PAGE1, links: [{ rel: 'next', href: first }] };
  const { fetch } = fakeFetch(() => json(looping));
  await assert.rejects(fetchPermits({ fetch, url: URL_BASE, pageSize: 2 }), /loops back/);
});

test('a 503 on a page is retried once', async () => {
  const { sleep } = instantSleep();
  const { fetch, calls } = fakeFetch((_call, n) =>
    n === 2 ? new Response('busy', { status: 503 }) : json(n === 1 ? PAGE1 : PAGE2),
  );
  const read = await fetchPermits({ fetch, sleep, url: URL_BASE, pageSize: 2 });
  assert.equal(read.permits.length, 4);
  assert.equal(calls.length, 3);
});

test('a feature without a point or with a bad date fails naming the building', async () => {
  const [first] = PAGE1.features as { properties: Record<string, unknown> }[];
  const bad = (
    props: Record<string, unknown>,
    geometry: unknown = { type: 'Point', coordinates: [1, 2] },
  ) =>
    json({
      ...PAGE1,
      numberMatched: 1,
      links: [],
      features: [{ ...first, geometry, properties: { ...first?.properties, ...props } }],
    });
  await assert.rejects(
    fetchPermits({ fetch: fakeFetch(() => bad({}, null)).fetch, url: URL_BASE }),
    /building 00074194-.*: no point location/,
  );
  await assert.rejects(
    fetchPermits({
      fetch: fakeFetch(() => bad({ decision_date: '24.9.2026' })).fetch,
      url: URL_BASE,
    }),
    /bad decision_date "24.9.2026"/,
  );
});

test('a status outside planned and started fails', async () => {
  const [first] = PAGE1.features as { properties: Record<string, unknown> }[];
  const page = {
    ...PAGE1,
    numberMatched: 1,
    links: [],
    features: [
      {
        ...first,
        properties: {
          ...first?.properties,
          status_of_construction_action:
            'http://uri.suomi.fi/codelist/rytj/rakkohteen-toimenpiteen-tila/code/5',
        },
      },
    ],
  };
  await assert.rejects(
    fetchPermits({ fetch: fakeFetch(() => json(page)).fetch, url: URL_BASE }),
    /neither planned nor started/,
  );
});
