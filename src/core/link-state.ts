// The view in the URL hash, so that a view can be shared and bookmarked:
//
//   #v=2&s=price_m2.flat2:-2500,income_median:26606-&pno=40100&map=11/62.2420/25.7470
//   #v=2&lvl=kunta&s=pop_change:0-&kunta=179&map=8/62.2400/25.7500
//
// v: link format version; lvl: `kunta` at the Kunta level, absent at the postal code level (any
// other value is ignored); s: the ticked statistics in group order, each
// `<metric>[.<dwelling type>][.q][:<min>-<max>]` (see filters.ts), absent when none is ticked;
// pno: selected postal code area, written at the postal code level; kunta: selected municipality,
// written at the Kunta level (a link may hold both: the level's own key is used); view: `table` while the table view is open (any other value is
// ignored); shops: the grocery shop layer's road distance in km, 0.5 or a whole 1-20, while the
// layer is on (any other value is ignored; 0.5 opens at 1 km when the data has no 500 m band);
// each distance layer of distance-layers.ts has such a key, in that order, and the public
// transport layers (rail, metro, tram, bus) take 0.25, 0.5 and a whole 1-5, and open a longer
// one from an older link at 5; map: zoom/latitude/longitude. The link holds no period: every statistic is shown in its
// latest one. The language is never part of the link, and `cmp` is reserved for an area
// comparison and ignored.
//
// Reading is in two steps. `parseLink` turns the hash into raw values without knowing the data.
// `resolveLink` checks each value on its own against the manifest and replaces an invalid one.
// Version 1 links (`m=price_m2&dt=flat2&y=2025`, and links without `v`) still open: their metric
// and dwelling type become the one ticked statistic, quarterly when `y` is a quarter, and the
// period itself is ignored. A link with a higher version is read with the version 2 rules.

import type { DataManifest } from './data-manifest.ts';
import {
  DISTANCE_LAYERS,
  isLayerKm,
  layerSteps,
  linkKm,
  type LayerDistances,
} from './distance-layers.ts';
import { choiceText, defaultChoice, parseChoices, type StatChoice } from './filters.ts';
import type { Level } from './level.ts';
import { isPostalCode } from './postal-code.ts';

export const LINK_VERSION = 2;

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
  /** Version 2: the statistics as written. */
  stats?: string;
  metric?: string;
  dwellingType?: string;
  period?: string;
  code?: string;
  /** `lvl=kunta`. */
  level?: 'kunta';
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
  /** The ticked statistics in group order; empty when none is ticked. */
  choices: StatChoice[];
  /** The selected postal code area, or the municipality at the Kunta level; or null. */
  code: string | null;
  /** The area level; the postal code level when absent. */
  level?: Level;
  /** The map view, or null for the default view. */
  view: MapView | null;
  /** The table view is open. */
  table?: boolean;
  /** The distance layers that are on, by layer id, with their distance in km. */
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
  if (text('lvl') === 'kunta') raw.level = 'kunta';
  const kunta = text('kunta');
  if (kunta !== undefined) raw.kunta = kunta;
  if (text('view') === 'table') raw.table = true;
  const layers: Record<string, number> = {};
  for (const layer of DISTANCE_LAYERS) {
    const value = text(layer.id);
    if (value === undefined || !/^(?:\d{1,3}|0\.25|0\.5)$/.test(value)) continue;
    const km = linkKm(layer, Number(value));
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
 * The ticked statistics of a link. Version 2: those of `s`, none without it, and the default
 * view's statistic when `s` has no valid one. Version 1: its metric as the one statistic.
 */
export function resolveChoices(raw: RawLinkState, manifest: DataManifest): StatChoice[] {
  // A version 1 link is read as the one item `<metric>.<dwelling type>[.q]`.
  const stats =
    (raw.version ?? 1) < 2
      ? [raw.metric, raw.dwellingType, raw.period?.includes('Q') && 'q'].filter(Boolean).join('.')
      : raw.stats;
  if (stats === undefined) return [];
  const choices = parseChoices(stats, manifest);
  return choices.length > 0 ? choices : [defaultChoice(manifest)];
}

/**
 * The link's distances against the data: one shorter than the layer's data has a band for (250 or
 * 500 m with a release before that band) becomes the shortest it has.
 */
export function resolveLayers(layers: LayerDistances, manifest: DataManifest): LayerDistances {
  const data = manifest as unknown as Record<string, { minKm?: number } | undefined>;
  const resolved: Record<string, number> = {};
  for (const [id, km] of Object.entries(layers)) {
    const layer = DISTANCE_LAYERS.find((l) => l.id === id);
    const shortest = layer && layerSteps(layer, data[id]?.minKm ?? 0)[0];
    resolved[id] = shortest !== undefined && km < shortest ? shortest : km;
  }
  return resolved;
}

/**
 * Checks every value of a link against the manifest and the areas of its level: at the Kunta
 * level, `manifest` is that level's view and `areaExists` knows the municipalities.
 */
export function resolveLink(
  raw: RawLinkState,
  manifest: DataManifest,
  areaExists: (code: string) => boolean,
): LinkState {
  return {
    choices: resolveChoices(raw, manifest),
    code:
      raw.level === 'kunta'
        ? raw.kunta !== undefined && /^\d{3}$/.test(raw.kunta) && areaExists(raw.kunta)
          ? raw.kunta
          : null
        : resolveArea(raw.code, areaExists),
    ...(raw.level ? { level: raw.level } : {}),
    view: resolveView(raw.view),
    ...(raw.table ? { table: true } : {}),
    ...(raw.layers !== undefined ? { layers: resolveLayers(raw.layers, manifest) } : {}),
  };
}

/** Drops trailing zeros: 11.00 → "11", 6.50 → "6.5". */
const trimmed = (x: number, digits: number): string => String(Number(x.toFixed(digits)));

/**
 * Writes the canonical hash (without `#`) in a fixed key order, so that equal views give equal
 * links. Every value is checked or numeric, so none needs escaping.
 */
export function serialiseLink(state: LinkState): string {
  const { choices, code, view, table = false, layers = {}, level } = state;
  const kunta = level === 'kunta';
  const parts = [`v=${LINK_VERSION}`];
  if (kunta) parts.push('lvl=kunta');
  if (choices.length > 0) parts.push(`s=${choices.map(choiceText).join(',')}`);
  if (code !== null) parts.push(`${kunta ? 'kunta' : 'pno'}=${code}`);
  if (table) parts.push('view=table');
  for (const layer of DISTANCE_LAYERS) {
    const km = layers[layer.id];
    if (isLayerKm(layer, km)) parts.push(`${layer.id}=${km}`);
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
