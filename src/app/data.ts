// Loading of the site's own data files: the manifest first, the area index on first use.

import { createAreaLookup, type AreaLookup } from '../core/area-index.ts';
import { parseAreaIndex, parseManifest, type DataManifest } from '../core/data-manifest.ts';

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

let lookup: Promise<AreaLookup> | undefined;

/** Loads the area index once; later calls share the same promise. A failed load is retried next time. */
export function areaLookup(manifest: DataManifest): Promise<AreaLookup> {
  lookup ??= getJson(`/${manifest.areas}`)
    .then((json) => createAreaLookup(parseAreaIndex(json)))
    .catch((e: unknown) => {
      lookup = undefined;
      throw e;
    });
  return lookup;
}
