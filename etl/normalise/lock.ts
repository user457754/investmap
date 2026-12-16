// data/stats.lock.json: names the current statistics release and summarises its contents.
//
// The data itself lives in the release; the lock holds what the build needs to find and verify
// it, the source entries, and one summary line per series, so a data PR's diff shows which series
// changed and how their coverage moved.

import type { SourceEntry } from '../statfin/download.ts';
import { CellState } from '../px/parse-px.ts';
import type { Catalogue } from './catalogue.ts';
import type { SeriesData } from './select.ts';

export interface LockSource extends SourceEntry {
  /** The file name in the release, e.g. `12ey_ja2026.px`. */
  file: string;
  releaseUrl: string;
}

export interface SeriesSummary {
  id: string;
  /** First and last period. */
  periods: [string, string];
  /** Number of areas with an ok value in the last period. */
  latestOk: number;
  /** SHA-256 of the series' JSON in the bundle. */
  sha256: string;
}

export interface StatsLock {
  tag: string;
  url: string;
  sha256: string;
  bytes: number;
  contentSha256: string;
  vintage: number;
  sources: LockSource[];
  series: SeriesSummary[];
}

/** The file name of a source URL, e.g. `13mu.px`. */
export function sourceFile(url: string): string {
  const name = new URL(url).pathname.split('/').pop();
  if (!name) throw new Error(`no file name in ${url}`);
  return name;
}

export function summarise(s: SeriesData, areaCount: number, sha256: string): SeriesSummary {
  const P = s.periods.length;
  let latestOk = 0;
  for (let a = 0; a < areaCount; a++) {
    if (s.states[(P - 1) * areaCount + a] === CellState.ok) latestOk++;
  }
  return { id: s.id, periods: [s.periods[0] ?? '', s.periods[P - 1] ?? ''], latestOk, sha256 };
}

/**
 * Source entries for a new release. A source whose SHA-256 equals its entry in the previous lock
 * keeps that entry's `updated` and `fetchedAt`, so an unchanged table does not show in the diff
 * except for its new release URL.
 */
export function mergeSources(
  fetched: readonly SourceEntry[],
  previous: StatsLock | undefined,
  releaseUrlOf: (file: string) => string,
): LockSource[] {
  return fetched.map((entry) => {
    const old = previous?.sources.find((s) => s.table === entry.table && s.sha256 === entry.sha256);
    const base = old ? { ...entry, updated: old.updated, fetchedAt: old.fetchedAt } : entry;
    const file = sourceFile(entry.url);
    const merged: LockSource = {
      table: base.table,
      url: base.url,
      updated: base.updated,
      bytes: base.bytes,
      sha256: base.sha256,
      fetchedAt: base.fetchedAt,
      file,
      releaseUrl: releaseUrlOf(file),
    };
    if (base.publicationYear !== undefined) merged.publicationYear = base.publicationYear;
    return merged;
  });
}

export function formatLock(lock: StatsLock): string {
  return `${JSON.stringify(lock, null, 2)}\n`;
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Parse a lock file strictly; the error names the file and the field. */
export function parseLock(json: unknown, where: string): StatsLock {
  const fail = (message: string): never => {
    throw new Error(`${where}: ${message}`);
  };
  const lock = json as Record<string, unknown>;
  if (typeof lock !== 'object' || lock === null) fail('not a JSON object');
  for (const key of ['tag', 'url'] as const) {
    if (typeof lock[key] !== 'string') fail(`${key} is not a string`);
  }
  for (const key of ['sha256', 'contentSha256'] as const) {
    if (!HEX64.test(String(lock[key]))) fail(`${key} is not a SHA-256`);
  }
  for (const key of ['bytes', 'vintage'] as const) {
    if (!Number.isInteger(lock[key])) fail(`${key} is not an integer`);
  }
  if (!Array.isArray(lock.sources)) fail('sources is not a list');
  (lock.sources as unknown[]).forEach((raw, i) => {
    const s = raw as Record<string, unknown>;
    for (const key of ['table', 'url', 'updated', 'fetchedAt', 'file', 'releaseUrl']) {
      if (typeof s[key] !== 'string') fail(`sources[${i}].${key} is not a string`);
    }
    if (!HEX64.test(String(s.sha256))) fail(`sources[${i}].sha256 is not a SHA-256`);
    if (!Number.isInteger(s.bytes)) fail(`sources[${i}].bytes is not an integer`);
    if (s.publicationYear !== undefined && !Number.isInteger(s.publicationYear)) {
      fail(`sources[${i}].publicationYear is not an integer`);
    }
  });
  if (!Array.isArray(lock.series)) fail('series is not a list');
  (lock.series as unknown[]).forEach((raw, i) => {
    const s = raw as Record<string, unknown>;
    if (typeof s.id !== 'string') fail(`series[${i}].id is not a string`);
    const p = s.periods;
    if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => typeof x === 'string')) {
      fail(`series[${i}].periods is not [first, last]`);
    }
    if (!Number.isInteger(s.latestOk)) fail(`series[${i}].latestOk is not an integer`);
    if (!HEX64.test(String(s.sha256))) fail(`series[${i}].sha256 is not a SHA-256`);
  });
  return lock as unknown as StatsLock;
}

/** Differences between the lock's series and sources and the catalogue. Empty when consistent. */
export function lockCatalogueProblems(lock: StatsLock, catalogue: Catalogue): string[] {
  const problems: string[] = [];
  const inLock = lock.series.map((s) => s.id);
  const wanted = catalogue.series.map((s) => s.id);
  for (const id of wanted)
    if (!inLock.includes(id)) problems.push(`${id}: missing from the lock file`);
  for (const id of inLock)
    if (!wanted.includes(id)) problems.push(`${id}: in the lock file but not catalogued`);
  if (problems.length === 0 && inLock.join() !== wanted.join()) {
    problems.push('the lock file lists the series in another order than the catalogue');
  }
  const tables = new Set(catalogue.series.map((s) => s.table));
  for (const table of tables) {
    if (!lock.sources.some((s) => s.table === table))
      problems.push(`${table}: no source entry in the lock file`);
  }
  return problems;
}
