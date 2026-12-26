// A distance layer's map source and style layers. Pure functions, no DOM and no MapLibre runtime.
//
// The zone tiles hold non-overlapping bands: one polygon set per step of the layer, and the next band
// for the rest of Finland (from data releases that have it). While a layer is on at X km, every band
// beyond X is covered with a light fill, so it fades; inside X the statistic's colours are
// untouched. Each layer has its own cover, so only the places within every layer's distance keep
// their colours. A second fill that cannot be seen holds the bands within X, which the outline of
// the places that meet every condition is worked out from. Changing the distance only changes filters.

import type {
  CircleLayerSpecification,
  ExpressionSpecification,
  FillLayerSpecification,
  FilterSpecification,
  LayerSpecification,
  SymbolLayerSpecification,
  VectorSourceSpecification,
} from 'maplibre-gl';

import { AREA_BORDERS } from '../map/style.ts';
import type { DistanceLayer, DotShape } from './types.ts';

/** The tiles' zoom range, the same for every distance layer. */
export const TILE_ZOOM = { min: 4, max: 10 } as const;

/**
 * The cover over the places that miss a condition: light enough that no faded colour looks like a
 * class of the legend (see colour-difference.test.ts), and thin enough to show the map below.
 */
export const COVER_COLOUR = '#f1f1f1';
export const COVER_OPACITY = 0.92;

/** The outline of the places that meet every condition. */
export const OUTLINE_COLOUR = '#ffb000';
export const OUTLINE_WIDTH = 2.5;

/** Marks a layer's dots in the style, so that the outline goes below all dots. */
const ROLE = 'distance-layer-role';

export const sourceId = (layer: DistanceLayer): string => layer.id;
export const coverId = (id: string): string => `${id}-cover`;
export const withinId = (id: string): string => `${id}-within`;
export const dotLayerId = (layer: DistanceLayer): string => `${layer.id}-dot`;

export function layerSource(layer: DistanceLayer, tilesUrl: string): VectorSourceSpecification {
  return {
    type: 'vector',
    tiles: [tilesUrl],
    minzoom: TILE_ZOOM.min,
    maxzoom: TILE_ZOOM.max,
    attribution: layer.attribution,
  };
}

/** The bands beyond `km`: everything the layer fades. */
export const beyondFilter = (km: number): FilterSpecification => ['>', ['get', 'km'], km];

/** The bands within `km`, where the layer's condition is met. */
export const withinFilter = (km: number): ExpressionSpecification => ['<=', ['get', 'km'], km];

/** The cover beyond the distance, and the unseen fill within it. */
export function zoneLayers(layer: DistanceLayer, km: number): FillLayerSpecification[] {
  const zones = {
    type: 'fill',
    source: sourceId(layer),
    'source-layer': layer.zonesLayer,
  } as const;
  return [
    {
      id: coverId(layer.id),
      ...zones,
      filter: beyondFilter(km),
      // No antialiasing, so the seams between neighbouring bands do not show as lines.
      paint: {
        'fill-color': COVER_COLOUR,
        'fill-opacity': COVER_OPACITY,
        'fill-antialias': false,
      },
    },
    // Fully transparent, so it costs no drawing, but the map can still be asked what is in it.
    { id: withinId(layer.id), ...zones, filter: withinFilter(km), paint: { 'fill-opacity': 0 } },
  ];
}

/** The name of a layer's dot image in the map's style; circles are drawn without one. */
export const dotImageId = (layer: DistanceLayer): string => `${layer.id}-dot`;
/** The dot image's size in CSS pixels, at which a dot is drawn from zoom 13. */
export const DOT_SIZE = 16;

/** The corners of a dot shape in a square of `size`, its white edge's room included. */
export function shapeCorners(shape: Exclude<DotShape, 'circle'>, size: number): [number, number][] {
  const at = (x: number, y: number): [number, number] => [x * size, y * size];
  switch (shape) {
    case 'square':
      return [at(0.17, 0.17), at(0.83, 0.17), at(0.83, 0.83), at(0.17, 0.83)];
    case 'diamond':
      return [at(0.5, 0.07), at(0.93, 0.5), at(0.5, 0.93), at(0.07, 0.5)];
    case 'triangle':
      return [at(0.5, 0.1), at(0.94, 0.87), at(0.06, 0.87)];
    case 'triangle-down':
      return [at(0.5, 0.9), at(0.06, 0.13), at(0.94, 0.13)];
    case 'bar':
      return [at(0.06, 0.26), at(0.94, 0.26), at(0.94, 0.74), at(0.06, 0.74)];
    case 'star':
      return Array.from({ length: 10 }, (_, i) => {
        const radius = i % 2 === 0 ? 0.46 : 0.24;
        const angle = (i * Math.PI) / 5;
        return at(0.5 + radius * Math.sin(angle), 0.52 - radius * Math.cos(angle));
      });
    case 'plus': {
      const [out, arm] = [0.08, 0.32];
      return [
        at(arm, out),
        at(1 - arm, out),
        at(1 - arm, arm),
        at(1 - out, arm),
        at(1 - out, 1 - arm),
        at(1 - arm, 1 - arm),
        at(1 - arm, 1 - out),
        at(arm, 1 - out),
        at(arm, 1 - arm),
        at(out, 1 - arm),
        at(out, arm),
        at(arm, arm),
      ];
    }
  }
}

/**
 * The layer's dots: circles for a round one, else the layer's dot image, which the overlay draws.
 * Every dot shows, over each other and over labels where they meet.
 */
export function dotLayer(
  layer: DistanceLayer,
): CircleLayerSpecification | SymbolLayerSpecification {
  if (layer.dotShape !== 'circle') {
    return {
      id: dotLayerId(layer),
      type: 'symbol',
      source: sourceId(layer),
      'source-layer': layer.pointsLayer,
      minzoom: layer.dotMinZoom,
      metadata: { [ROLE]: 'dot' },
      layout: {
        'icon-image': dotImageId(layer),
        'icon-size': ['interpolate', ['linear'], ['zoom'], layer.dotMinZoom, 0.5, 13, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    };
  }
  return {
    id: dotLayerId(layer),
    type: 'circle',
    source: sourceId(layer),
    'source-layer': layer.pointsLayer,
    minzoom: layer.dotMinZoom,
    metadata: { [ROLE]: 'dot' },
    paint: {
      'circle-color': layer.dotColour,
      'circle-radius': ['interpolate', ['linear'], ['zoom'], layer.dotMinZoom, 3, 13, 6],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 1.5,
    },
  };
}

type StyleLayer = Pick<LayerSpecification, 'id' | 'type'> & { metadata?: unknown };

const isDot = (l: StyleLayer): boolean =>
  typeof l.metadata === 'object' &&
  l.metadata !== null &&
  (l.metadata as Record<string, unknown>)[ROLE] === 'dot';

/**
 * Where style layers go. The covers: over the statistic's colours and hatching, under the areas'
 * borders and the selected area's outline. The outline of the places that meet everything: below
 * every layer's dots. The dots: below the first label (symbol) layer; dots drawn as symbols are no
 * labels. Undefined puts it on top (the fallback style has no labels).
 */
export function beforeId(
  layers: readonly StyleLayer[],
  kind: 'cover' | 'outline' | 'dot',
): string | undefined {
  if (kind === 'cover') {
    const border = layers.find((l) => AREA_BORDERS.includes(l.id));
    if (border) return border.id;
  }
  return layers.find((l) => (isDot(l) ? kind !== 'dot' : l.type === 'symbol'))?.id;
}
