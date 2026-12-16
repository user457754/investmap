// Loading of the site's own data files: the manifest first, then the area index and the value
// files of the selected metrics. Value files are cached by path; a failed load is retried next time.

import type { AreaIndex } from '../core/area-index.ts';
import {
  parseAreaIndex,
  parseManifest,
  parseValueFile,
  type DataManifest,
  type ValueFile,
} from '../core/data-manifest.ts';

async function getJson(path: string, cache: RequestCache = 'default'): Promise<unknown> {
  const res = await fetch(new URL(path, location.origin), { cache });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return res.json();
}

export async function loadManifest(): Promise<DataManifest> {
  return parseManifest(await getJson('/data-manifest.json', 'no-cache'));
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
