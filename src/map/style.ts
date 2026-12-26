// Map style: the postal code area layers, inserted into the basemap style or into a fallback
// style when the basemap is unavailable. Pure functions, no DOM and no MapLibre runtime.

import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  StyleSpecification,
  VectorSourceSpecification,
} from 'maplibre-gl';

import { NO_DATA_COLOUR, OUTSIDE, OUTSIDE_COLOUR, type Classification } from '../core/classify.ts';
import type { Level } from '../core/level.ts';
import { t } from '../i18n/index.ts';

export const BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
export const SOURCE_ID = 'pno';
/** Layer name inside the tiles. */
export const SOURCE_LAYER = 'pno';
export const FILL_LAYER = 'pno-fill';
/** Hatch over the areas without a value. */
export const NO_DATA_LAYER = 'pno-nodata';
export const HATCH_IMAGE = 'nodata-hatch';
export const LINE_LAYER = 'pno-line';
export const SELECTED_LAYER = 'pno-selected';

/**
 * The source and layers of a level: `pno` (the constants above) or `kunta`. The source, its tile
 * layer and the layer names' prefix are the level's name.
 */
export const levelLayers = (level: string) => ({
  source: level,
  fill: `${level}-fill`,
  noData: `${level}-nodata`,
  line: `${level}-line`,
  selected: `${level}-selected`,
});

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

/** How the areas are coloured: the fill colour by feature id, and which ids get the hatch. */
export interface Colouring {
  colour: ExpressionSpecification | string;
  noData: FilterSpecification;
}

/** Every area in the no-data style: the colouring before any values are known. */
export const NO_COLOURING: Colouring = { colour: NO_DATA_COLOUR, noData: true };

/**
 * Builds the colouring from a classification of the areas in `ids` order (feature id = the
 * postal code as a number). One `match` branch per class, and one for the areas outside every
 * price or rent area (flat, without hatch); areas without a value fall through to the no-data
 * colour and are listed in the hatch filter.
 */
export function colouring(classification: Classification, ids: readonly number[]): Colouring {
  const byClass: number[][] = classification.ranges.map(() => []);
  const noData: number[] = [];
  const outside: number[] = [];
  ids.forEach((id, i) => {
    const c = classification.classOf[i] ?? -1;
    (c >= 0 ? byClass[c] : c === OUTSIDE ? outside : noData)?.push(id);
  });
  const branches = [
    ...classification.ranges.flatMap((range, c) =>
      (byClass[c] ?? []).length > 0 ? [byClass[c] ?? [], range.colour] : [],
    ),
    ...(outside.length > 0 ? [outside, OUTSIDE_COLOUR] : []),
  ];
  const colour: ExpressionSpecification | string =
    branches.length > 0
      ? (['match', ['id'], ...branches, NO_DATA_COLOUR] as unknown as ExpressionSpecification)
      : NO_DATA_COLOUR;
  const hatch: FilterSpecification =
    noData.length === 0
      ? false
      : noData.length === ids.length
        ? true
        : ['match', ['id'], noData, true, false];
  return { colour, noData: hatch };
}

/** The value colours' opacity over the basemap. */
export const FILL_OPACITY = 0.75;

/** The levels in the map's style, bottom first. */
const LEVELS = ['kunta', 'pno'] as const satisfies readonly Level[];
/** The area borders, bottom first: what fades places goes below the first one in the style. */
export const AREA_BORDERS: readonly string[] = LEVELS.map((l) => levelLayers(l).line);

/** The area source of each level that the site has data for. */
export type AreaSources = Partial<Record<Level, VectorSourceSpecification>>;

/** One level's layers: the colours with the hatch, and the borders with the selected area's. */
function areaLayers(
  level: Level,
  colours: Colouring,
  shown: boolean,
): { fills: LayerSpecification[]; lines: LayerSpecification[] } {
  const ids = levelLayers(level);
  const base = {
    source: ids.source,
    'source-layer': ids.source,
    layout: { visibility: shown ? 'visible' : 'none' },
  } as const;
  return {
    fills: [
      {
        id: ids.fill,
        type: 'fill',
        ...base,
        paint: { 'fill-color': colours.colour, 'fill-opacity': FILL_OPACITY },
      },
      {
        id: ids.noData,
        type: 'fill',
        ...base,
        filter: colours.noData,
        paint: { 'fill-pattern': HATCH_IMAGE, 'fill-opacity': 0.75 },
      },
    ],
    lines: [
      {
        id: ids.line,
        type: 'line',
        ...base,
        paint: {
          'line-color': '#3d4f61',
          'line-opacity': 0.6,
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.3, 10, 1],
        },
      },
      {
        id: ids.selected,
        type: 'line',
        ...base,
        paint: {
          'line-color': '#a63c00',
          'line-width': 2.5,
          'line-opacity': ['case', SELECTED, 1, 0],
        },
      },
    ],
  };
}

/**
 * Returns a copy of `style` with the areas of every level in `sources` added below the first label
 * (symbol) layer, so that place names stay readable; without symbol layers they go on top. Only
 * `level` is visible, in `colours`: the map loads no tiles for a level that is not. All fills are
 * below all borders, so what fades places fits between them at either level.
 */
export function withAreas(
  style: StyleSpecification,
  sources: AreaSources,
  level: Level = 'pno',
  colours: Colouring = NO_COLOURING,
): StyleSpecification {
  const own = LEVELS.filter((l) => sources[l]).map((l) =>
    areaLayers(l, l === level ? colours : NO_COLOURING, l === level),
  );
  const layers = [...style.layers];
  const at = layers.findIndex((l) => l.type === 'symbol');
  layers.splice(
    at >= 0 ? at : layers.length,
    0,
    ...own.flatMap((l) => l.fills),
    ...own.flatMap((l) => l.lines),
  );
  return { ...style, sources: { ...style.sources, ...sources }, layers };
}

/** A style with only a background and the areas, for when the basemap is unavailable. */
export function fallbackStyle(
  sources: AreaSources,
  level: Level = 'pno',
  colours: Colouring = NO_COLOURING,
): StyleSpecification {
  return withAreas(
    {
      version: 8,
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef2f6' } }],
    },
    sources,
    level,
    colours,
  );
}
