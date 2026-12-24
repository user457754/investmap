// data/buildings.lock.json: names the current building release and pins what it was made from and
// what it holds: the Ryhti package and permit query, the geometry vintage, every asset by size and
// SHA-256, and one summary line per series, so a data pull request shows which figures moved.
import type { SeriesSummary } from '../normalise/lock.ts';

export const BUILDINGS_LOCK = 'data/buildings.lock.json';

export interface BuildingsLockAsset {
  name: string;
  url: string;
  sha256: string;
  bytes: number;
}

export interface BuildingsLock {
  /** `buildings-<YYYY-MM-DD>-<sha8>`. */
  tag: string;
  /** The building package the stock figures come from. */
  package: { url: string; lastModified: string; bytes: number; sha256: string };
  /** The permit service query and the number of features it gave. */
  permits: { url: string; filter: string; features: number };
  /** The postal code geometry vintage the buildings were placed in. */
  vintage: number;
  /** SHA-256 of the bundle's uncompressed content, the basis of the tag. */
  contentSha256: string;
  /** The bundle `buildings.<sha8>.json.gz`, `permits.geojson.gz` and `summary.json`. */
  assets: BuildingsLockAsset[];
  series: SeriesSummary[];
}

const TAG = /^buildings-(\d{4}-\d{2}-\d{2})-([0-9a-f]{8})$/;
const HEX64 = /^[0-9a-f]{64}$/;
const PERIOD = /^\d{4}$/;

/** `buildings-<YYYY-MM-DD>-<first 8 hex digits of the content SHA-256>`, date in UTC. */
export function buildingsReleaseTag(now: Date, contentSha256: string): string {
  return `buildings-${now.toISOString().slice(0, 10)}-${contentSha256.slice(0, 8)}`;
}

/** `Buildings <YYYY-MM-DD>`, the date of the tag. */
export function buildingsReleaseTitle(tag: string): string {
  return `Buildings ${TAG.exec(tag)?.[1] ?? tag}`;
}

/** The bundle's asset name for a content SHA-256. */
export function bundleAssetName(contentSha256: string): string {
  return `buildings.${contentSha256.slice(0, 8)}.json.gz`;
}

export function formatBuildingsLock(lock: BuildingsLock): string {
  return `${JSON.stringify(lock, null, 2)}\n`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isHttps = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith('https://');
const isHex64 = (value: unknown): value is string => typeof value === 'string' && HEX64.test(value);

/** Parses and checks a lock file; fails naming `label` and the first problem. */
export function parseBuildingsLock(json: unknown, label: string): BuildingsLock {
  const fail = (what: string): never => {
    throw new Error(`${label}: ${what}`);
  };
  if (!isRecord(json)) return fail('not an object');

  const tag = typeof json.tag === 'string' ? TAG.exec(json.tag) : null;
  if (tag === null) return fail('bad tag');
  if (!isHex64(json.contentSha256)) return fail('bad contentSha256');
  if (!json.contentSha256.startsWith(tag[2] ?? '')) fail('tag does not match contentSha256');

  const pkg = json.package;
  if (!isRecord(pkg)) return fail('no package');
  if (!isHttps(pkg.url)) fail('package: bad url');
  if (typeof pkg.lastModified !== 'string' || Number.isNaN(Date.parse(pkg.lastModified))) {
    fail('package: bad lastModified');
  }
  if (!isCount(pkg.bytes) || pkg.bytes === 0) fail('package: bad size');
  if (!isHex64(pkg.sha256)) fail('package: bad sha256');

  const permits = json.permits;
  if (!isRecord(permits)) return fail('no permits');
  if (!isHttps(permits.url)) fail('permits: bad url');
  if (typeof permits.filter !== 'string' || permits.filter === '') fail('permits: no filter');
  if (!isCount(permits.features)) fail('permits: bad feature count');

  if (!isCount(json.vintage) || json.vintage < 2000) fail('bad vintage');

  if (!Array.isArray(json.assets) || json.assets.length === 0) return fail('no assets');
  const assets = (json.assets as unknown[]).map((a, i): BuildingsLockAsset => {
    if (!isRecord(a)) return fail(`asset ${i}: not an object`);
    if (typeof a.name !== 'string' || a.name === '') fail(`asset ${i}: no name`);
    if (!isHttps(a.url)) fail(`asset ${i}: bad url`);
    if (!isHex64(a.sha256)) fail(`asset ${i}: bad sha256`);
    if (!isCount(a.bytes) || a.bytes === 0) fail(`asset ${i}: bad size`);
    return {
      name: a.name as string,
      url: a.url as string,
      sha256: a.sha256 as string,
      bytes: a.bytes as number,
    };
  });
  const names = assets.map((a) => a.name);
  for (const needed of [
    bundleAssetName(json.contentSha256),
    'permits.geojson.gz',
    'summary.json',
  ]) {
    if (!names.includes(needed)) fail(`no asset ${needed}`);
  }

  if (!Array.isArray(json.series) || json.series.length === 0) return fail('no series');
  const series = (json.series as unknown[]).map((s, i): SeriesSummary => {
    if (!isRecord(s) || typeof s.id !== 'string' || s.id === '') return fail(`series ${i}: no id`);
    const where = `series ${s.id}`;
    const periods = s.periods;
    if (
      !Array.isArray(periods) ||
      periods.length !== 2 ||
      !periods.every((p) => typeof p === 'string' && PERIOD.test(p)) ||
      (periods[0] as string) > (periods[1] as string)
    ) {
      fail(`${where}: bad periods`);
    }
    if (!isCount(s.latestOk)) fail(`${where}: bad latestOk`);
    if (!isHex64(s.sha256)) fail(`${where}: bad sha256`);
    return {
      id: s.id,
      periods: [(periods as string[])[0] as string, (periods as string[])[1] as string],
      latestOk: s.latestOk as number,
      sha256: s.sha256 as string,
    };
  });

  return {
    tag: json.tag as string,
    package: {
      url: pkg.url as string,
      lastModified: pkg.lastModified as string,
      bytes: pkg.bytes as number,
      sha256: pkg.sha256 as string,
    },
    permits: {
      url: permits.url as string,
      filter: permits.filter as string,
      features: permits.features as number,
    },
    vintage: json.vintage as number,
    contentSha256: json.contentSha256,
    assets,
    series,
  };
}

/** Problems when the lock's series are not exactly `ids`, in that order. */
export function lockSeriesProblems(lock: BuildingsLock, ids: readonly string[]): string[] {
  const got = lock.series.map((s) => s.id);
  if (got.length === ids.length && got.every((id, i) => id === ids[i])) return [];
  return [`series are ${got.join(', ')}; expected ${ids.join(', ')}`];
}
