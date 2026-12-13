// Map style: the postal code area layers, inserted into the basemap style or into a fallback
// style when the basemap is unavailable. Pure functions, no DOM and no MapLibre runtime.

import type {
  ExpressionSpecification,
  LayerSpecification,
  StyleSpecification,
  VectorSourceSpecification,
} from 'maplibre-gl';

import { t } from '../i18n/index.ts';

export const BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
export const SOURCE_ID = 'pno';
/** Layer name inside the tiles. */
export const SOURCE_LAYER = 'pno';
export const FILL_LAYER = 'pno-fill';
export const LINE_LAYER = 'pno-line';
export const SELECTED_LAYER = 'pno-selected';

const LICENCE_URL = 'https://creativecommons.org/licenses/by/4.0/deed.fi';
const SELECTED: ExpressionSpecification = ['boolean', ['feature-state', 'selected'], false];

/** Attribution for the postal code areas. Built only from our own texts and a checked year. */
export function areaAttribution(year: number): string {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error(`invalid area vintage: ${String(year)}`);
  }
  return `${t('map.attribution', { year })}, <a href="${LICENCE_URL}" target="_blank" rel="noopener">${t('map.licence')}</a>`;
}

export function areaSource(tilesUrl: string, year: number): VectorSourceSpecification {
  return {
    type: 'vector',
    tiles: [tilesUrl],
    minzoom: 4,
    maxzoom: 10,
    attribution: areaAttribution(year),
  };
}

export function areaLayers(): LayerSpecification[] {
  const base = { source: SOURCE_ID, 'source-layer': SOURCE_LAYER } as const;
  return [
    {
      id: FILL_LAYER,
      type: 'fill',
      ...base,
      paint: {
        'fill-color': ['case', SELECTED, '#d95f02', '#4c6a88'],
        'fill-opacity': ['case', SELECTED, 0.4, 0.12],
      },
    },
    {
      id: LINE_LAYER,
      type: 'line',
      ...base,
      paint: {
        'line-color': '#3d4f61',
        'line-opacity': 0.6,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.3, 10, 1],
      },
    },
    {
      id: SELECTED_LAYER,
      type: 'line',
      ...base,
      paint: {
        'line-color': '#a63c00',
        'line-width': 2.5,
        'line-opacity': ['case', SELECTED, 1, 0],
      },
    },
  ];
}

/**
 * Returns a copy of `style` with the postal code areas added below the first label (symbol)
 * layer, so that place names stay readable. Without symbol layers the areas go on top.
 */
export function withAreas(
  style: StyleSpecification,
  source: VectorSourceSpecification,
): StyleSpecification {
  const layers = [...style.layers];
  const at = layers.findIndex((l) => l.type === 'symbol');
  layers.splice(at >= 0 ? at : layers.length, 0, ...areaLayers());
  return { ...style, sources: { ...style.sources, [SOURCE_ID]: source }, layers };
}

/** A style with only a background and the postal code areas, for when the basemap is unavailable. */
export function fallbackStyle(source: VectorSourceSpecification): StyleSpecification {
  return withAreas(
    {
      version: 8,
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef2f6' } }],
    },
    source,
  );
}
