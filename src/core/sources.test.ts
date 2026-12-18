import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { latestUpdated, parseSources, releaseDate, sourceNameKey, sourcesFile } from './sources.ts';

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

  test('the newest table update is the latest date', () => {
    assert.equal(latestUpdated(parseSources(FILE)), '2026-11-03');
    assert.equal(latestUpdated({ release: FILE.release, sources: [] }), undefined);
  });
});

describe('sources file from the lock file', () => {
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
