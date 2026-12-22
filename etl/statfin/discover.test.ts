import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { USER_AGENT } from '../http.ts';
import { fakeFetch, hangingFetch, instantSleep } from '../test-fetch.ts';
import {
  discoverTable,
  findTable,
  latestYear,
  listingFetcher,
  listingUrl,
  parseListing,
  type GetListing,
  type ListingEntry,
} from './discover.ts';
import { TABLES, type TableEntry } from './tables.ts';

// Recorded PxWeb API v1 listings (2026-12-13; rpk, tjt, 13mx and the key figures 2026-12-21; vaenn 2026-12-22), trimmed to the entries the tests need.
const here = import.meta.dirname;
function recorded(name: string): ListingEntry[] {
  return parseListing(JSON.parse(readFileSync(join(here, 'fixtures', name), 'utf8')), name);
}
const LISTINGS: Record<string, ListingEntry[]> = {
  'StatFin/ashi': recorded('StatFin-ashi.json'),
  'StatFin/asvu': recorded('StatFin-asvu.json'),
  'StatFin/rpk': recorded('StatFin-rpk.json'),
  'StatFin/tjt': recorded('StatFin-tjt.json'),
  'StatFin/vaenn': recorded('StatFin-vaenn.json'),
  'StatFin_Passiivi/ashi': recorded('StatFin_Passiivi-ashi.json'),
  Postinumeroalueittainen_avoin_tieto: recorded('Paavo-root.json'),
  'Postinumeroalueittainen_avoin_tieto/2026': recorded('Paavo-2026.json'),
  Kuntien_avainluvut: recorded('Kuntien_avainluvut-root.json'),
  'Kuntien_avainluvut/2026': recorded('Kuntien_avainluvut-2026.json'),
};

/** The geometry vintage of the recorded listings. */
const VINTAGE = 2026;

/** A GetListing over in-memory listings that records which listings were asked for. */
function fakeListings(listings: Record<string, ListingEntry[]>): GetListing & { asked: string[] } {
  const asked: string[] = [];
  const get = (database: string, folder: string): Promise<ListingEntry[]> => {
    const key = [database, folder].filter((s) => s !== '').join('/');
    asked.push(key);
    const listing = listings[key];
    return listing ? Promise.resolve(listing) : Promise.reject(new Error(`no fixture for ${key}`));
  };
  return Object.assign(get, { asked });
}

const table = (id: string): TableEntry => {
  const t = TABLES.find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t;
};

describe('listing matching', () => {
  test('Table found in its folder: file interface URL and updated time', async () => {
    const found = await discoverTable(table('13mu'), fakeListings(LISTINGS), VINTAGE);
    assert.equal(found.file, '13mu.px');
    assert.equal(found.url, 'https://pxdata.stat.fi/database/StatFin/ashi/13mu.px');
    assert.equal(found.updated, '2026-07-01T17:44:10');
    assert.equal(found.publicationYear, undefined);
  });

  test('every registered table is found in the recorded listings', async () => {
    const get = fakeListings(LISTINGS);
    const found = await Promise.all(TABLES.map((t) => discoverTable(t, get, VINTAGE)));
    assert.deepEqual(
      found.map((f) => f.url.replace('https://pxdata.stat.fi/database/', '')),
      [
        'StatFin/ashi/13mu.px',
        'StatFin/ashi/15is.px',
        'StatFin/asvu/15fa.px',
        'StatFin/ashi/13mx.px',
        'StatFin/tjt/14ww.px',
        'StatFin/rpk/13ex.px',
        'StatFin/vaenn/14wx.px',
        'Kuntien_avainluvut/2026/142h_al2026_ka_as.px',
        'Postinumeroalueittainen_avoin_tieto/2026/12ey_ja2026.px',
        'Postinumeroalueittainen_avoin_tieto/2026/12f1_ja2026.px',
        'Postinumeroalueittainen_avoin_tieto/2026/12f2_ja2026.px',
        'Postinumeroalueittainen_avoin_tieto/2026/12f4_ja2026.px',
      ],
    );
    assert.ok(!get.asked.includes('StatFin_Passiivi/ashi'), 'no archive lookup when all are found');
  });

  test('the title must start with "<id> -- ", not just the id', () => {
    const listing: ListingEntry[] = [
      { id: '13mux.px', type: 't', text: '13mux -- Something else', updated: 'x' },
      { id: '13mu', type: 'l', text: '13mu -- a folder' },
    ];
    assert.equal(findTable(listing, '13mu'), undefined);
  });

  test('Two entries for one table: names the table and both files', () => {
    const listing = [
      ...(LISTINGS['StatFin/ashi'] ?? []),
      { id: '13mu_uusi.px', type: 't', text: '13mu -- Uusi versio', updated: 'x' },
    ];
    assert.throws(() => findTable(listing, '13mu'), /13mu: 2 entries .*13mu\.px, 13mu_uusi\.px/);
  });
});

describe('archive detection', () => {
  const withoutActive15is = {
    ...LISTINGS,
    'StatFin/ashi': (LISTINGS['StatFin/ashi'] ?? []).filter((e) => !e.text.startsWith('15is ')),
  };

  test('Table moved to the archive: the error says archived and names the archive file', async () => {
    const get = fakeListings({
      ...withoutActive15is,
      'StatFin_Passiivi/ashi': [
        ...(LISTINGS['StatFin_Passiivi/ashi'] ?? []),
        {
          id: 'statfin_pas_15is.px',
          type: 't',
          text: '15is -- Vanhojen osakeasuntojen hintaindeksi, neljännesvuosittain',
          updated: '2027-03-01T08:00:00',
        },
      ],
    });
    await assert.rejects(
      discoverTable(table('15is'), get, VINTAGE),
      /15is: archived .*StatFin_Passiivi\/ashi as statfin_pas_15is\.px/,
    );
  });

  test('Table gone: the error names the table as not found', async () => {
    await assert.rejects(
      discoverTable(table('15is'), fakeListings(withoutActive15is), VINTAGE),
      /15is: not found in StatFin\/ashi or StatFin_Passiivi\/ashi/,
    );
  });

  test('an archived 13mt in the recorded archive listing is recognised', () => {
    assert.equal(
      findTable(LISTINGS['StatFin_Passiivi/ashi'] ?? [], '13mt')?.id,
      'statin_pas_13mt.px',
    );
  });
});

describe('Paavo publications', () => {
  test('New publication year: tables come from the latest year folder', async () => {
    const found = await discoverTable(table('12ey'), fakeListings(LISTINGS), VINTAGE);
    assert.equal(found.folder, '2026');
    assert.equal(found.publicationYear, 2026);
    assert.equal(
      found.url,
      'https://pxdata.stat.fi/database/Postinumeroalueittainen_avoin_tieto/2026/12ey_ja2026.px',
    );
  });

  test('only four-digit folder ids count as publication years', () => {
    assert.equal(
      latestYear([
        { id: '2025', type: 'l', text: '2025 julkaistu aineisto' },
        { id: 'Työmarkkinat 2017', type: 'l', text: 'Työmarkkinat 2017' },
        { id: '9999.px', type: 't', text: '9999 -- table' },
      ]),
      2025,
    );
  });

  test('Incomplete latest publication: names the table and the folder, no fallback', async () => {
    const get = fakeListings({
      ...LISTINGS,
      'Postinumeroalueittainen_avoin_tieto/2026': (
        LISTINGS['Postinumeroalueittainen_avoin_tieto/2026'] ?? []
      ).filter((e) => !e.text.startsWith('12f4 ')),
    });
    await assert.rejects(
      discoverTable(table('12f4'), get, VINTAGE),
      /12f4: not in the latest Paavo publication Postinumeroalueittainen_avoin_tieto\/2026/,
    );
    assert.ok(!get.asked.includes('Postinumeroalueittainen_avoin_tieto/2025'));
  });
});

describe('municipal key figures', () => {
  const keyFigures = (folders: string[], files: ListingEntry[]) =>
    fakeListings({
      Kuntien_avainluvut: folders.map((id) => ({ id, type: 'l', text: `${id} aluejaolla` })),
      ...Object.fromEntries(folders.map((id) => [`Kuntien_avainluvut/${id}`, files])),
    });

  test('the time series comes from the area-division year folder of the geometry vintage', async () => {
    const found = await discoverTable(table('142h'), fakeListings(LISTINGS), VINTAGE);
    assert.equal(found.folder, '2026');
    assert.equal(found.file, '142h_al2026_ka_as.px');
    assert.equal(
      found.url,
      'https://pxdata.stat.fi/database/Kuntien_avainluvut/2026/142h_al2026_ka_as.px',
    );
    assert.equal(found.updated, '2026-12-18T12:15:30');
    assert.equal(found.publicationYear, undefined);
  });

  test('matched by file name, not by the "142h -- " title of the area time series', () => {
    const listing = LISTINGS['Kuntien_avainluvut/2026'] ?? [];
    assert.equal(findTable(listing, '142h')?.id, '142h_al2026.px');
  });

  test('Latest folder year is not the vintage: names the table, both years, no fallback', async () => {
    const get = keyFigures(['2025', '2026', '2027'], []);
    await assert.rejects(
      discoverTable(table('142h'), get, VINTAGE),
      /142h: the latest area-division year in Kuntien_avainluvut is 2027, not the geometry vintage 2026/,
    );
    assert.deepEqual(get.asked, ['Kuntien_avainluvut']);
  });

  test('Vintage newer than the latest folder fails as well', async () => {
    await assert.rejects(
      discoverTable(table('142h'), keyFigures(['2025'], []), VINTAGE),
      /is 2025, not the geometry vintage 2026/,
    );
  });

  test('Time series missing from the folder: names the table, the folder and the file', async () => {
    const without = (LISTINGS['Kuntien_avainluvut/2026'] ?? []).filter(
      (e) => !e.id.endsWith('_ka_as.px'),
    );
    await assert.rejects(
      discoverTable(table('142h'), keyFigures(['2026'], without), VINTAGE),
      /142h: not in the latest area-division year Kuntien_avainluvut\/2026 as 142h_al2026_ka_as\.px/,
    );
  });

  test('a database without year folders fails and names the table', async () => {
    await assert.rejects(
      discoverTable(table('142h'), keyFigures([], []), VINTAGE),
      /142h: no area-division year folder in Kuntien_avainluvut/,
    );
  });

  test('the vintage does not constrain the Paavo publication year', async () => {
    const found = await discoverTable(table('12ey'), fakeListings(LISTINGS), 2025);
    assert.equal(found.publicationYear, 2026);
  });
});

describe('listing fetcher', () => {
  /** Answers from the recorded listings; anything else is a 404. */
  const recordedFetch = () =>
    fakeFetch((call) => {
      const listing = LISTINGS[call.url.replace('https://pxdata.stat.fi/PxWeb/api/v1/fi/', '')];
      return listing ? Response.json(listing) : new Response('not found', { status: 404 });
    });

  test('Request headers: only pxdata.stat.fi, the project user agent, no credentials', async () => {
    const { fetch, calls } = recordedFetch();
    const get = listingFetcher({ fetch });
    await Promise.all(TABLES.map((t) => discoverTable(t, get, VINTAGE)));
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(new URL(call.url).host, 'pxdata.stat.fi');
      assert.equal(call.headers.get('user-agent'), USER_AGENT);
      assert.equal(call.headers.get('authorization'), null);
      assert.equal(call.headers.get('cookie'), null);
    }
  });

  test('each listing is requested once per run', async () => {
    const { fetch, calls } = recordedFetch();
    const get = listingFetcher({ fetch });
    await Promise.all(TABLES.map((t) => discoverTable(t, get, VINTAGE)));
    const urls = calls.map((c) => c.url);
    assert.equal(new Set(urls).size, urls.length);
    assert.deepEqual(urls.sort(), [
      listingUrl('Kuntien_avainluvut', ''),
      listingUrl('Kuntien_avainluvut', '2026'),
      listingUrl('Postinumeroalueittainen_avoin_tieto', ''),
      listingUrl('Postinumeroalueittainen_avoin_tieto', '2026'),
      listingUrl('StatFin', 'ashi'),
      listingUrl('StatFin', 'asvu'),
      listingUrl('StatFin', 'rpk'),
      listingUrl('StatFin', 'tjt'),
      listingUrl('StatFin', 'vaenn'),
    ]);
  });

  test('a listing request that times out is retried once, then fails and names the listing', async () => {
    const { fetch, calls } = hangingFetch();
    const { sleep, slept } = instantSleep();
    const get = listingFetcher({ fetch, timeoutMs: 20, sleep });
    await assert.rejects(
      get('StatFin', 'ashi'),
      /timeout after 0\.02 s for https:\/\/pxdata\.stat\.fi\/PxWeb\/api\/v1\/fi\/StatFin\/ashi \(after one retry\)/,
    );
    assert.equal(calls.length, 2);
    assert.deepEqual(slept, [2000]);
  });

  test('a changed listing format fails loudly', async () => {
    const notArray = fakeFetch(() => Response.json({ tables: [] }));
    await assert.rejects(listingFetcher(notArray)('StatFin', 'ashi'), /not a JSON array/);
    const noEntries = fakeFetch(() => Response.json([{ foo: 1 }]));
    await assert.rejects(
      listingFetcher(noEntries)('StatFin', 'ashi'),
      /no table or folder entries/,
    );
  });

  test('a 404 listing is not retried', async () => {
    const { fetch, calls } = fakeFetch(() => new Response('', { status: 404 }));
    await assert.rejects(listingFetcher({ fetch })('StatFin', 'nope'), /HTTP 404/);
    assert.equal(calls.length, 1);
  });
});
