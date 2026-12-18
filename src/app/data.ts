// Loading of the site's own data files: the manifest first, then the area index and the value
// files of the selected metrics, and for quarterly data the area-assignment file of its table.
// Value and assignment files are cached by path; a failed load is retried next time.

import type { AreaIndex } from '../core/area-index.ts';
import {
  parseAreaIndex,
  parseManifest,
  parseValueFile,
  parseZoneFile,
  type DataManifest,
  type ValueFile,
  type ZoneFile,
} from '../core/data-manifest.ts';

async function getJson(path: string, cache: RequestCache = 'default'): Promise<unknown> {
  const res = await fetch(new URL(path, location.origin), { cache });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return res.json();
}

export async function loadManifest(): Promise<DataManifest> {
  return parseManifest(await getJson('/data-manifest.json', 'no-cache'));
}

/** Loads one of the data files named in the manifest, e.g. `data/sources.0123abcd.json`. */
export function loadDataFile(path: string): Promise<unknown> {
  return getJson(`/${path}`);
}

/** Absolute tile URL template. Built by string, since URL() would encode the {z}/{x}/{y} braces. */
export function tilesUrl(manifest: DataManifest): string {
  return `${location.origin}/${manifest.tiles}`;
}

export async function loadAreaIndex(manifest: DataManifest): Promise<AreaIndex> {
  return parseAreaIndex(await getJson(`/${manifest.areas}`));
}

const values = new Map<string, Promise<unknown>>();

/** Loads a value file once; later calls share it. A failed load is removed from the cache. */
function valueJson(path: string): Promise<unknown> {
  let pending = values.get(path);
  if (!pending) {
    pending = getJson(`/${path}`).catch((e: unknown) => {
      values.delete(path);
      throw e;
    });
    values.set(path, pending);
  }
  return pending;
}

/** Loads and checks a value file for `areaCount` areas. */
export async function loadValues(path: string, areaCount: number): Promise<ValueFile> {
  return parseValueFile(await valueJson(path), areaCount);
}

/** Starts loading a value file before the area count is known, so both load in parallel. */
export function prefetchValues(path: string): void {
  valueJson(path).catch(() => undefined);
}

/** Loads and checks an area-assignment file for `areaCount` areas, once per path. */
export async function loadZones(path: string, areaCount: number): Promise<ZoneFile> {
  return parseZoneFile(await valueJson(path), areaCount);
}
