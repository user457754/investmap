// The bus stop layer: the stops that buses open to everyone serve regularly, from Fintraffic's
// national timetable, which holds the timetables of the whole country in one file.

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { downloadFile } from '../download.ts';
import { request, type RequestOptions } from '../http.ts';
import { checkCount } from './check.ts';
import { readTimetable } from './gtfs.ts';
import type { Layer } from './layer.ts';
import { insideRings } from './municipality-lookup.ts';
import {
  mergePlaces,
  regularService,
  type TimetableSource,
  type TransitKind,
  type TransitPlace,
  writeTransitPlaces,
} from './places-merge.ts';
import { FINLAND_POLY, parsePoly } from './raster.ts';

export const BUS_TIMETABLE_URL =
  'https://mobility.mobility-database.fintraffic.fi/static/finland_gtfs.zip';
const NAME = "Fintraffic's national timetable";

/** Bounds of the layer's count; 37,792 on 25 December 2026. */
export const BUS_RANGE: readonly [number, number] = [32_000, 45_000];

/**
 * The cities whose stops are counted apart, each with its fewest: 70 % of its count on
 * 25 December 2026. The national file is put together from many sources, and one city could be
 * missing without the total falling out of its bounds.
 */
export const BUS_CITIES: readonly { code: string; name: string; minimum: number }[] = [
  { code: '091', name: 'Helsinki', minimum: 758 },
  { code: '049', name: 'Espoo', minimum: 668 },
  { code: '092', name: 'Vantaa', minimum: 569 },
  { code: '837', name: 'Tampere', minimum: 503 },
  { code: '853', name: 'Turku', minimum: 606 },
  { code: '564', name: 'Oulu', minimum: 548 },
  { code: '179', name: 'Jyväskylä', minimum: 647 },
  { code: '398', name: 'Lahti', minimum: 368 },
  { code: '297', name: 'Kuopio', minimum: 527 },
  { code: '167', name: 'Joensuu', minimum: 301 },
];

export interface BusRead {
  source: TimetableSource;
  /** Sorted by id. */
  places: TransitPlace[];
  /** The number of stops left out for having service on too few days. */
  rare: number;
  /** Served stops left out for being in another country. */
  abroad: TransitPlace[];
}

export interface CityStops {
  code: string;
  name: string;
  count: number;
  minimum: number;
}

/**
 * GTFS route types of buses: 3, and the extended types of coach and bus services, without school
 * buses (712) and buses on demand (715), which not everyone can simply board.
 */
export const busKind = (type: number): TransitKind | undefined =>
  type === 3 ||
  (type >= 200 && type <= 299) ||
  (type >= 700 && type <= 799 && type !== 712 && type !== 715)
    ? 'bussipysäkki'
    : undefined;

/**
 * A stop's name without the letter of its direction, north, south, east or west in Finnish:
 * "Autiosillantie P" and "Autiosillantie E" are the two sides of one road.
 */
export const withoutDirection = (name: string): string => name.replace(/ [PEIL]$/, '');

/** The stops of the timetable `zip`, by whether they count. */
export async function readBus(zip: string, runDate: string): Promise<BusRead> {
  const timetable = await readTimetable(zip, busKind, runDate);
  const { places, rare } = regularService(mergePlaces(timetable, 'fintraffic', withoutDirection));
  const finland = parsePoly(readFileSync(FINLAND_POLY, 'utf8'));
  const inFinland = ({ lon, lat }: TransitPlace): boolean => insideRings(finland, lon, lat);
  return {
    source: { name: NAME, url: BUS_TIMETABLE_URL, lastDay: timetable.lastDay },
    places: places.filter(inFinland),
    rare: rare.length,
    abroad: places.filter((p) => !inFinland(p)),
  };
}

/** The published SHA-256 of the timetable, from a file in the form of `sha256sum`. */
async function publishedSha256(options: RequestOptions): Promise<string> {
  const url = `${BUS_TIMETABLE_URL}.sha256`;
  const text = await request(url, (res) => res.text(), options);
  const hash = /^\s*([0-9a-f]{64})\b/i.exec(text)?.[1];
  if (hash === undefined) throw new Error(`no SHA-256 in ${url}`);
  return hash.toLowerCase();
}

/** Downloads the national timetable through `dir`, compares its SHA-256 and reads it. */
export async function fetchBus(
  dir: string,
  runDate: string,
  options: RequestOptions,
): Promise<BusRead> {
  const zip = join(dir, 'bus-gtfs.zip');
  try {
    const before = await publishedSha256(options);
    const { sha256 } = await downloadFile(BUS_TIMETABLE_URL, zip, {
      timeoutMs: 20 * 60_000,
      ...options,
    });
    // The file changes daily, so it can have been replaced after the first look at its checksum.
    const expected = sha256 === before ? before : await publishedSha256(options);
    if (sha256 !== expected) {
      throw new Error(`the download has SHA-256 ${sha256}, the published one is ${expected}`);
    }
    return await readBus(zip, runDate);
  } catch (error) {
    throw new Error(`${NAME}: ${(error as Error).message}`, { cause: error });
  } finally {
    rmSync(zip, { force: true });
  }
}

/** The number of stops in each city that is counted apart. */
export function cityStops(
  places: readonly TransitPlace[],
  municipalityOf: (lon: number, lat: number) => string | null,
): CityStops[] {
  const counts = new Map<string, number>();
  for (const { lon, lat } of places) {
    const code = municipalityOf(lon, lat);
    if (code !== null) counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return BUS_CITIES.map((city) => ({ ...city, count: counts.get(city.code) ?? 0 }));
}

/** The bounds of the total and of each city, and the drop from the locked release. */
export function checkBus(
  places: number,
  cities: readonly CityStops[],
  previous: number | undefined,
): string[] {
  return [
    ...checkCount('bus stops', places, previous, BUS_RANGE),
    ...cities
      .filter(({ count, minimum }) => count < minimum)
      .map(
        ({ name, count, minimum }) => `${count} bus stops in ${name}; expected at least ${minimum}`,
      ),
  ];
}

/** The bus stop layer over a read timetable, with its stops per city. */
export function busLayer(read: BusRead, cities: readonly CityStops[]): Layer<TransitPlace> {
  return {
    id: 'bus',
    label: 'Bussipysäkit',
    points: () => read.places,
    check: (places, previous) => checkBus(places.length, cities, previous),
    nameOf: (p) => p.name,
    write: writeTransitPlaces,
  };
}
