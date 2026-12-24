// The sources file, data/sources.<hash>.json: written by the data build from the statistics lock
// file and loaded by the app only when the "About the data" view is opened. It names the current
// statistics release and, per Statistics Finland table or classification, its id, kind,
// Statistics Finland's update time (tables only) and the time it was fetched. When the build has
// a grocery shop release, it also names that release, its OpenStreetMap extract time, its shop
// count and the release page, and likewise the schools and daycares with the school register's
// year and the day the service register was read, and the stations and stops with the day the
// timetables were read. When it has a building release, it names that
// release, the date of the building package and the release page.
// The app validates it, since it arrives over the network.

export type SourceKind = 'table' | 'classification';

export interface Source {
  /** Table id (`13mu`) or classification id (`alue_43_20260625`). */
  id: string;
  kind: SourceKind;
  /** Statistics Finland's update time of a table, e.g. `2026-07-01T17:44:10`. */
  updated?: string;
  /** ISO 8601 time the source was fetched. */
  fetchedAt: string;
}

/** The grocery shop release the shop overlay was built from. */
export interface ShopSource {
  /** Release tag, e.g. `layers-2026-12-23-396c3536`. */
  tag: string;
  /** OpenStreetMap replication timestamp of the extract, ISO 8601. */
  osm: string;
  count: number;
  /** The release page, e.g. `https://github.com/o/r/releases/tag/layers-2026-12-23-396c3536`. */
  url: string;
}

/** The building release the building and permit figures were built from. */
export interface BuildingSource {
  /** Release tag, e.g. `buildings-2026-12-23-45cab80c`. */
  tag: string;
  /** The date the building package was published, `YYYY-MM-DD`. */
  date: string;
  /** The release page of the tag. */
  url: string;
}

/** The school and daycare layers of a layer release. */
export interface PlacesSource {
  /** Release tag, e.g. `layers-2026-12-23-396c3536`. */
  tag: string;
  /** OpenStreetMap replication timestamp of the extract, ISO 8601. */
  osm: string;
  url: string;
  /** The register's statistics year and the schools of each layer; one that teaches both is in both. */
  schools?: { year: number; school: number; upper: number };
  /** The date the service register was read, and the daycares from it and OpenStreetMap. */
  daycares?: { read: string; count: number };
}

/** The railway stations and the metro and tram stops of a layer release. */
export interface TransitSource {
  /** Release tag, e.g. `layers-2027-01-03-396c3536`. */
  tag: string;
  /** OpenStreetMap replication timestamp of the extract, ISO 8601. */
  osm: string;
  url: string;
  /** The date the timetables were read. */
  read: string;
  /** The number of railway stations, and of metro stations and tram stops; at least one is there. */
  rail?: number;
  tram?: number;
}

export interface SourcesFile {
  /** The statistics release: its tag and the date in it, e.g. `2026-12-17`. */
  release: { tag: string; date: string };
  sources: Source[];
  shops?: ShopSource;
  buildings?: BuildingSource;
  places?: PlacesSource;
  transit?: TransitSource;
}

/** The shape of a lock file source entry that the sources file is built from. */
export interface LockedSource {
  table: string;
  kind?: SourceKind;
  updated?: string;
  fetchedAt: string;
}

const ID = /^[a-z0-9_#]+$/;
const TAG = /^stats-(\d{4}-\d{2}-\d{2})-[0-9a-f]{8}$/;
const ISO_TIME = /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/;

/** True for a real calendar date `YYYY-MM-DD`. */
function isDate(date: string): boolean {
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** True for an ISO 8601 date or date-time with a real calendar date. */
export function isIsoTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = ISO_TIME.exec(value);
  return m !== null && isDate(m[1] ?? '');
}

/** The release date of a statistics release tag `stats-<YYYY-MM-DD>-<sha8>`. */
export function releaseDate(tag: string): string {
  const date = TAG.exec(tag)?.[1];
  if (date === undefined || !isDate(date)) throw new Error(`not a statistics release tag: ${tag}`);
  return date;
}

const LAYERS_TAG = /^layers-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/;
const BUILDINGS_TAG = /^buildings-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/;
const RELEASE_PAGE = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\/([\w.-]+)$/;

/** The release page of an asset URL `https://github.com/<o>/<r>/releases/download/<tag>/<file>`. */
export function releasePage(assetUrl: string): string {
  const m = /^(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases)\/download\/([\w.-]+)\//.exec(
    assetUrl,
  );
  if (!m) throw new Error(`not a release asset URL: ${assetUrl}`);
  return `${m[1] ?? ''}/tag/${m[2] ?? ''}`;
}

/**
 * Builds the sources file from the lock file's tag and source entries, in lock order, and the
 * shops, the schools and daycares, and the stations and stops of the layer release and the building release when it has them.
 */
export function sourcesFile(
  tag: string,
  sources: readonly LockedSource[],
  releases: Pick<SourcesFile, 'shops' | 'places' | 'transit' | 'buildings'> = {},
): SourcesFile {
  return parseSources({
    ...releases,
    release: { tag, date: releaseDate(tag) },
    sources: sources.map((s) => ({
      id: s.table,
      kind: s.kind ?? 'table',
      ...(s.updated !== undefined ? { updated: s.updated } : {}),
      fetchedAt: s.fetchedAt,
    })),
  });
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

/** Validates a sources file. Throws on anything unexpected. */
export function parseSources(json: unknown): SourcesFile {
  const fail = (): never => {
    throw new Error('sources file is not valid');
  };
  if (!isObject(json) || !isObject(json['release']) || !Array.isArray(json['sources'])) fail();
  const { release, sources } = json as { release: Record<string, unknown>; sources: unknown[] };
  const tag = release['tag'];
  const date = release['date'];
  if (typeof tag !== 'string' || typeof date !== 'string') fail();
  if (TAG.exec(tag as string)?.[1] !== date || !isDate(date as string)) fail();
  const ids = new Set<string>();
  const parsed = sources.map((s): Source => {
    if (!isObject(s)) return fail();
    const { id, kind, updated, fetchedAt } = s;
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) fail();
    if (kind !== 'table' && kind !== 'classification') fail();
    if (!isIsoTime(fetchedAt)) fail();
    if (kind === 'table' ? !isIsoTime(updated) : updated !== undefined) fail();
    ids.add(id as string);
    return {
      id: id as string,
      kind: kind as SourceKind,
      ...(updated !== undefined ? { updated: updated as string } : {}),
      fetchedAt: fetchedAt as string,
    };
  });
  return {
    release: { tag: tag as string, date: date as string },
    sources: parsed,
    ...shopSourceField((json as Record<string, unknown>)['shops'], fail),
    ...buildingSourceField((json as Record<string, unknown>)['buildings'], fail),
    ...placesSourceField((json as Record<string, unknown>)['places'], fail),
    ...transitSourceField((json as Record<string, unknown>)['transit'], fail),
  };
}

function shopSourceField(shops: unknown, fail: () => never): { shops?: ShopSource } {
  if (shops === undefined) return {};
  if (!isObject(shops)) return fail();
  const { tag, osm, count, url } = shops;
  if (typeof tag !== 'string' || !LAYERS_TAG.test(tag)) fail();
  if (!isIsoTime(osm)) fail();
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) fail();
  if (typeof url !== 'string' || RELEASE_PAGE.exec(url)?.[1] !== tag) fail();
  return {
    shops: { tag, osm, count, url },
  };
}

function buildingSourceField(
  buildings: unknown,
  fail: () => never,
): { buildings?: BuildingSource } {
  if (buildings === undefined) return {};
  if (!isObject(buildings)) return fail();
  const { tag, date, url } = buildings;
  if (typeof tag !== 'string' || !BUILDINGS_TAG.test(tag)) return fail();
  if (typeof date !== 'string' || !isDate(date)) return fail();
  if (typeof url !== 'string' || RELEASE_PAGE.exec(url)?.[1] !== tag) return fail();
  return { buildings: { tag, date, url } };
}

const isCount = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0;

function placesSourceField(places: unknown, fail: () => never): { places?: PlacesSource } {
  if (places === undefined) return {};
  if (!isObject(places)) return fail();
  const { tag, osm, url, schools, daycares } = places;
  if (typeof tag !== 'string' || !LAYERS_TAG.test(tag) || !isIsoTime(osm)) return fail();
  if (typeof url !== 'string' || RELEASE_PAGE.exec(url)?.[1] !== tag) return fail();
  const source: PlacesSource = { tag, osm, url };
  if (schools !== undefined) {
    if (!isObject(schools)) return fail();
    const { year, school, upper } = schools;
    if (!isCount(year) || year < 2000 || !isCount(school) || !isCount(upper)) return fail();
    source.schools = { year, school, upper };
  }
  if (daycares !== undefined) {
    if (!isObject(daycares)) return fail();
    const { read, count } = daycares;
    if (!isIsoTime(read) || !isCount(count)) return fail();
    source.daycares = { read, count };
  }
  return { places: source };
}

function transitSourceField(transit: unknown, fail: () => never): { transit?: TransitSource } {
  if (transit === undefined) return {};
  if (!isObject(transit)) return fail();
  const { tag, osm, url, read, rail, tram } = transit;
  if (typeof tag !== 'string' || !LAYERS_TAG.test(tag) || !isIsoTime(osm)) return fail();
  if (typeof url !== 'string' || RELEASE_PAGE.exec(url)?.[1] !== tag) return fail();
  if (!isIsoTime(read) || (rail === undefined && tram === undefined)) return fail();
  const source: TransitSource = { tag, osm, url, read };
  if (rail !== undefined) source.rail = isCount(rail) ? rail : fail();
  if (tram !== undefined) source.tram = isCount(tram) ? tram : fail();
  return { transit: source };
}

/** The date part (`YYYY-MM-DD`) of the newest table update, or undefined without tables. */
export function latestUpdated(file: SourcesFile): string | undefined {
  let latest: string | undefined;
  for (const s of file.sources) {
    const date = s.updated?.slice(0, 10);
    if (date !== undefined && (latest === undefined || date > latest)) latest = date;
  }
  return latest;
}

/**
 * The key of a source's name in the texts: the table id, or a classification id without its date
 * suffix (`alue_43_20260625` → `alue_43`), so a newer classification of the same family keeps its
 * name. A correspondence of two classifications drops each part's version and date and joins
 * them (`kunta_1_20260101#maakunta_1_20260101` → `kunta_maakunta`).
 */
export function sourceNameKey(id: string): string {
  if (id.includes('#')) {
    return id
      .split('#')
      .map((part) => part.replace(/_\d+_\d{8}$/, ''))
      .join('_');
  }
  return id.replace(/_\d{8}$/, '');
}
