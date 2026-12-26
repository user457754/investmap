// The conditions on the map, loaded with the first one: every statistic with a limit is a condition,
// met by the areas within its range, and every distance layer in use is one more, met within its
// distance. The areas that miss a statistic condition fade under one cover, however many they miss;
// each distance layer fades what is beyond its distance itself. The places that meet every
// condition are outlined. Texts are inserted as text only.

import type { FilterSpecification, Map as MapLibreMap } from 'maplibre-gl';

import type { DataManifest } from '../core/data-manifest.ts';
import type { Level } from '../core/level.ts';
import { DISTANCE_LAYERS, type LayerDistances } from '../core/distance-layers.ts';
import { effective, statKey, type StatChoice } from '../core/filters.ts';
import { mapMetric } from '../core/map-metrics.ts';
import { isPreliminary } from '../core/selection.ts';
import { distanceText } from '../distance-layers/shops.ts';
import {
  COVER_COLOUR,
  COVER_OPACITY,
  OUTLINE_COLOUR,
  OUTLINE_WIDTH,
  beforeId,
} from '../distance-layers/style.ts';
import { tf, type FiltersMessageId } from '../i18n/fi-filters.ts';
import { selectionTitle, type LegendMark } from '../map/legend.ts';
import { formatNumber, formatValue } from '../map/format.ts';
import { levelLayers } from '../map/style.ts';
import { valueAt, within, type StatData } from '../filters/values.ts';
import type { ZoneOutline } from './edge.ts';

export interface StatCondition extends StatData {
  choice: StatChoice;
}

export interface ConditionsResult {
  /** How many conditions have an effect. */
  active: number;
  /** The same as text, e.g. "3 ehtoa"; empty without any. */
  summary: string;
  /** How many areas meet every statistic condition, as text; empty without one. */
  matching: string;
  /** What fading and the outline mean, for the legend; none without an effect. */
  marks: LegendMark[];
}

/** The range as text: "enintään 2 500 €/m²", "vähintään 26 606 €/v", a span, or no limit. */
export function rangeText({ selection, min, max }: StatChoice): string {
  const unit = mapMetric(selection.metric).unit;
  if (min !== undefined && max !== undefined) {
    return tf('conditions.between', { min: formatNumber(min, unit), max: formatValue(max, unit) });
  }
  if (min !== undefined) return tf('conditions.atLeast', { value: formatValue(min, unit) });
  if (max !== undefined) return tf('conditions.atMost', { value: formatValue(max, unit) });
  return tf('conditions.any');
}

/** What a distance layer's condition is about, e.g. "Ruokakauppa". */
export const placeText = (id: string): string => tf(`conditions.place.${id}` as FiltersMessageId);
/** Its limit, e.g. "alle 5 km tietä pitkin". */
export const limitText = (km: number): string =>
  tf('conditions.distance', { distance: distanceText(km) });

/** A filter of the areas (feature ids) in `ids`; matches none for an empty list. */
const idFilter = (ids: readonly number[]): FilterSpecification =>
  ids.length > 0 ? ['match', ['id'], [...ids], true, false] : false;

/**
 * Which areas meet every condition and which miss one, from the values of each statistic in area
 * index order (`ids` are the feature ids in that order). An area without a value misses it.
 */
export function evaluate(
  stats: readonly StatCondition[],
  ids: readonly number[],
): { met: number[]; missed: number[] } {
  const met: number[] = [];
  const missed: number[] = [];
  ids.forEach((id, i) => {
    const all = stats.every((stat) => {
      const v = valueAt(stat, i);
      return v !== null && within(v, stat.choice.min, stat.choice.max);
    });
    (all ? met : missed).push(id);
  });
  return { met, missed };
}

export interface ConditionsOptions {
  map: MapLibreMap;
  /** Draws the outline when a condition is a distance. */
  zoneOutline: ZoneOutline;
}

/** The areas and the conditions to draw. */
export interface ConditionsView {
  /** The shown level, its manifest and its areas' feature ids in area index order. */
  level: Level;
  manifest: DataManifest;
  ids: readonly number[];
  conditions: readonly StatChoice[];
  /** The loaded values by `statKey`; a statistic that failed to load is left out. */
  data: ReadonlyMap<string, StatData>;
  layers: LayerDistances;
}

export const COVER = 'cond-cover';
const OUTLINE = 'cond-outline';

export function createConditions({ map, zoneOutline }: ConditionsOptions) {
  let manifest: DataManifest | null = null;
  let stats: readonly StatCondition[] = [];
  let distances: [id: string, km: number][] = [];

  const remove = (id: string) => {
    if (map.getLayer(id)) map.removeLayer(id);
  };

  return {
    /** Draws the conditions that have an effect; without any, the map is as if there were none. */
    render(view: ConditionsView): ConditionsResult {
      const { level, ids } = view;
      const layer = levelLayers(level);
      const area = { source: layer.source, 'source-layer': layer.source } as const;
      manifest = view.manifest;
      stats = effective(view.conditions).flatMap((choice) => {
        const d = view.data.get(statKey(choice.selection));
        return d ? [{ choice, ...d }] : [];
      });
      distances = DISTANCE_LAYERS.flatMap(({ id }): [string, number][] => {
        const km = view.layers[id];
        return km === undefined ? [] : [[id, km]];
      });
      const active = stats.length + distances.length;
      const { met, missed } = evaluate(stats, ids);

      const covered = map.getLayer(COVER);
      if (covered && covered.source !== layer.source) remove(COVER);
      if (missed.length === 0) remove(COVER);
      else if (map.getLayer(COVER)) map.setFilter(COVER, idFilter(missed));
      else {
        map.addLayer(
          {
            id: COVER,
            type: 'fill',
            ...area,
            filter: idFilter(missed),
            paint: {
              'fill-color': COVER_COLOUR,
              'fill-opacity': COVER_OPACITY,
              'fill-antialias': false,
            },
          },
          beforeId(map.getStyle().layers, 'cover'),
        );
      }

      // The outline of the places that meet everything: the areas themselves without distances,
      // else the edge of what every layer's zone covers inside those areas.
      remove(OUTLINE);
      if (stats.length > 0 && distances.length === 0) {
        map.addLayer(
          {
            id: OUTLINE,
            type: 'line',
            ...area,
            filter: idFilter(met),
            paint: { 'line-color': OUTLINE_COLOUR, 'line-width': OUTLINE_WIDTH },
          },
          layer.selected,
        );
      }
      zoneOutline.set(
        distances.length > 0
          ? { distances: Object.fromEntries(distances), allMet: met, level }
          : null,
      );

      const count = { count: formatNumber(met.length), total: formatNumber(ids.length) };
      return {
        active,
        summary:
          active === 0
            ? ''
            : active === 1
              ? tf('conditions.summaryOne')
              : tf('conditions.summary', { count: active }),
        matching:
          stats.length === 0
            ? ''
            : tf(distances.length > 0 ? 'conditions.matchingStats' : 'conditions.matching', count),
        marks:
          active === 0
            ? []
            : [
                { kind: 'faded', label: tf('conditions.faded') },
                { kind: 'outline', label: tf('conditions.outline') },
              ],
      };
    },

    /** The area panel's lines: each condition and whether area `i` meets it. */
    rows(i: number): [string, string][] {
      return [
        ...stats.map(({ choice, ...data }): [string, string] => {
          const v = valueAt(data, i);
          const { selection } = choice;
          const title = `${selectionTitle(selection, manifest !== null && isPreliminary(manifest, selection))}: ${rangeText(choice)}`;
          if (v === null) return [title, tf('conditions.noValue')];
          const met = within(v, choice.min, choice.max);
          const value = formatValue(v, mapMetric(selection.metric).unit);
          return [title, `${tf(met ? 'conditions.met' : 'conditions.notMet')} (${value})`];
        }),
        ...distances.map(([id, km]): [string, string] => [
          `${placeText(id)} ${limitText(km)}`,
          tf('conditions.onMap'),
        ]),
      ];
    },
  };
}
