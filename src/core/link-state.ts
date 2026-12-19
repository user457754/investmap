// The view in the URL hash, so that a view can be shared and bookmarked:
//
//   #v=1&m=price_m2&dt=flat2&y=2025&pno=40100&map=11/62.2420/25.7470
//
// v: link format version; m: metric; dt: dwelling type (only for metrics that have one);
// y: period, a year (2025) or a quarter (2026Q3); pno: selected postal code area;
// view: `table` while the table view is open (any other value is ignored);
// shops: the grocery shop layer's road distance in whole km, 1-20, while the layer is on (any
// other value is ignored); each distance layer of distance-layers.ts has such a key, in that order;
// map: zoom/latitude/longitude. The language is never part of the link, and `cmp` is reserved
// for an area comparison and ignored.
//
// Reading is in two steps. `parseLink` turns the hash into raw values without knowing the data.
// `resolveLink` checks each value on its own against the manifest and replaces an invalid one:
// an unknown metric by the default, a dwelling type that is not offered by the metric's default,
// a missing period by the nearest one of the same frequency, an unknown postal code by no
// selection, and a bad map view by the default view. A link without `v`, or with a higher
// version, is read with these version 1 rules. Every later link format must keep reading them.

import { periodFrequency, type DataManifest } from './data-manifest.ts';
import { DISTANCE_LAYERS, isLayerKm, type LayerDistances } from './distance-layers.ts';
import { hasDwellingTypes, isMetricId, mapMetric, type MetricId } from './map-metrics.ts';
import { isPostalCode } from './postal-code.ts';
import {
  availableDwellingTypes,
  availableFrequencies,
  availableMetrics,
  availablePeriods,
  type Selection,
} from './selection.ts';

export const LINK_VERSION = 1;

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
  metric?: string;
  dwellingType?: string;
  period?: string;
  code?: string;
  /** True for `view=table`. */
  table?: true;
  /** The distance layers in the link with a valid distance, by layer id. */
  layers?: LayerDistances;
  view?: MapView;
}

/** The view a link stands for, every value checked. */
export interface LinkState {
  selection: Selection;
  /** The selected postal code area, or null. */
  code: string | null;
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
  const metric = text('m');
  if (metric !== undefined) raw.metric = metric;
  const dwellingType = text('dt');
  if (dwellingType !== undefined) raw.dwellingType = dwellingType;
  const period = text('y');
  if (period !== undefined) raw.period = period;
  const code = text('pno');
  if (code !== undefined) raw.code = code;
  if (text('view') === 'table') raw.table = true;
  const layers: Record<string, number> = {};
  for (const layer of DISTANCE_LAYERS) {
    const km = text(layer.id);
    if (km !== undefined && /^\d{1,3}$/.test(km) && isLayerKm(layer, Number(km))) {
      layers[layer.id] = Number(km);
    }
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
    raw.metric !== undefined ||
    raw.dwellingType !== undefined ||
    raw.period !== undefined ||
    raw.code !== undefined ||
    raw.table !== undefined ||
    raw.layers !== undefined ||
    raw.view !== undefined
  );
}

/** A position on one time axis: years as is, quarters as four steps a year. */
function periodIndex(period: string): number {
  const year = Number(period.slice(0, 4));
  return period.length === 4 ? year : year * 4 + Number(period.slice(5)) - 1;
}

/** The period closest to the wanted one; the later one when two are equally close. */
function nearestPeriod(wanted: string, latestFirst: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const p of latestFirst) {
    const distance = Math.abs(periodIndex(p) - periodIndex(wanted));
    if (distance < bestDistance) {
      best = p;
      bestDistance = distance;
    }
  }
  return best;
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

/** The metric, dwelling type and period of a link, each replaced on its own when invalid. */
export function resolveSelection(raw: RawLinkState, manifest: DataManifest): Selection {
  const fallback: Selection = { ...manifest.default };
  const metrics = availableMetrics(manifest);
  const metric: MetricId =
    raw.metric !== undefined && isMetricId(raw.metric) && metrics.includes(raw.metric)
      ? raw.metric
      : fallback.metric;

  const frequencies = availableFrequencies(manifest, metric);
  const wantedFrequency = raw.period === undefined ? undefined : periodFrequency(raw.period);
  const frequency =
    wantedFrequency && frequencies.includes(wantedFrequency)
      ? wantedFrequency
      : metric === fallback.metric
        ? (periodFrequency(fallback.period) ?? frequencies[0])
        : frequencies[0];
  if (!frequency) return fallback;

  const m = mapMetric(metric);
  let dwellingType = fallback.dwellingType;
  if (hasDwellingTypes(m)) {
    const offered = availableDwellingTypes(manifest, metric, frequency);
    const linked = offered.find((d) => d === raw.dwellingType);
    const byDefault = metric === fallback.metric ? fallback.dwellingType : m.defaultDwellingType;
    dwellingType = linked ?? offered.find((d) => d === byDefault) ?? offered[0] ?? dwellingType;
  }

  const periods = availablePeriods(manifest, metric, dwellingType, frequency);
  const latest = periods[0];
  if (latest === undefined) return fallback;
  let period = latest;
  if (raw.period !== undefined && wantedFrequency === frequency) {
    period = periods.includes(raw.period)
      ? raw.period
      : (nearestPeriod(raw.period, periods) ?? latest);
  } else if (
    raw.period === undefined &&
    metric === fallback.metric &&
    periods.includes(fallback.period)
  ) {
    period = fallback.period;
  }
  return { metric, dwellingType, period };
}

/** Checks every value of a link against the manifest and the area division. */
export function resolveLink(
  raw: RawLinkState,
  manifest: DataManifest,
  areaExists: (code: string) => boolean,
): LinkState {
  return {
    selection: resolveSelection(raw, manifest),
    code: resolveArea(raw.code, areaExists),
    view: resolveView(raw.view),
    ...(raw.table ? { table: true } : {}),
    ...(raw.layers !== undefined ? { layers: raw.layers } : {}),
  };
}

/** Drops trailing zeros: 11.00 → "11", 6.50 → "6.5". */
const trimmed = (x: number, digits: number): string => String(Number(x.toFixed(digits)));

/**
 * Writes the canonical hash (without `#`) in a fixed key order, so that equal views give equal
 * links. Every value is checked or numeric, so none needs escaping.
 */
export function serialiseLink(state: LinkState): string {
  const { selection, code, view, table = false, layers = {} } = state;
  const parts = [`v=${LINK_VERSION}`, `m=${selection.metric}`];
  if (hasDwellingTypes(mapMetric(selection.metric))) parts.push(`dt=${selection.dwellingType}`);
  parts.push(`y=${selection.period}`);
  if (code !== null) parts.push(`pno=${code}`);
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
