// The metro and tram layer: the metro stations and the tram and light rail stops of the Helsinki
// region (HSL) and the tram stops of Tampere, from the two timetables.

import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { downloadFile } from '../download.ts';
import type { RequestOptions } from '../http.ts';
import { checkCount } from './check.ts';
import { readTimetable } from './gtfs.ts';
import type { Layer } from './layer.ts';
import {
  mergePlaces,
  regularService,
  type TimetableSource,
  type TransitKind,
  type TransitPlace,
  type TransitSource,
  writeTransitPlaces,
} from './places-merge.ts';

interface TramFeed {
  source: Extract<TransitSource, 'hsl' | 'tampere'>;
  name: string;
  url: string;
  nameOf?: (name: string) => string;
}

export const TRAM_FEEDS: readonly TramFeed[] = [
  { source: 'hsl', name: 'HSL', url: 'https://infopalvelut.storage.hsldev.com/gtfs/hsl.zip' },
  {
    source: 'tampere',
    name: 'Tampereen kaupunki',
    url: 'https://data.itsfactory.fi/journeys/files/gtfs/latest/gtfs_tampere.zip',
    // Tampere names each direction's stop with a letter: "Sorin aukio A" and "Sorin aukio B".
    nameOf: (name) => name.replace(/ [AB]$/, ''),
  },
];

/** Bounds per kind and source; 30, 178 and 33 on 24 December 2026. */
export const TRAM_RANGES: readonly {
  noun: string;
  kind: TransitKind;
  source: TransitSource;
  range: readonly [number, number];
}[] = [
  { noun: 'HSL metro stations', kind: 'metroasema', source: 'hsl', range: [25, 45] },
  { noun: 'HSL tram stops', kind: 'raitiovaunupysäkki', source: 'hsl', range: [140, 280] },
  { noun: 'Tampere tram stops', kind: 'raitiovaunupysäkki', source: 'tampere', range: [25, 70] },
];

export interface TramRead {
  sources: TimetableSource[];
  /** Sorted by id. */
  places: TransitPlace[];
  /** Left out for having service on too few days. */
  rare: TransitPlace[];
}

/** GTFS route types: 1 metro, 0 tram; HSL marks its light rail with the extended type 900. */
export const tramKind = (type: number): TransitKind | undefined =>
  type === 1
    ? 'metroasema'
    : type === 0 || (type >= 900 && type <= 906)
      ? 'raitiovaunupysäkki'
      : undefined;

/** Reads one feed's timetable `zip`. */
export async function readTramFeed(
  feed: TramFeed,
  zip: string,
  runDate: string,
): Promise<TramRead> {
  const timetable = await readTimetable(zip, tramKind, runDate);
  return {
    sources: [{ name: feed.name, url: feed.url, lastDay: timetable.lastDay }],
    ...regularService(mergePlaces(timetable, feed.source, feed.nameOf)),
  };
}

/** Downloads and reads the feeds one after another, through `dir`. */
export async function fetchTram(
  dir: string,
  runDate: string,
  options: RequestOptions,
): Promise<TramRead> {
  const reads: TramRead[] = [];
  for (const feed of TRAM_FEEDS) {
    const zip = join(dir, `${feed.source}-gtfs.zip`);
    try {
      await downloadFile(feed.url, zip, { timeoutMs: 10 * 60_000, ...options });
      reads.push(await readTramFeed(feed, zip, runDate));
    } catch (error) {
      throw new Error(`${feed.name} timetable: ${(error as Error).message}`, { cause: error });
    } finally {
      rmSync(zip, { force: true });
    }
  }
  return joinTramReads(reads);
}

/** The feeds' reads as one. The source begins each id, so the feeds' order keeps the ids sorted. */
export function joinTramReads(reads: readonly TramRead[]): TramRead {
  return {
    sources: reads.flatMap((r) => r.sources),
    places: reads.flatMap((r) => r.places),
    rare: reads.flatMap((r) => r.rare),
  };
}

/** The bounds per kind and source, and the whole layer's drop from the locked release. */
export function checkTram(places: readonly TransitPlace[], previous: number | undefined): string[] {
  return [
    ...TRAM_RANGES.flatMap(({ noun, kind, source, range }) => {
      const count = places.filter((p) => p.kind === kind && p.source === source).length;
      return checkCount(noun, count, undefined, range);
    }),
    ...checkCount('metro stations and tram stops', places.length, previous, [0, Infinity]),
  ];
}

/** The metro and tram layer over the read timetables. */
export function tramLayer(read: TramRead): Layer<TransitPlace> {
  return {
    id: 'tram',
    label: 'Metro- ja raitiovaunupysäkit',
    points: () => read.places,
    check: checkTram,
    nameOf: (p) => p.name,
    write: writeTransitPlaces,
  };
}
