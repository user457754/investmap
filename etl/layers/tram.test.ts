import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { gunzipSync } from 'node:zlib';

import { fakeFetch, instantSleep } from '../test-fetch.ts';
import { writeTimetable } from './fixture-sources.ts';
import type { TransitPlace } from './places-merge.ts';
import { checkTram, fetchTram, TRAM_FEEDS, TRAM_RANGES, tramKind, tramLayer } from './tram.ts';

const RUN = '2026-12-24';
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tram-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function recorded(broken?: string): typeof fetch {
  return fakeFetch(({ url }) => {
    const feed = TRAM_FEEDS.find((f) => f.url === url);
    if (!feed || feed.source === broken) return new Response('down', { status: 503 });
    const zip = join(dir, `${feed.source}.zip`);
    writeTimetable(zip, feed.source);
    return new Response(readFileSync(zip));
  }).fetch;
}

test('reads both feeds: metro, tram and light rail, not the commuter train', async () => {
  const work = join(dir, 'work');
  const read = await fetchTram(work, RUN, { fetch: recorded() });
  assert.deepEqual(
    read.places.map((p) => [p.id, p.name, p.kind, p.source]),
    [
      ['hsl:1000111', 'Itäkeskuksen metroasema', 'metroasema', 'hsl'],
      ['hsl:1010419', 'Hallituskatu', 'raitiovaunupysäkki', 'hsl'],
      ['hsl:1999999', 'Itäkeskus', 'raitiovaunupysäkki', 'hsl'],
      ['tampere:0950', 'Sorin aukio', 'raitiovaunupysäkki', 'tampere'],
    ],
  );
  assert.deepEqual(
    read.sources.map((s) => [s.name, s.lastDay]),
    [
      ['HSL', '2027-02-20'],
      ['Tampereen kaupunki', '2027-02-21'],
    ],
  );
  assert.deepEqual(readdirSync(work), []);
  const layer = tramLayer(read);
  const asset = layer.write(dir, 'tram.gz', read.places);
  const { features } = JSON.parse(gunzipSync(readFileSync(asset.path)).toString()) as {
    features: { properties: unknown }[];
  };
  assert.deepEqual(features[3]?.properties, {
    id: 'tampere:0950',
    name: 'Sorin aukio',
    kind: 'raitiovaunupysäkki',
    source: 'tampere',
  });
});

test('a failing feed fails the read, named', async () => {
  const { sleep } = instantSleep();
  await assert.rejects(
    fetchTram(dir, RUN, { fetch: recorded('tampere'), sleep }),
    /Tampereen kaupunki timetable: .*503/,
  );
});

test('route types', () => {
  assert.equal(tramKind(1), 'metroasema');
  assert.deepEqual([0, 900, 906].map(tramKind), Array(3).fill('raitiovaunupysäkki'));
  assert.deepEqual([2, 3, 4, 109, 702, 907].map(tramKind), Array(6).fill(undefined));
});

test('each kind and source has its bounds, and the layer its drop limit', () => {
  const places = (counts: readonly number[]) =>
    TRAM_RANGES.flatMap(({ kind, source }, i) =>
      Array.from({ length: counts[i]! }, () => ({ kind, source }) as TransitPlace),
    );
  const check = (counts: readonly number[], previous?: number) =>
    checkTram(places(counts), previous);
  assert.deepEqual(check([30, 178, 33], 241), []);
  assert.deepEqual(check([30, 40, 33]), ['40 HSL tram stops; expected between 140 and 280']);
  assert.deepEqual(check([24, 178, 33]), ['24 HSL metro stations; expected between 25 and 45']);
  assert.deepEqual(check([30, 178, 71]), ['71 Tampere tram stops; expected between 25 and 70']);
  assert.match(check([30, 150, 33], 241).join(), /213 metro stations and tram stops is 11\.6 %/);
});
