// The metro and tram layers: the metro stations and the tram and light rail stops of the Helsinki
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

/** Bounds of the metro stations; 30 on 24 December 2026. */
export const METRO_RANGE: readonly [number, number] = [25, 45];
/** Bounds of the tram stops per source; 178 and 33 on 24 December 2026. */
export const TRAM_RANGES: readonly {
  noun: string;
  source: TransitSource;
  range: readonly [number, number];
}[] = [
  { noun: 'HSL tram stops', source: 'hsl', range: [140, 280] },
  { noun: 'Tampere tram stops', source: 'tampere', range: [25, 70] },
];

/** The metro stations and tram stops of the timetables that were read. */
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

/** The bounds per source, and the whole layer's drop from the locked release. */
export function checkTram(places: readonly TransitPlace[], previous: number | undefined): string[] {
  return [
    ...TRAM_RANGES.flatMap(({ noun, source, range }) =>
      checkCount(noun, places.filter((p) => p.source === source).length, undefined, range),
    ),
    ...checkCount('tram stops', places.length, previous, [0, Infinity]),
  ];
}

const ofKind = (places: readonly TransitPlace[], kind: TransitKind): TransitPlace[] =>
  places.filter((p) => p.kind === kind);

/** The part of a read with the places of one kind. */
const readOfKind = (read: TramRead, kind: TransitKind): TramRead => ({
  sources: read.sources,
  places: ofKind(read.places, kind),
  rare: ofKind(read.rare, kind),
});

/** The metro stations and the tram stops of the read timetables, a layer each. */
export function splitTramRead(read: TramRead): { metro: TramRead; tram: TramRead } {
  return {
    metro: readOfKind(read, 'metroasema'),
    tram: readOfKind(read, 'raitiovaunupysäkki'),
  };
}

const layerOf = (
  read: TramRead,
  about: Pick<Layer<TransitPlace>, 'id' | 'label' | 'check'>,
): Layer<TransitPlace> => ({
  ...about,
  points: () => read.places,
  nameOf: (p) => p.name,
  write: writeTransitPlaces,
});

export const metroLayer = (read: TramRead): Layer<TransitPlace> =>
  layerOf(read, {
    id: 'metro',
    label: 'Metroasemat',
    check: (places, previous) => checkCount('metro stations', places.length, previous, METRO_RANGE),
  });

export const tramLayer = (read: TramRead): Layer<TransitPlace> =>
  layerOf(read, { id: 'tram', label: 'Raitiovaunupysäkit', check: checkTram });
