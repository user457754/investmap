// Recorded answers of the school register, PTV and the timetables, for the smoke test and the unit
// tests, so that neither ever reads the network: the register sample in fixtures/schools.json, the
// PTV listing, channels and services in fixtures/ptv/, and a few stops of each timetable in
// fixtures/gtfs/, with trips and days made up for the tests.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { fakeFetch } from '../test-fetch.ts';
import { writeZip } from '../test-zip.ts';
import { type PtvDaycares, readPtvDaycares } from './daycare-layer.ts';
import { listingUrl } from './ptv.ts';
import { parseStationCountries } from './rail.ts';
import { parseSchoolRegister, type SchoolRegister } from './schools.ts';

const FIXTURES = join(import.meta.dirname, 'fixtures');

const json = (path: string): unknown => JSON.parse(readFileSync(join(FIXTURES, path), 'utf8'));

/** The recorded register sample, with `extra` GeoJSON features of the register's form added. */
export function recordedSchoolRegister(extra: readonly unknown[] = []): SchoolRegister {
  const body = json('schools.json') as { features: unknown[] };
  return parseSchoolRegister({ ...body, features: [...body.features, ...extra] });
}

const idsOf = (url: string): string[] =>
  (new URL(url).searchParams.get('guids') ?? '').split(',').filter((id) => id !== '');

/**
 * A fetch that answers the PTV reads from the recorded fixtures: the two listing pages, the
 * channels and the services by id. Anything else is a 404.
 */
export function recordedPtvFetch(): typeof fetch {
  const byId = (list: unknown): Map<string, unknown> =>
    new Map((list as { id: string }[]).map((item) => [item.id, item]));
  const channels = byId(json('ptv/channels.json'));
  const services = byId(json('ptv/services.json'));
  const listing = new Map<string, unknown>([
    [listingUrl(1), json('ptv/listing-page1.json')],
    [listingUrl(2), json('ptv/listing-page2.json')],
  ]);
  return fakeFetch(({ url }) => {
    const pool = url.includes('/ServiceChannel/list?')
      ? channels
      : url.includes('/Service/list?')
        ? services
        : undefined;
    if (pool !== undefined) return Response.json(idsOf(url).flatMap((id) => pool.get(id) ?? []));
    const body = listing.get(url);
    return body === undefined ? new Response('not found', { status: 404 }) : Response.json(body);
  }).fetch;
}

/**
 * The PTV daycares of the recorded fixtures. The listing names one id that no batch returns, so
 * more missing ids than the run allows are accepted here.
 */
export function recordedPtvDaycares(): Promise<PtvDaycares> {
  return readPtvDaycares({
    fetch: recordedPtvFetch(),
    sleep: () => Promise.resolve(),
    maxMissingShare: 0.2,
  });
}

/** Writes the recorded timetable of a source as the zip `path`, with `extra` lines per file. */
export function writeTimetable(
  path: string,
  source: 'rail' | 'hsl' | 'tampere' | 'bus',
  extra: Readonly<Record<string, string>> = {},
): void {
  const dir = join(FIXTURES, 'gtfs', source);
  const files = readdirSync(dir).sort();
  writeZip(
    path,
    Object.fromEntries(
      files.map((name) => [name, readFileSync(join(dir, name), 'utf8') + (extra[name] ?? '')]),
    ),
  );
}

/** The recorded sample of Digitraffic's station list, as each station's country. */
export const recordedStationCountries = (): Map<string, string> =>
  parseStationCountries(json('rail-stations.json'));
