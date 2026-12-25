// Turns the served platforms and stops of a timetable into places: one per station, and one per
// tram or bus stop, whose two directions are stops of their own in the timetable.

import { dayCount, type GtfsStop, type ServedStop, type Timetable } from './gtfs.ts';
import type { LayerPoint } from './layer.ts';
import { type Asset, writePoints } from './polygons.ts';
import { toTm35 } from './tm35fin.ts';

/** Stops of one name without a station are one place when they are at most this far apart. */
export const MERGE_METRES = 200;
/** A place counts when it has service on at least this many of the days counted. */
export const MIN_SERVICE_DAYS = 8;

export type TransitKind = 'juna-asema' | 'metroasema' | 'raitiovaunupysäkki' | 'bussipysäkki';
export type TransitSource = 'digitraffic' | 'hsl' | 'tampere' | 'fintraffic';

export interface TransitPlace extends LayerPoint {
  /** `<source>:<stop id>`: the station's id, or the smallest id of the merged stops. */
  id: string;
  name: string;
  kind: TransitKind;
  source: TransitSource;
  /** The number of days with service. */
  days: number;
}

/** A timetable that was read, for the summary. */
export interface TimetableSource {
  name: string;
  url: string;
  /** The last day the timetable covers, `YYYY-MM-DD`. */
  lastDay: string;
}

/** Groups stops so that any two at most `MERGE_METRES` apart are together, also through others. */
function nearGroups<S extends GtfsStop>(stops: readonly S[]): S[][] {
  let groups: { stop: S; x: number; y: number }[][] = [];
  for (const stop of stops) {
    const [x, y] = toTm35(stop.lon, stop.lat);
    const near = groups.filter((group) =>
      group.some((other) => Math.hypot(other.x - x, other.y - y) <= MERGE_METRES),
    );
    groups = [...groups.filter((group) => !near.includes(group)), [...near.flat(), { stop, x, y }]];
  }
  return groups.map((group) => group.map(({ stop }) => stop));
}

const mean = (values: readonly number[]): number =>
  values.reduce((sum, v) => sum + v, 0) / values.length;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

/**
 * The places of a timetable, sorted by id. Stops of one kind with the same parent station are one
 * place, at its point and with its name. The others are merged by name within `MERGE_METRES`, at
 * the mean of their points. `nameOf` changes a stop's name before the merge.
 */
export function mergePlaces(
  { served, stops }: Pick<Timetable<TransitKind>, 'served' | 'stops'>,
  source: TransitSource,
  nameOf: (name: string) => string = (name) => name,
): TransitPlace[] {
  const place = (at: GtfsStop, group: readonly ServedStop<TransitKind>[]): TransitPlace => {
    if (at.name === '' || !Number.isFinite(at.lon) || !Number.isFinite(at.lat)) {
      throw new Error(`stop ${at.id} has no name or no point`);
    }
    return {
      id: `${source}:${at.id}`,
      name: nameOf(at.name),
      kind: group[0]!.kind,
      source,
      days: dayCount(group.reduce((days, s) => days | s.days, 0)),
      lon: at.lon,
      lat: at.lat,
    };
  };
  const places: TransitPlace[] = [];
  const platforms = served.filter((s) => s.parent !== '');
  for (const group of groupBy(platforms, (s) => `${s.kind} ${s.parent}`).values()) {
    const { id, parent } = group[0]!;
    const station = stops.get(parent);
    if (station === undefined) throw new Error(`stop ${id}: unknown station ${parent}`);
    places.push(place(station, group));
  }
  const single = served.filter((s) => s.parent === '');
  for (const named of groupBy(single, (s) => `${s.kind} ${nameOf(s.name)}`).values()) {
    for (const group of nearGroups(named)) {
      const first = group.map((s) => s.id).sort(byText)[0]!;
      places.push(
        place(
          {
            ...group[0]!,
            id: first,
            lon: mean(group.map((s) => s.lon)),
            lat: mean(group.map((s) => s.lat)),
          },
          group,
        ),
      );
    }
  }
  places.sort((a, b) => byText(a.id, b.id));
  const twice = places.find((p, i) => p.id === places[i + 1]?.id);
  if (twice) throw new Error(`station ${twice.id} has two kinds of stops`);
  return places;
}

/** Splits places into those with regular service and those left out for too few days. */
export function regularService(places: readonly TransitPlace[]): {
  places: TransitPlace[];
  rare: TransitPlace[];
} {
  return {
    places: places.filter((p) => p.days >= MIN_SERVICE_DAYS),
    rare: places.filter((p) => p.days < MIN_SERVICE_DAYS),
  };
}

/** Writes the places gzipped as GeoJSON points with id, name, kind and source. */
export function writeTransitPlaces(
  dir: string,
  name: string,
  places: readonly TransitPlace[],
): Asset {
  return writePoints(dir, name, places, ({ id, name, kind, source }) => ({
    id,
    name,
    kind,
    source,
  }));
}
