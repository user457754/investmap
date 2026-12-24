// Reads a GTFS timetable zip: which stops its trips serve, by which kind of line, and on which of
// the next 30 days. The files are streamed out of the zip with `unzip`, since the largest
// stop_times.txt is almost 900 MB, and only the trips of the wanted lines are held in memory.

import { spawn, spawnSync } from 'node:child_process';

import { readCsv } from '../csv.ts';

/** The days counted, starting on the run date. They fit in the bits of one number. */
export const WINDOW_DAYS = 30;
/** A timetable that ends sooner than this after the run date fails the run. */
export const MIN_DAYS_LEFT = 14;

const UNZIP = 'unzip not found: install the unzip package';
const DAY_MS = 86_400_000;

export interface GtfsStop {
  id: string;
  name: string;
  lon: number;
  lat: number;
  /** The id of its station, or empty. */
  parent: string;
}

/** A stop that at least one wanted trip serves. */
export interface ServedStop<K extends string> extends GtfsStop {
  kind: K;
  /** The days with service: bit 0 is the run date. */
  days: number;
}

export interface Timetable<K extends string> {
  /** Every stop and station by id, served or not. */
  stops: ReadonlyMap<string, GtfsStop>;
  /** One entry per stop and kind. */
  served: ServedStop<K>[];
  /** The last day a wanted trip runs, `YYYY-MM-DD`. */
  lastDay: string;
}

/** The number of days with service. */
export function dayCount(days: number): number {
  let n = 0;
  for (let rest = days; rest !== 0; rest &= rest - 1) n += 1;
  return n;
}

/** Days since 1970 of a GTFS date `YYYYMMDD`. */
function gtfsDay(value: string, where: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  const iso = m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  const day = Date.parse(iso) / DAY_MS;
  if (!Number.isInteger(day) || isoDay(day) !== iso) throw new Error(`${where}: bad date ${value}`);
  return day;
}

const isoDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The names of the files in a zip. */
export function zipNames(zip: string): Set<string> {
  const result = spawnSync('unzip', ['-Z1', zip], { encoding: 'utf8' });
  if (result.error) {
    const { code } = result.error as NodeJS.ErrnoException;
    throw code === 'ENOENT' ? new Error(UNZIP) : result.error;
  }
  if (result.status !== 0) {
    throw new Error(`not a readable zip: ${(result.stderr || result.stdout).trim()}`);
  }
  return new Set(result.stdout.split('\n').filter((name) => name !== ''));
}

/**
 * Streams the CSV file `name` of a zip: per record the values of `columns`, then of `optional`.
 * Fails when `unzip` does, which also checks the file's checksum.
 */
export async function* zipCsv(
  zip: string,
  name: string,
  columns: readonly string[],
  optional: readonly string[] = [],
): AsyncGenerator<string[]> {
  const child = spawn('unzip', ['-p', zip, name], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr += text));
  const ended = new Promise<Error | undefined>((resolve) => {
    child.on('error', (error: NodeJS.ErrnoException) =>
      resolve(error.code === 'ENOENT' ? new Error(UNZIP) : error),
    );
    child.on('close', (code) =>
      resolve(code === 0 ? undefined : new Error(`${name}: unzip failed: ${stderr.trim()}`)),
    );
  });
  let done = false;
  try {
    yield* readCsv(child.stdout, columns, optional);
    done = true;
  } catch (error) {
    // A damaged file often breaks the CSV first; unzip's own error says more.
    child.stdout.resume();
    throw (await ended) ?? new Error(`${name}: ${(error as Error).message}`, { cause: error });
  } finally {
    if (!done) child.kill();
  }
  const failure = await ended;
  if (failure) throw failure;
}

interface Service {
  /** The days in the window with service, bit 0 being the run date. */
  days: number;
  last: number;
}

/** Each service's days in the window and its last day of all. */
async function readServices(
  zip: string,
  names: ReadonlySet<string>,
  start: number,
): Promise<Map<string, Service>> {
  const days = new Map<string, Set<number>>();
  const of = (id: string): Set<number> => {
    let set = days.get(id);
    if (set === undefined) days.set(id, (set = new Set()));
    return set;
  };
  if (names.has('calendar.txt')) {
    const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const columns = ['service_id', 'start_date', 'end_date', ...weekdays];
    for await (const [id = '', from = '', to = '', ...on] of zipCsv(zip, 'calendar.txt', columns)) {
      const end = gtfsDay(to, 'calendar.txt');
      const set = of(id);
      for (let day = Math.max(start, gtfsDay(from, 'calendar.txt')); day <= end; day++) {
        // 1 January 1970 was a Thursday, day 4 of a week that starts on Sunday.
        if (on[(day + 4) % 7] === '1') set.add(day);
      }
    }
  }
  if (names.has('calendar_dates.txt')) {
    const columns = ['service_id', 'date', 'exception_type'];
    for await (const [id = '', date = '', type] of zipCsv(zip, 'calendar_dates.txt', columns)) {
      const day = gtfsDay(date, 'calendar_dates.txt');
      if (day < start) continue;
      if (type === '1') of(id).add(day);
      else if (type === '2') of(id).delete(day);
      else throw new Error(`calendar_dates.txt: bad exception type ${JSON.stringify(type)}`);
    }
  }
  const services = new Map<string, Service>();
  for (const [id, set] of days) {
    let mask = 0;
    let last = -Infinity;
    for (const day of set) {
      if (day - start < WINDOW_DAYS) mask |= 1 << (day - start);
      last = Math.max(last, day);
    }
    services.set(id, { days: mask, last });
  }
  return services;
}

async function readStops(zip: string): Promise<Map<string, GtfsStop>> {
  const stops = new Map<string, GtfsStop>();
  const columns = ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'];
  const rows = zipCsv(zip, 'stops.txt', columns, ['parent_station']);
  for await (const [id = '', name = '', lat = '', lon = '', parent = ''] of rows) {
    // HSL writes an empty parent as a space.
    stops.set(id, {
      id,
      name: name.trim(),
      lat: lat.trim() === '' ? NaN : Number(lat),
      lon: lon.trim() === '' ? NaN : Number(lon),
      parent: parent.trim(),
    });
  }
  return stops;
}

/**
 * Reads the stops served by the lines `kindOf` gives a kind for, by GTFS route type, in the
 * `WINDOW_DAYS` days from `runDate` (`YYYY-MM-DD`). A stop time that allows neither boarding nor
 * alighting is not service. Fails when a needed file or column is missing, or the wanted trips end
 * less than `MIN_DAYS_LEFT` days after the run date.
 */
export async function readTimetable<K extends string>(
  zip: string,
  kindOf: (routeType: number) => K | undefined,
  runDate: string,
): Promise<Timetable<K>> {
  const start = gtfsDay(runDate.replaceAll('-', ''), 'run date');
  const names = zipNames(zip);
  const missing = ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt'].filter(
    (name) => !names.has(name),
  );
  if (!names.has('calendar.txt') && !names.has('calendar_dates.txt')) missing.push('calendar.txt');
  if (missing.length > 0) throw new Error(`no file ${missing.join(', ')}`);

  const routes = new Map<string, K>();
  for await (const [id = '', type = ''] of zipCsv(zip, 'routes.txt', ['route_id', 'route_type'])) {
    const kind = type.trim() === '' ? undefined : kindOf(Number(type));
    if (kind !== undefined) routes.set(id, kind);
  }
  const services = await readServices(zip, names, start);
  // Per wanted trip that runs in the window, the days and the kind.
  const trips = new Map<string, { kind: K; days: number }>();
  let last = -Infinity;
  const tripColumns = ['route_id', 'service_id', 'trip_id'];
  for await (const [route = '', serviceId = '', id = ''] of zipCsv(zip, 'trips.txt', tripColumns)) {
    const kind = routes.get(route);
    const service = services.get(serviceId);
    if (kind === undefined || service === undefined) continue;
    last = Math.max(last, service.last);
    if (service.days !== 0) trips.set(id, { kind, days: service.days });
  }
  if (last - start < MIN_DAYS_LEFT) {
    throw new Error(
      last === -Infinity
        ? `no trips of the wanted lines from ${runDate} on`
        : `ends on ${isoDay(last)}, less than ${MIN_DAYS_LEFT} days after ${runDate}`,
    );
  }

  const stops = await readStops(zip);
  const served = new Map<string, ServedStop<K>>();
  const times = zipCsv(
    zip,
    'stop_times.txt',
    ['trip_id', 'stop_id'],
    ['pickup_type', 'drop_off_type'],
  );
  for await (const [tripId = '', stopId = '', pickup, dropOff] of times) {
    const trip = trips.get(tripId);
    if (trip === undefined || (pickup === '1' && dropOff === '1')) continue;
    const key = `${trip.kind} ${stopId}`;
    const found = served.get(key);
    if (found !== undefined) {
      found.days |= trip.days;
      continue;
    }
    const stop = stops.get(stopId);
    if (stop === undefined) throw new Error(`stop_times.txt: unknown stop ${stopId}`);
    served.set(key, { ...stop, kind: trip.kind, days: trip.days });
  }
  return { stops, served: [...served.values()], lastDay: isoDay(last) };
}
