import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { GtfsStop, ServedStop } from './gtfs.ts';
import { mergePlaces, regularService, type TransitKind } from './places-merge.ts';
import { fromTm35 } from './tm35fin.ts';

/** A stop `dx` metres east of a point in Tampere. */
function stop(id: string, name: string, dx: number, parent = ''): GtfsStop {
  const [lon, lat] = fromTm35(327000 + dx, 6822000);
  return { id, name, lon, lat, parent };
}

function merge(
  served: [GtfsStop, TransitKind, number][],
  stations: GtfsStop[] = [],
  nameOf?: (name: string) => string,
) {
  const stops = new Map([...stations, ...served.map(([s]) => s)].map((s) => [s.id, s]));
  const list = served.map(([s, kind, days]): ServedStop<TransitKind> => ({ ...s, kind, days }));
  return mergePlaces({ served: list, stops }, 'hsl', nameOf);
}

describe('mergePlaces', () => {
  test('metro platforms become their station, with the days of both', () => {
    const station = stop('S', 'Kamppi', 50);
    const places = merge(
      [
        [stop('2', 'Kamppi, laituri 2', 0, 'S'), 'metroasema', 0b0011],
        [stop('1', 'Kamppi, laituri 1', 400, 'S'), 'metroasema', 0b0110],
      ],
      [station],
    );
    assert.deepEqual(places, [
      {
        id: 'hsl:S',
        name: 'Kamppi',
        kind: 'metroasema',
        source: 'hsl',
        days: 3,
        lon: station.lon,
        lat: station.lat,
      },
    ]);
  });

  test('tram stops of one name join in a chain, in any order, at the mean of their points', () => {
    const [a, b, c] = [stop('3', 'Tori', 0), stop('1', 'Tori', 300), stop('2', 'Tori', 150)];
    const places = merge([a, b, c].map((s) => [s, 'raitiovaunupysäkki', 1]));
    assert.equal(places.length, 1);
    assert.equal(places[0]?.id, 'hsl:1');
    assert.ok(Math.abs(places[0].lon - c.lon) < 1e-6);
  });

  test('the same name 900 m apart is two places, sorted by id', () => {
    const places = merge([
      [stop('9', 'Tori', 900), 'raitiovaunupysäkki', 1],
      [stop('1', 'Tori', 0), 'raitiovaunupysäkki', 1],
    ]);
    assert.deepEqual(
      places.map((p) => p.id),
      ['hsl:1', 'hsl:9'],
    );
  });

  test('names are changed before the merge', () => {
    const places = merge(
      [
        [stop('0951', 'Sorin aukio B', 0), 'raitiovaunupysäkki', 1],
        [stop('0950', 'Sorin aukio A', 20), 'raitiovaunupysäkki', 1],
      ],
      [],
      (name) => name.replace(/ [AB]$/, ''),
    );
    assert.deepEqual(
      places.map((p) => [p.id, p.name]),
      [['hsl:0950', 'Sorin aukio']],
    );
  });

  test('a metro station and a tram stop of one name stay two places', () => {
    const places = merge([
      [stop('S', 'Itäkeskus', 0), 'metroasema', 1],
      [stop('2', 'Itäkeskus', 100), 'raitiovaunupysäkki', 1],
    ]);
    assert.deepEqual(
      places.map((p) => [p.id, p.kind]),
      [
        ['hsl:2', 'raitiovaunupysäkki'],
        ['hsl:S', 'metroasema'],
      ],
    );
  });

  test('a station shared by two kinds fails, since its id would not be unique', () => {
    assert.throws(
      () =>
        merge(
          [
            [stop('1', 'Itäkeskus', 0, 'S'), 'metroasema', 1],
            [stop('2', 'Itäkeskus', 100, 'S'), 'raitiovaunupysäkki', 1],
          ],
          [stop('S', 'Itäkeskus', 0)],
        ),
      /station hsl:S has two kinds of stops/,
    );
  });

  test('an unknown station or a place without a point fails, naming it', () => {
    assert.throws(
      () => merge([[stop('1', 'Kamppi', 0, 'S'), 'metroasema', 1]]),
      /stop 1: unknown station S/,
    );
    assert.throws(
      () => merge([[{ ...stop('1', 'Kamppi', 0), lon: NaN }, 'metroasema', 1]]),
      /stop 1 has no name or no point/,
    );
  });
});

test('regularService keeps places with at least 8 days', () => {
  const [base] = merge([[stop('1', 'Tori', 0), 'raitiovaunupysäkki', 1]]);
  const [seven, eight] = [7, 8].map((days) => ({ ...base!, days }));
  assert.deepEqual(regularService([seven!, eight!]), { places: [eight], rare: [seven] });
});
