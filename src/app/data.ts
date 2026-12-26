// Loading of the site's own data files: the manifest first, then the area index and the value
// files of the selected metrics, and for quarterly data the area-assignment file of its table.
// Value and assignment files are cached by path; a failed load is retried next time.

import type { AreaIndex } from '../core/area-index.ts';
import {
  parseAreaIndex,
  parseManifest,
  parseValueFile,
  parseZoneFile,
  seriesFiles,
  valueFilePath,
  type DataManifest,
  type ValueFile,
  type ZoneFile,
} from '../core/data-manifest.ts';
import type { Selection } from '../core/selection.ts';

async function getJson(path: string, cache: RequestCache = 'default'): Promise<unknown> {
  const res = await fetch(new URL(path, location.origin), { cache });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
  return res.json();
}

/** Keeps the result of `load` for later calls, unless it fails. */
export function once<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () =>
    (pending ??= load().catch((e: unknown) => {
      pending = undefined;
      throw e;
    }));
}

/**
 * Loads the data manifest, once: its statistics are checked against those of the postal code level,
 * which are not the known ones any more when "Kunnat" is shown.
 */
export const loadManifest = once(async () =>
  parseManifest(await getJson('/data-manifest.json', 'no-cache')),
);

/** Loads one of the data files named in the manifest, e.g. `data/sources.0123abcd.json`. */
export function loadDataFile(path: string): Promise<unknown> {
  return getJson(`/${path}`);
}

/** Absolute tile URL template. Built by string, since URL() would encode the {z}/{x}/{y} braces. */
export function tilesUrl(tiles: string): string {
  return `${location.origin}/${tiles}`;
}

/** The zoom 4 tile over Helsinki, which every build of either level's tiles has. */
const PROBE = '4/9/4';

/** Rejects when a level's tiles cannot be loaded, before the map is asked to show them. */
export async function probeTiles({ tiles }: DataManifest): Promise<void> {
  const path = `/${tiles.replace('{z}/{x}/{y}', PROBE)}`;
  const res = await fetch(new URL(path, location.origin));
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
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

/** A statistic's values, and for quarterly data the price or rent area of each area. */
export interface StatFiles {
  values: ValueFile;
  zones: ZoneFile | null;
}

/** Loads a statistic of `manifest` for `areaCount` areas. */
export async function loadStat(
  manifest: DataManifest,
  selection: Selection,
  areaCount: number,
): Promise<StatFiles> {
  const zonesPath = seriesFiles(manifest, selection)?.zones;
  const [values, zones] = await Promise.all([
    loadValues(valueFilePath(manifest, selection) ?? '', areaCount),
    zonesPath ? loadZones(zonesPath, areaCount) : null,
  ]);
  return { values, zones };
}

/** Loads and checks an area-assignment file for `areaCount` areas, once per path. */
export async function loadZones(path: string, areaCount: number): Promise<ZoneFile> {
  return parseZoneFile(await valueJson(path), areaCount);
}
