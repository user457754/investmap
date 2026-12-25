// A distance layer's map source and style layers. Pure functions, no DOM and no MapLibre runtime.
//
// The zone tiles hold non-overlapping bands: one polygon set per step of the layer (250 and
// 500 m, from data releases that have them, then every whole km to the layer's maximum), and the next band for
// the rest of Finland (from data releases that have it). While a
// layer is on at X km, every band beyond X is covered with a neutral dimming fill; inside X the
// statistics colours are untouched. Each layer has its own dimming fill, so where several
// layers are on, their dimming adds up and only the places within every layer's distance stay
// bright. Changing the distance only changes a filter.

import type {
  CircleLayerSpecification,
  ExpressionSpecification,
  FillLayerSpecification,
  FilterSpecification,
  LayerSpecification,
  SymbolLayerSpecification,
  VectorSourceSpecification,
} from 'maplibre-gl';

import type { DistanceLayer, DotShape } from './types.ts';

/** The tiles' zoom range, the same for every distance layer. */
export const TILE_ZOOM = { min: 4, max: 10 } as const;

/**
 * The dimming: a neutral grey, so it shifts no statistics colour towards another class's hue. At
 * 0.45 one layer's dimming keeps the classes apart, and two layers' (about 0.7 together) still
 * read as darker than one.
 */
export const DIM_COLOUR = '#808080';
export const DIM_OPACITY = 0.45;

/**
 * Conditions mode: every met condition adds one translucent layer of this purple, which no
 * statistics palette uses, and the places that meet every condition get an amber outline.
 */
export const COUNT_COLOUR = '#4a1486';
export const OUTLINE_COLOUR = '#ffb000';
export const OUTLINE_WIDTH = 2.5;

/** Marks a layer's dots in the style, so that every layer's dimming goes below all dots. */
const ROLE = 'distance-layer-role';

export const sourceId = (layer: DistanceLayer): string => layer.id;
export const dimLayerId = (layer: DistanceLayer): string => `${layer.id}-dim`;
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

/** The bands beyond `km`: everything the layer dims. */
export function dimFilter(km: number): FilterSpecification {
  return ['>', ['get', 'km'], km];
}

/** Conditions mode: the bands within `km`, where the layer's condition is met. */
export function countFilter(km: number): ExpressionSpecification {
  return ['<=', ['get', 'km'], km];
}

export function dimLayer(layer: DistanceLayer, km: number): FillLayerSpecification {
  return {
    id: dimLayerId(layer),
    type: 'fill',
    source: sourceId(layer),
    'source-layer': layer.zonesLayer,
    filter: dimFilter(km),
    // No antialiasing, so the seams between neighbouring bands do not show as lines.
    paint: { 'fill-color': DIM_COLOUR, 'fill-opacity': DIM_OPACITY, 'fill-antialias': false },
  };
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
 * Where a layer's style layers go: the dimming below the first label (symbol) layer and below
 * every layer's dots, the dots below the first label layer; dots drawn as symbols are no labels. So the statistics stay under the
 * dimming and place names above it. Undefined puts it on top (the fallback style has no labels).
 */
export function beforeId(layers: readonly StyleLayer[], kind: 'dim' | 'dot'): string | undefined {
  return layers.find((l) => (isDot(l) ? kind === 'dim' : l.type === 'symbol'))?.id;
}
