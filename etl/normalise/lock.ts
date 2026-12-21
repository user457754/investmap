// data/stats.lock.json: names the current statistics release and summarises its contents.
//
// The data itself lives in the release; the lock holds what the build needs to find and verify
// it, the source entries, and one summary line per series, so a data PR's diff shows which series
// changed and how their coverage moved.

import { CellState } from '../px/parse-px.ts';
import { classificationFile, regionCorrespondence } from '../statfin/classifications.ts';
import type { SourceEntry } from '../statfin/download.ts';
import { seriesLevel, type Catalogue } from './catalogue.ts';
import { seriesWidth, type SeriesData } from './select.ts';

export interface LockSource extends SourceEntry {
  /** The file name in the release, e.g. `12ey_ja2026.px` or `alue_43_20260625.json`. */
  file: string;
  releaseUrl: string;
}

export interface SeriesSummary {
  id: string;
  /** `kunta` for a municipality series; absent for the postal code level. */
  level?: 'kunta';
  /** First and last period. */
  periods: [string, string];
  /** Number of areas (regions, for context series; municipalities) with a value in the last period. */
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

/** The release file name of a source: the table file, or `<id>.json` for a classification. */
export function sourceEntryFile(entry: SourceEntry): string {
  return entry.kind === 'classification' ? classificationFile(entry.table) : sourceFile(entry.url);
}

/** @param areaCount the number of postal code areas, or of municipalities for a `kunta` series */
export function summarise(s: SeriesData, areaCount: number, sha256: string): SeriesSummary {
  const P = s.periods.length;
  const W = seriesWidth(s, areaCount);
  let latestOk = 0;
  for (let i = 0; i < W; i++) {
    const state = s.states[(P - 1) * W + i];
    if (state === CellState.ok || state === CellState.coarse) latestOk++;
  }
  return {
    id: s.id,
    ...(s.level !== undefined ? { level: s.level } : {}),
    periods: [s.periods[0] ?? '', s.periods[P - 1] ?? ''],
    latestOk,
    sha256,
  };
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
    const file = sourceEntryFile(entry);
    const merged: LockSource = {
      table: base.table,
      ...(base.kind === 'classification' ? { kind: 'classification' as const } : {}),
      url: base.url,
      ...(base.updated !== undefined ? { updated: base.updated } : {}),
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
    if (s.kind !== undefined && s.kind !== 'table' && s.kind !== 'classification') {
      fail(`sources[${i}].kind is not table or classification`);
    }
    const keys = ['table', 'url', 'fetchedAt', 'file', 'releaseUrl'];
    // Classifications have no listing time.
    if (s.kind !== 'classification' || s.updated !== undefined) keys.push('updated');
    for (const key of keys) {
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
    if (s.level !== undefined && s.level !== 'kunta') fail(`series[${i}].level is not kunta`);
    const p = s.periods;
    if (!Array.isArray(p) || p.length !== 2 || !p.every((x) => typeof x === 'string')) {
      fail(`series[${i}].periods is not [first, last]`);
    }
    if (!Number.isInteger(s.latestOk)) fail(`series[${i}].latestOk is not an integer`);
    if (!HEX64.test(String(s.sha256))) fail(`series[${i}].sha256 is not a SHA-256`);
  });
  return lock as unknown as StatsLock;
}

/**
 * Differences between the lock's series and sources and the catalogue. Empty when consistent.
 * The postal code series must always match. The municipality series must match once the release
 * has any: a release without them (format 2, or before the first municipality data) is consistent,
 * and the app then offers no Kunta level.
 */
export function lockCatalogueProblems(lock: StatsLock, catalogue: Catalogue): string[] {
  const problems: string[] = [];
  const key = (s: { id: string; level?: string }) =>
    s.level === 'kunta' ? `${s.id} (kunta)` : s.id;
  const inLock = lock.series.map(key);
  const hasMunicipal = lock.series.some((s) => s.level === 'kunta');
  const used = catalogue.series.filter((s) => hasMunicipal || seriesLevel(s) === 'pno');
  const wanted = used.map(key);
  for (const id of wanted)
    if (!inLock.includes(id)) problems.push(`${id}: missing from the lock file`);
  for (const id of inLock)
    if (!wanted.includes(id)) problems.push(`${id}: in the lock file but not catalogued`);
  if (problems.length === 0 && inLock.join() !== wanted.join()) {
    problems.push('the lock file lists the series in another order than the catalogue');
  }
  const tables = new Set(used.map((s) => s.table));
  for (const table of tables) {
    if (!lock.sources.some((s) => s.table === table && s.kind !== 'classification'))
      problems.push(`${table}: no source entry in the lock file`);
  }
  const zoneTables = catalogue.tables.flatMap((t) =>
    t.kind === 'zone' && tables.has(t.id) ? [t] : [],
  );
  const classifications = zoneTables.map((t) => t.classification);
  if (zoneTables.length > 0) classifications.push(regionCorrespondence(lock.vintage));
  for (const id of classifications) {
    if (!lock.sources.some((s) => s.table === id && s.kind === 'classification'))
      problems.push(`${id}: no classification entry in the lock file`);
  }
  return problems;
}
