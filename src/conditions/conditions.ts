// Conditions mode, loaded when it first starts: every ticked statistic is one condition, met by
// the areas within its range, and every distance layer that is on is one more, met within its
// distance. Each met condition adds one translucent layer of the same purple, so the more
// conditions a place meets, the darker it is; with N conditions each layer's opacity is
// 1 − 0.15^(1/N), so all N together are 85 % opaque. The places that meet every condition are
// outlined, and areas without a value for some statistic are hatched. Texts are inserted as text
// only.

import type { FilterSpecification, Map as MapLibreMap } from 'maplibre-gl';

import { periodFrequency, type DataManifest } from '../core/data-manifest.ts';
import type { Level } from '../core/level.ts';
import type { CountMode, LayerDistances } from '../core/distance-layers.ts';
import { groupOf, type StatChoice } from '../core/filters.ts';
import { BUILDING_SOURCE, mapMetric, type MetricGroup } from '../core/map-metrics.ts';
import { isPreliminary } from '../core/selection.ts';
import { distanceText } from '../distance-layers/shops.ts';
import { COUNT_COLOUR, OUTLINE_COLOUR, OUTLINE_WIDTH } from '../distance-layers/style.ts';
import { fiFilters, tf, type FiltersMessageId } from '../i18n/fi-filters.ts';
import { selectionTitle, type LegendModel } from '../map/legend.ts';
import { formatNumber, formatValue } from '../map/format.ts';
import { FILL_OPACITY, levelLayers } from '../map/style.ts';
import { valueAt, within, type StatData } from '../filters/values.ts';
import type { ZoneOutline } from './edge.ts';

export interface StatCondition extends StatData {
  choice: StatChoice;
}

export interface ConditionsResult {
  /** What the distance layers draw: their condition layer. */
  count: CountMode;
  legend: LegendModel;
}

/** Each layer's opacity for `n` conditions, so that all of them together are 85 % opaque. */
export const layerOpacity = (n: number): number => 1 - 0.15 ** (1 / Math.max(1, n));

/** The colour of `met` layers over a white basemap, as the legend shows it. */
export function stepColour(met: number, n: number): string {
  const a = 1 - (1 - layerOpacity(n)) ** met;
  const channel = (k: number) => {
    const v = parseInt(COUNT_COLOUR.slice(k, k + 2), 16);
    return Math.round(255 - (255 - v) * a)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** The range as text: "enintään 2 500 €/m²", "vähintään 26 606 €/v", a span, or any value. */
export function rangeText(choice: StatChoice): string {
  const unit = mapMetric(choice.selection.metric).unit;
  const { min, max } = choice;
  if (min !== undefined && max !== undefined) {
    return tf('conditions.between', { min: formatNumber(min, unit), max: formatValue(max, unit) });
  }
  if (min !== undefined) return tf('conditions.atLeast', { value: formatValue(min, unit) });
  if (max !== undefined) return tf('conditions.atMost', { value: formatValue(max, unit) });
  return tf('conditions.any');
}

/** A distance layer's condition, e.g. "Ruokakauppa alle 5 km tietä pitkin". */
export function layerText(id: string, km: number): string {
  const own = `conditions.layer.${id}`;
  const distance = distanceText(km);
  return tf(own in fiFilters ? (own as FiltersMessageId) : 'conditions.layer', { distance });
}

/** A filter of the areas (feature ids) in `ids`; matches none for an empty list. */
const idFilter = (ids: readonly number[]): FilterSpecification =>
  ids.length > 0 ? ['match', ['id'], [...ids], true, false] : false;

/**
 * Which areas meet each condition and which have no value, from the values of each statistic in
 * area index order (`ids` are the feature ids in that order).
 */
export function evaluate(stats: readonly StatCondition[], ids: readonly number[]) {
  const passing = stats.map(() => [] as number[]);
  const missing: number[] = [];
  const allMet: number[] = [];
  ids.forEach((id, i) => {
    let all = true;
    let gap = false;
    stats.forEach((stat, k) => {
      const v = valueAt(stat, i);
      if (v === null) gap = true;
      if (v !== null && within(v, stat.choice.min, stat.choice.max)) passing[k]?.push(id);
      else all = false;
    });
    if (gap) missing.push(id);
    if (all) allMet.push(id);
  });
  return { passing, missing, allMet };
}

export interface ConditionsOptions {
  map: MapLibreMap;
  manifest: DataManifest;
  /** The areas' feature ids in area index order. */
  ids: readonly number[];
  /** The level whose areas are drawn; the postal code areas by default. */
  level?: Level;
  /** Draws the outline when a distance layer is on. */
  zoneOutline: ZoneOutline;
}

const condId = (k: number) => `cond-${k}`;
const OUTLINE = 'cond-outline';

export function createConditions({
  map,
  manifest,
  ids,
  level = 'pno',
  zoneOutline,
}: ConditionsOptions) {
  const layer = levelLayers(level);
  let shown = 0;
  let stats: readonly StatCondition[] = [];
  let distances: LayerDistances = {};

  function removeLayers(from: number): void {
    for (let k = from; k < shown; k++) if (map.getLayer(condId(k))) map.removeLayer(condId(k));
    shown = Math.min(shown, from);
    if (map.getLayer(OUTLINE)) map.removeLayer(OUTLINE);
  }

  return {
    /**
     * Draws the conditions of the ticked statistics whose values are loaded (`data` by group; a
     * statistic that failed to load is left out) and of the distance layers that are on.
     */
    render(
      choices: readonly StatChoice[],
      data: ReadonlyMap<MetricGroup, StatData>,
      on: LayerDistances,
    ): ConditionsResult {
      const next = choices.flatMap((choice) => {
        const d = data.get(groupOf(choice));
        return d ? [{ choice, ...d }] : [];
      });
      stats = next;
      distances = { ...on };
      const layerIds = Object.keys(distances);
      const n = next.length + layerIds.length;
      const opacity = layerOpacity(n);
      const { passing, missing, allMet } = evaluate(next, ids);

      // Transparent rather than hidden: clicks find the areas in this layer.
      map.setPaintProperty(layer.fill, 'fill-opacity', 0);
      map.setFilter(layer.noData, idFilter(missing));
      removeLayers(next.length);
      next.forEach((_, k) => {
        const id = condId(k);
        if (!map.getLayer(id)) {
          map.addLayer(
            {
              id,
              type: 'fill',
              source: layer.source,
              'source-layer': layer.source,
              paint: { 'fill-color': COUNT_COLOUR, 'fill-antialias': false },
            },
            layer.noData,
          );
        }
        map.setFilter(id, idFilter(passing[k] ?? []));
        map.setPaintProperty(id, 'fill-opacity', opacity);
      });
      shown = next.length;
      // The outline of the places that meet everything: the areas themselves without distance
      // layers, else the edge of what every layer's zone covers inside those areas.
      const outline = n >= 2;
      if (outline && layerIds.length === 0) {
        map.addLayer(
          {
            id: OUTLINE,
            type: 'line',
            source: layer.source,
            'source-layer': layer.source,
            filter: idFilter(allMet),
            paint: { 'line-color': OUTLINE_COLOUR, 'line-width': OUTLINE_WIDTH },
          },
          layer.selected,
        );
      }
      zoneOutline.set(outline && layerIds.length > 0 ? { distances, allMet, level } : null);

      const steps = Array.from({ length: n }, (_, j) => n - j);
      const lines = [
        ...next.map(
          ({ choice }) =>
            `${selectionTitle(choice.selection, isPreliminary(manifest, choice.selection))}: ${rangeText(choice)}`,
        ),
        ...layerIds.map((id) => layerText(id, distances[id] ?? 0)),
      ];
      const sources = [
        ...new Set(
          next.map(
            ({ choice }) =>
              mapMetric(choice.selection.metric).sources[
                periodFrequency(choice.selection.period) ?? 'year'
              ] ?? '',
          ),
        ),
      ].filter(Boolean);
      const tables = sources.filter((s) => s !== BUILDING_SOURCE);
      const source = [
        ...(tables.length > 0 ? [tf('conditions.source', { tables: tables.join(', ') })] : []),
        ...(sources.includes(BUILDING_SOURCE) ? [tf('conditions.sourceBuildings')] : []),
      ].join('. ');
      return {
        count: { opacity, level },
        legend: {
          title: n === 1 ? tf('conditions.summaryOne') : tf('conditions.summary', { count: n }),
          classes: [
            ...steps.map((met) => ({
              colour: stepColour(met, n),
              label: tf('conditions.step', { met, total: n }),
            })),
            { colour: '#ffffff', label: tf('conditions.zero', { total: n }) },
            ...(outline ? [{ colour: OUTLINE_COLOUR, label: tf('conditions.outline') }] : []),
          ],
          range: '',
          noData: tf('conditions.noData', { count: formatNumber(missing.length) }),
          note: lines.join('\n'),
          source,
        },
      };
    },

    /** The area panel's lines: each condition and whether area `i` meets it. */
    rows(i: number): [string, string][] {
      return [
        ...stats.map(({ choice, ...data }): [string, string] => {
          const v = valueAt(data, i);
          const unit = mapMetric(choice.selection.metric).unit;
          const title = selectionTitle(choice.selection, isPreliminary(manifest, choice.selection));
          if (v === null) return [title, tf('conditions.noValue')];
          const met = within(v, choice.min, choice.max);
          return [
            title,
            `${tf(met ? 'conditions.met' : 'conditions.notMet')} (${formatValue(v, unit)})`,
          ];
        }),
        ...Object.keys(distances).map((id): [string, string] => [
          layerText(id, distances[id] ?? 0),
          tf('conditions.onMap'),
        ]),
      ];
    },

    /** Back to value mode: the condition layers go and the value colours show again. */
    clear(): void {
      removeLayers(0);
      zoneOutline.set(null);
      map.setPaintProperty(layer.fill, 'fill-opacity', FILL_OPACITY);
      stats = [];
      distances = {};
    },
  };
}
