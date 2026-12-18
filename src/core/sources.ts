// The sources file, data/sources.<hash>.json: written by the data build from the statistics lock
// file and loaded by the app only when the "About the data" view is opened. It names the current
// statistics release and, per Statistics Finland table or classification, its id, kind,
// Statistics Finland's update time (tables only) and the time it was fetched.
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

export interface SourcesFile {
  /** The statistics release: its tag and the date in it, e.g. `2026-12-17`. */
  release: { tag: string; date: string };
  sources: Source[];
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

/** Builds the sources file from the lock file's tag and source entries, in lock order. */
export function sourcesFile(tag: string, sources: readonly LockedSource[]): SourcesFile {
  return parseSources({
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
  return { release: { tag: tag as string, date: date as string }, sources: parsed };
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
