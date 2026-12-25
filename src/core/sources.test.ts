import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  latestUpdated,
  parseSources,
  releaseDate,
  releasePage,
  sourceNameKey,
  sourcesFile,
} from './sources.ts';

const FILE = {
  release: { tag: 'stats-2026-12-17-f0dbe04d', date: '2026-12-17' },
  sources: [
    {
      id: '13mu',
      kind: 'table',
      updated: '2026-07-01T17:44:10',
      fetchedAt: '2026-12-13T20:29:48.796Z',
    },
    {
      id: '12ey',
      kind: 'table',
      updated: '2026-11-03T14:49:44',
      fetchedAt: '2026-12-13T20:29:49.624Z',
    },
    { id: 'alue_43_20260625', kind: 'classification', fetchedAt: '2026-12-16T17:28:26.195Z' },
  ],
};

const fails = (json: unknown) =>
  assert.throws(() => parseSources(json), /sources file is not valid/);

describe('sources file', () => {
  test('a valid file is accepted as it is', () => {
    assert.deepEqual(parseSources(FILE), FILE);
  });

  test('a classification has no update time', () => {
    const file = parseSources(FILE);
    assert.equal(file.sources[2]?.updated, undefined);
    const withUpdated = { ...FILE.sources[2], updated: '2026-06-25T00:00:00' };
    fails({ ...FILE, sources: [withUpdated] });
  });

  test('a table needs its update time', () => {
    fails({ ...FILE, sources: [{ id: '13mu', kind: 'table', fetchedAt: '2026-12-13T20:29:48Z' }] });
  });

  test('an unknown kind is rejected', () => {
    fails({ ...FILE, sources: [{ ...FILE.sources[0], kind: 'dataset' }] });
    fails({ ...FILE, sources: [{ ...FILE.sources[0], kind: undefined }] });
  });

  test('a bad date is rejected', () => {
    for (const updated of ['2026-13-01T00:00:00', '2026-02-30', '1.7.2026', '', 20260701]) {
      fails({ ...FILE, sources: [{ ...FILE.sources[0], updated }] });
    }
    fails({ ...FILE, sources: [{ ...FILE.sources[0], fetchedAt: 'yesterday' }] });
    fails({ ...FILE, release: { ...FILE.release, date: '2026-12-18' } });
  });

  test('a bad id is rejected', () => {
    for (const id of ['13MU', '13mu.px', '../x', '', 7]) {
      fails({ ...FILE, sources: [{ ...FILE.sources[0], id }] });
    }
    fails({ ...FILE, sources: [FILE.sources[0], FILE.sources[0]] });
  });

  test('a bad release tag or shape is rejected', () => {
    fails({ ...FILE, release: { tag: 'stats-latest', date: '2026-12-17' } });
    fails({ ...FILE, sources: {} });
    fails(null);
    fails([]);
  });

  test('a shop release is accepted and checked', () => {
    const shops = {
      tag: 'layers-2026-12-19-193c281a',
      osm: '2026-12-18T21:21:19Z',
      count: 2824,
      url: 'https://github.com/o/r/releases/tag/layers-2026-12-19-193c281a',
    };
    assert.deepEqual(parseSources({ ...FILE, shops }), { ...FILE, shops });
    for (const bad of [
      { tag: 'stats-2026-12-19-193c281a' },
      { tag: 'shops-2026-12-19-193c281a' },
      { osm: 'yesterday' },
      { count: -1 },
      { url: 'https://example.com/releases/tag/layers-2026-12-19-193c281a' },
      { url: 'https://github.com/o/r/releases/tag/layers-2026-12-18-193c281a' },
    ]) {
      fails({ ...FILE, shops: { ...shops, ...bad } });
    }
    fails({ ...FILE, shops: 'shops' });
  });

  test('a building release is accepted and checked', () => {
    const buildings = {
      tag: 'buildings-2026-12-23-45cab80c',
      date: '2026-12-22',
      url: 'https://github.com/o/r/releases/tag/buildings-2026-12-23-45cab80c',
    };
    assert.deepEqual(parseSources({ ...FILE, buildings }), { ...FILE, buildings });
    for (const bad of [
      { tag: 'shops-2026-12-23-45cab80c' },
      { tag: undefined },
      { date: '2026-02-30' },
      { date: 'Tue, 22 Dec 2026 05:01:39 GMT' },
      { date: undefined },
      { url: 'https://example.com/releases/tag/buildings-2026-12-23-45cab80c' },
      { url: 'https://github.com/o/r/releases/tag/buildings-2026-12-22-45cab80c' },
      { url: undefined },
    ]) {
      fails({ ...FILE, buildings: { ...buildings, ...bad } });
    }
    fails({ ...FILE, buildings: 'buildings' });
    fails({ ...FILE, buildings: null });
  });

  test('the schools and daycares of a layer release are accepted and checked', () => {
    const places = {
      tag: 'layers-2026-12-23-396c3536',
      osm: '2026-12-22T21:21:12Z',
      url: 'https://github.com/o/r/releases/tag/layers-2026-12-23-396c3536',
      schools: { year: 2025, school: 1965, upper: 373 },
      daycares: { read: '2026-12-23', count: 3441 },
    };
    assert.deepEqual(parseSources({ ...FILE, places }), { ...FILE, places });
    const { daycares, ...schoolsOnly } = places;
    assert.deepEqual(parseSources({ ...FILE, places: schoolsOnly }).places, schoolsOnly);
    for (const bad of [
      { tag: 'shops-2026-12-23-396c3536' },
      { osm: 'yesterday' },
      { url: 'https://example.com/releases/tag/layers-2026-12-23-396c3536' },
      { schools: { ...places.schools, year: '2025' } },
      { schools: { ...places.schools, upper: -1 } },
      { daycares: { ...daycares, read: '23.12.2026' } },
      { daycares: [] },
    ]) {
      fails({ ...FILE, places: { ...places, ...bad } });
    }
  });

  test('the stations and stops of a layer release are accepted and checked', () => {
    const transit = {
      tag: 'layers-2027-01-03-396c3536',
      osm: '2027-01-02T21:21:12Z',
      url: 'https://github.com/o/r/releases/tag/layers-2027-01-03-396c3536',
      read: '2027-01-03',
      rail: 195,
      metro: 30,
      tram: 211,
      bus: 37792,
    };
    assert.deepEqual(parseSources({ ...FILE, transit }), { ...FILE, transit });
    const { metro, tram, bus, ...railOnly } = transit;
    assert.deepEqual(parseSources({ ...FILE, transit: railOnly }).transit, railOnly);
    assert.equal(parseSources({ ...FILE, transit: { ...railOnly, metro } }).transit?.metro, 30);
    for (const bad of [
      { tag: 'shops-2027-01-03-396c3536' },
      { osm: 'yesterday' },
      { url: 'https://example.com/releases/tag/layers-2027-01-03-396c3536' },
      { read: '3.1.2027' },
      { rail: '195' },
      { tram: tram - 1000 },
      { metro: null },
      { bus: `${bus}` },
      { rail: undefined, metro: undefined, tram: undefined, bus: undefined },
    ]) {
      fails({ ...FILE, transit: { ...transit, ...bad } });
    }
    fails({ ...FILE, transit: [] });
  });

  test('the newest table update is the latest date', () => {
    assert.equal(latestUpdated(parseSources(FILE)), '2026-11-03');
    assert.equal(latestUpdated({ release: FILE.release, sources: [] }), undefined);
  });
});

describe('sources file from the lock file', () => {
  test('the release page comes from an asset URL', () => {
    assert.equal(
      releasePage(
        'https://github.com/o/r/releases/download/layers-2026-12-19-193c281a/shops.zones.geojson.gz',
      ),
      'https://github.com/o/r/releases/tag/layers-2026-12-19-193c281a',
    );
    assert.throws(() => releasePage('https://example.com/zones.geojson.gz'), /not a release asset/);
  });

  test('the release date comes from the tag', () => {
    assert.equal(releaseDate('stats-2026-12-17-f0dbe04d'), '2026-12-17');
    assert.throws(() => releaseDate('stats-2026-12-17'), /not a statistics release tag/);
  });

  test('every lock source becomes one entry with the same id and times', () => {
    const file = sourcesFile('stats-2026-12-17-f0dbe04d', [
      { table: '13mu', updated: '2026-07-01T17:44:10', fetchedAt: '2026-12-13T20:29:48.796Z' },
      {
        table: 'alue_43_20260625',
        kind: 'classification',
        fetchedAt: '2026-12-16T17:28:26.195Z',
      },
    ]);
    assert.deepEqual(file, {
      release: FILE.release,
      sources: [FILE.sources[0], FILE.sources[2]],
    });
  });
});

describe('source name keys', () => {
  test('a table id is its own key', () => {
    assert.equal(sourceNameKey('13mu'), '13mu');
  });

  test('a classification drops its date', () => {
    assert.equal(sourceNameKey('alue_43_20260625'), 'alue_43');
  });

  test('a correspondence joins its classification families', () => {
    assert.equal(sourceNameKey('kunta_1_20260101#maakunta_1_20260101'), 'kunta_maakunta');
  });
});
