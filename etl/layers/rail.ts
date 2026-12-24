// The railway station layer: the stations in Finland that passenger trains serve, from
// Fintraffic's passenger train timetable. Digitraffic's station list gives only their country: its
// own passenger traffic mark is also on stations that no train serves.

import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { downloadFile } from '../download.ts';
import { request, type RequestOptions, USER_AGENT } from '../http.ts';
import { checkCount } from './check.ts';
import { readTimetable } from './gtfs.ts';
import type { Layer } from './layer.ts';
import {
  mergePlaces,
  regularService,
  type TimetableSource,
  type TransitKind,
  type TransitPlace,
  writeTransitPlaces,
} from './places-merge.ts';

export const RAIL_TIMETABLE_URL = 'https://rata.digitraffic.fi/api/v1/trains/gtfs-passenger.zip';
export const RAIL_STATIONS_URL = 'https://rata.digitraffic.fi/api/v1/metadata/stations';
const NAME = 'Fintraffic / digitraffic.fi';

/** Digitraffic asks its users to name their application. */
const HEADERS = { 'Digitraffic-User': USER_AGENT };

/** Bounds of the layer's count; 195 on 24 December 2026. */
export const RAIL_RANGE: readonly [number, number] = [175, 230];

export interface RailRead {
  source: TimetableSource;
  places: TransitPlace[];
  /** Stations in Finland left out for having service on too few days. */
  rare: TransitPlace[];
  /** Served stations left out for being in another country. */
  abroad: TransitPlace[];
}

/** GTFS route types of trains: rail, and the extended types of railway services. */
export const railKind = (type: number): TransitKind | undefined =>
  type === 2 || (type >= 100 && type <= 117) ? 'juna-asema' : undefined;

/** Each station's country code by its short code, from Digitraffic's station list. */
export function parseStationCountries(body: unknown): Map<string, string> {
  if (!Array.isArray(body) || body.length === 0) throw new Error('not a list of stations');
  const countries = new Map<string, string>();
  for (const station of body as Record<string, unknown>[]) {
    const { stationShortCode: code, countryCode: country } = station;
    if (typeof code !== 'string' || typeof country !== 'string') {
      throw new Error('a station without a short code or a country');
    }
    countries.set(code, country);
  }
  return countries;
}

/** The stations of the timetable `zip`, by whether they count. */
export async function readRail(
  zip: string,
  countries: ReadonlyMap<string, string>,
  runDate: string,
): Promise<RailRead> {
  const timetable = await readTimetable(zip, railKind, runDate);
  const finnish: TransitPlace[] = [];
  const abroad: TransitPlace[] = [];
  for (const place of mergePlaces(timetable, 'digitraffic')) {
    const country = countries.get(place.id.slice('digitraffic:'.length));
    if (country === undefined) {
      throw new Error(`station ${place.name} (${place.id}) is not in the station list`);
    }
    (country === 'FI' ? finnish : abroad).push(place);
  }
  return {
    source: { name: NAME, url: RAIL_TIMETABLE_URL, lastDay: timetable.lastDay },
    ...regularService(finnish),
    abroad,
  };
}

/** Downloads the station list and the timetable, the latter through `dir`, and reads them. */
export async function fetchRail(
  dir: string,
  runDate: string,
  options: RequestOptions,
): Promise<RailRead> {
  const zip = join(dir, 'rail-gtfs.zip');
  try {
    const list = await request(RAIL_STATIONS_URL, (res): Promise<unknown> => res.json(), {
      ...options,
      headers: HEADERS,
    });
    await downloadFile(RAIL_TIMETABLE_URL, zip, {
      timeoutMs: 10 * 60_000,
      ...options,
      headers: HEADERS,
    });
    return await readRail(zip, parseStationCountries(list), runDate);
  } catch (error) {
    throw new Error(`${NAME} timetable: ${(error as Error).message}`, { cause: error });
  } finally {
    rmSync(zip, { force: true });
  }
}

/** The railway station layer over a read timetable. */
export function railLayer(read: RailRead): Layer<TransitPlace> {
  return {
    id: 'rail',
    label: 'Juna-asemat',
    points: () => read.places,
    check: (places, previous) =>
      checkCount('railway stations', places.length, previous, RAIL_RANGE),
    nameOf: (p) => p.name,
    write: writeTransitPlaces,
  };
}
