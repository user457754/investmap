// The view in the URL hash, so that a view can be shared and bookmarked:
//
//   #v=3&lvl=pno&c=price_m2.flat2&f=income_median:26606-&pno=40100&map=11/62.2420/25.7470
//   #v=3&lvl=kunta&c=price_m2.all&f=pop_change:0-&kunta=179&rail=5&map=8/62.2400/25.7500
//
// v: link format version; lvl: the area level, `kunta` or `pno`; c: the statistic that colours the
// map, `<metric>[.<dwelling type>][.q]` (see filters.ts); f: the statistic conditions in the order
// they were added, each like `c` with `[:<min>-<max>]`, absent without any; pno: selected postal
// code area, written at the postal code level; kunta: selected municipality, written at the Kunta
// level (a link may hold both: the level's own key is used); view: `table` while the table view is
// open (any other value is ignored); shops: the grocery shop layer's road distance in km while it
// is a condition, one of the shared distances (distance-layers.ts), where a whole one to 20 from an
// older link becomes 10 and one the layer does not offer its shortest or longest; each distance
// layer has such a key, in the order of distance-layers.ts, and the Kunta level has only `rail`;
// map: zoom/latitude/longitude. The link holds no period: every statistic is shown in its latest
// one. The language is never part of the link, and `cmp` is reserved for an area comparison and
// ignored.
//
// Reading is in two steps. `parseLink` turns the hash into raw values without knowing the data.
// `resolveLink` checks each value on its own against the manifest and replaces an invalid one.
// Older links still open, at the postal code level unless they say otherwise. Version 2 had one
// list `s`: its first statistic is the colour, and each one with a limit a condition. Version 1
// links (`m=price_m2&dt=flat2&y=2025`, and links without `v`) hold one statistic, quarterly when
// `y` is a quarter; the period itself is ignored. A link with a higher version is read with the
// version 3 rules.

import type { DataManifest } from './data-manifest.ts';
import {
  DISTANCE_LAYERS,
  distanceLayer,
  layersAt,
  layerSteps,
  linkKm,
  offeredKm,
  type LayerDistances,
} from './distance-layers.ts';
import {
  choiceText,
  defaultSelection,
  hasLimit,
  parseChoices,
  statKey,
  type StatChoice,
} from './filters.ts';
import type { Level } from './level.ts';
import { isPostalCode } from './postal-code.ts';
import type { Selection } from './selection.ts';

export const LINK_VERSION = 3;

/** The map's zoom limits; a linked view outside them is not used. */
export const MIN_ZOOM = 3.5;
export const MAX_ZOOM = 14;

/** The whole of Finland, where the map opens without a linked view. */
export const DEFAULT_VIEW: MapView = { zoom: 4.3, lat: 64.8, lon: 25.5 };

/** Finland with a margin: a linked view centred outside it is not used. */
export const LAT_RANGE: readonly [number, number] = [58.5, 70.5];
export const LON_RANGE: readonly [number, number] = [19, 32.5];

export interface MapView {
  zoom: number;
  lat: number;
  lon: number;
}

/** The hash as read, before it is checked against the data. */
export interface RawLinkState {
  version?: number;
  /** Version 3: the colour statistic and the conditions as written. */
  colour?: string;
  conditions?: string;
  /** Version 2: the statistics as written. */
  stats?: string;
  metric?: string;
  dwellingType?: string;
  period?: string;
  code?: string;
  /** A known `lvl`. */
  level?: Level;
  /** The municipality code of `kunta`. */
  kunta?: string;
  /** True for `view=table`. */
  table?: true;
  /** The distance layers in the link with a valid distance, by layer id. */
  layers?: LayerDistances;
  view?: MapView;
}

/** The view a link stands for, every value checked. */
export interface LinkState {
  level: Level;
  /** The statistic that colours the map. */
  colour: Selection;
  /** The statistic conditions, in the order they were added. */
  conditions: StatChoice[];
  /** The selected postal code area, or the municipality at the Kunta level; or null. */
  code: string | null;
  /** The map view, or null for the default view. */
  view: MapView | null;
  /** The table view is open. */
  table?: boolean;
  /** The distance layers in use, by layer id, with their distance in km. */
  layers?: LayerDistances;
}

const VIEW = /^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/;
const VERSION = /^\d+$/;

function parseView(text: string): MapView | undefined {
  const match = VIEW.exec(text);
  if (!match) return undefined;
  const [zoom, lat, lon] = [match[1], match[2], match[3]].map(Number);
  if (zoom === undefined || lat === undefined || lon === undefined) return undefined;
  return { zoom, lat, lon };
}

/** Reads the hash (with or without the leading `#`) into raw values; unknown keys are ignored. */
export function parseLink(hash: string): RawLinkState {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const raw: RawLinkState = {};
  const text = (key: string): string | undefined => {
    const value = params.get(key);
    return value === null || value === '' ? undefined : value;
  };
  const version = text('v');
  if (version !== undefined && VERSION.test(version)) raw.version = Number(version);
  const colour = text('c');
  if (colour !== undefined) raw.colour = colour;
  const conditions = text('f');
  if (conditions !== undefined) raw.conditions = conditions;
  const stats = text('s');
  if (stats !== undefined) raw.stats = stats;
  const metric = text('m');
  if (metric !== undefined) raw.metric = metric;
  const dwellingType = text('dt');
  if (dwellingType !== undefined) raw.dwellingType = dwellingType;
  const period = text('y');
  if (period !== undefined) raw.period = period;
  const code = text('pno');
  if (code !== undefined) raw.code = code;
  const level = text('lvl');
  if (level === 'kunta' || level === 'pno') raw.level = level;
  const kunta = text('kunta');
  if (kunta !== undefined) raw.kunta = kunta;
  if (text('view') === 'table') raw.table = true;
  const layers: Record<string, number> = {};
  for (const layer of DISTANCE_LAYERS) {
    const value = text(layer.id);
    if (value === undefined || !/^(?:\d{1,3}|0\.25|0\.5)$/.test(value)) continue;
    const km = linkKm(Number(value));
    if (km !== undefined) layers[layer.id] = km;
  }
  if (Object.keys(layers).length > 0) raw.layers = layers;
  const view = text('map');
  const parsed = view === undefined ? undefined : parseView(view);
  if (parsed) raw.view = parsed;
  return raw;
}

/** Whether the hash holds any value of the link format. */
export function hasLinkState(raw: RawLinkState): boolean {
  return (
    raw.colour !== undefined ||
    raw.conditions !== undefined ||
    raw.stats !== undefined ||
    raw.metric !== undefined ||
    raw.dwellingType !== undefined ||
    raw.period !== undefined ||
    raw.code !== undefined ||
    raw.level !== undefined ||
    raw.kunta !== undefined ||
    raw.table !== undefined ||
    raw.layers !== undefined ||
    raw.view !== undefined
  );
}

/** The linked map view if it is within the map's zoom limits and around Finland. */
export function resolveView(view: MapView | undefined): MapView | null {
  if (!view) return null;
  const { zoom, lat, lon } = view;
  const inside = (x: number, [min, max]: readonly [number, number]) => x >= min && x <= max;
  return inside(zoom, [MIN_ZOOM, MAX_ZOOM]) && inside(lat, LAT_RANGE) && inside(lon, LON_RANGE)
    ? view
    : null;
}

/** The linked postal code if it is one of the current area division. */
export function resolveArea(
  code: string | undefined,
  areaExists: (code: string) => boolean,
): string | null {
  return code !== undefined && isPostalCode(code) && areaExists(code) ? code : null;
}

/**
 * The level a link opens at: its own, else the postal code level for the versions that had no other
 * default, else `fallback`, also for a hash that holds no link.
 */
export function linkLevel(raw: RawLinkState, fallback: Level): Level {
  if (raw.level) return raw.level;
  return hasLinkState(raw) && (raw.version ?? 1) < 3 ? 'pno' : fallback;
}

/**
 * The colour statistic and the conditions of a link. Version 3: `c`, or the level's default without
 * a valid one, and `f`. Version 2: the first of `s`, and those of `s` with a limit. Version 1: its
 * metric, read as the one item `<metric>.<dwelling type>[.q]`.
 */
export function resolveStats(
  raw: RawLinkState,
  manifest: DataManifest,
): { colour: Selection; conditions: StatChoice[] } {
  const version = raw.version ?? 1;
  const list = (text: string | undefined) => (text ? parseChoices(text, manifest) : []);
  const v1 = [raw.metric, raw.dwellingType, raw.period?.includes('Q') && 'q'];
  const shown = list(
    version < 2 ? v1.filter(Boolean).join('.') : version === 2 ? raw.stats : raw.colour,
  );
  return {
    colour: shown[0]?.selection ?? defaultSelection(manifest),
    conditions: version < 2 ? [] : version === 2 ? shown.filter(hasLimit) : list(raw.conditions),
  };
}

/**
 * The link's distances against the level and the data: a layer the level does not offer is left
 * out, and a distance the layer does not offer becomes the shortest or longest that it does.
 */
export function resolveLayers(
  layers: LayerDistances,
  manifest: DataManifest,
  level: Level,
): LayerDistances {
  return Object.fromEntries(
    Object.entries(layersAt(layers, level)).flatMap(([id, km]) => {
      const layer = distanceLayer(id);
      return layer ? [[id, offeredKm(layerSteps(layer, manifest[layer.id]), km)]] : [];
    }),
  );
}

/**
 * Checks every value of a link against the manifest and the areas of `level`: at the Kunta level,
 * `manifest` is that level's view and `areaExists` knows the municipalities.
 */
export function resolveLink(
  raw: RawLinkState,
  manifest: DataManifest,
  areaExists: (code: string) => boolean,
  level: Level = linkLevel(raw, 'pno'),
): LinkState {
  const layers = resolveLayers(raw.layers ?? {}, manifest, level);
  return {
    level,
    ...resolveStats(raw, manifest),
    code:
      level === 'kunta'
        ? raw.kunta !== undefined && /^\d{3}$/.test(raw.kunta) && areaExists(raw.kunta)
          ? raw.kunta
          : null
        : resolveArea(raw.code, areaExists),
    view: resolveView(raw.view),
    ...(raw.table ? { table: true } : {}),
    ...(Object.keys(layers).length > 0 ? { layers } : {}),
  };
}

/** Drops trailing zeros: 11.00 → "11", 6.50 → "6.5". */
const trimmed = (x: number, digits: number): string => String(Number(x.toFixed(digits)));

/**
 * Writes the canonical hash (without `#`) in a fixed key order, so that equal views give equal
 * links. Every value is checked or numeric, so none needs escaping.
 */
export function serialiseLink(state: LinkState): string {
  const { level, colour, conditions, code, view, table = false } = state;
  const layers = layersAt(state.layers ?? {}, level);
  const parts = [`v=${LINK_VERSION}`, `lvl=${level}`, `c=${statKey(colour)}`];
  if (conditions.length > 0) parts.push(`f=${conditions.map(choiceText).join(',')}`);
  if (code !== null) parts.push(`${level}=${code}`);
  if (table) parts.push('view=table');
  for (const layer of DISTANCE_LAYERS) {
    const km = layers[layer.id];
    if (km !== undefined && linkKm(km) === km) parts.push(`${layer.id}=${km}`);
  }
  if (view !== null) {
    parts.push(`map=${trimmed(view.zoom, 2)}/${view.lat.toFixed(4)}/${view.lon.toFixed(4)}`);
  }
  return parts.join('&');
}

/** Whether two link states show the same view (the map view compared as written). */
export function sameLinkState(a: LinkState, b: LinkState): boolean {
  return serialiseLink(a) === serialiseLink(b);
}
