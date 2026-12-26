// MapLibre setup: style with or without the basemap, area colours, selection and highlight.

import * as maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import { HATCH_COLOUR } from '../core/classify.ts';
import { DEFAULT_VIEW, MAX_ZOOM, MIN_ZOOM, type MapView } from '../core/link-state.ts';
import type { Level } from '../core/level.ts';
import {
  BASEMAP_STYLE_URL,
  HATCH_IMAGE,
  fallbackStyle,
  levelLayers,
  withAreas,
  type AreaSources,
  type Colouring,
} from '../map/style.ts';

/** The MapLibre worker is served from this site, so the CSP only needs `worker-src 'self'`. */
declare const __MAPLIBRE_WORKER_URL__: string;
maplibregl.setWorkerUrl(new URL(__MAPLIBRE_WORKER_URL__, location.origin).href);

const BASEMAP_TIMEOUT_MS = 4000;

/** Loads the basemap style, or returns null when it fails or takes longer than 4 seconds. */
export async function loadBasemapStyle(): Promise<StyleSpecification | null> {
  try {
    const res = await fetch(BASEMAP_STYLE_URL, { signal: AbortSignal.timeout(BASEMAP_TIMEOUT_MS) });
    if (!res.ok) return null;
    const style = (await res.json()) as StyleSpecification;
    return Array.isArray(style.layers) && typeof style.sources === 'object' ? style : null;
  } catch {
    return null;
  }
}

export interface AreaMap {
  map: maplibregl.Map;
  /** Highlights the area with this feature id, or clears the highlight with null. */
  select(featureId: number | null): void;
  /** Recolours the areas; tiles are not loaded again and the view does not move. */
  recolour(colours: Colouring): void;
  /** Moves the view so the box [west, south, east, north] is in sight. */
  fitArea(bbox: [number, number, number, number]): void;
  /** Shows the areas of `level` instead of the other level's; clears the highlight. */
  setLevel(level: Level): void;
  /** Resolves when the style has first loaded, so layers can be added. */
  ready: Promise<void>;
  /**
   * Lets an overlay take a click first: a filter that returns true has handled the click, and no
   * area is selected. Null removes it.
   */
  setClickFilter(filter: ((point: { x: number; y: number }) => boolean) | null): void;
}

const HATCH_SIZE = 8;

/** The no-data hatch: a diagonal grey line on a transparent 8×8 tile, made without a canvas. */
function hatchImage(): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(HATCH_SIZE * HATCH_SIZE * 4);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(HATCH_COLOUR.slice(i, i + 2), 16));
  for (let y = 0; y < HATCH_SIZE; y++) {
    for (let x = 0; x < HATCH_SIZE; x++) {
      if ((x + y) % HATCH_SIZE !== 0 && (x + y + 1) % HATCH_SIZE !== 0) continue;
      const k = (y * HATCH_SIZE + x) * 4;
      data.set([r ?? 0, g ?? 0, b ?? 0, 255], k);
    }
  }
  return { width: HATCH_SIZE, height: HATCH_SIZE, data };
}

export function createMap(options: {
  container: HTMLElement;
  basemap: StyleSpecification | null;
  /** The areas of each level that the site has. */
  sources: AreaSources;
  /** The level shown first, in `colours`. */
  level: Level;
  colours: Colouring;
  onAreaClick: (code: string | null, featureId: number | null) => void;
  /** Where the map opens; the whole of Finland when not given. */
  initialView?: MapView | null;
  /** Called with the view after every pan or zoom has ended. */
  onMoveEnd?: (view: MapView) => void;
}): AreaMap {
  const { basemap, sources, colours, container } = options;
  const style = basemap
    ? withAreas(basemap, sources, options.level, colours)
    : fallbackStyle(sources, options.level, colours);
  const view = options.initialView ?? DEFAULT_VIEW;
  const map = new maplibregl.Map({
    container,
    style,
    center: [view.lon, view.lat],
    zoom: view.zoom,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    attributionControl: false,
  });
  const { onMoveEnd } = options;
  if (onMoveEnd) {
    map.on('moveend', () => {
      const { lng, lat } = map.getCenter();
      onMoveEnd({ zoom: map.getZoom(), lat, lon: lng });
    });
  }
  // The hatch is added when the style first asks for it, so no sprite is requested.
  map.on('styleimagemissing', (e: { id: string }) => {
    if (e.id === HATCH_IMAGE && !map.hasImage(HATCH_IMAGE)) map.addImage(HATCH_IMAGE, hatchImage());
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
  map.addControl(new maplibregl.AttributionControl({ compact: false }));
  // The attribution's height depends on the screen width and on the layers in use; what sits above it
  // follows it.
  const attribution = container.querySelector('.maplibregl-ctrl-bottom-right');
  if (attribution) {
    new ResizeObserver(() => {
      const { height } = attribution.getBoundingClientRect();
      document.documentElement.style.setProperty('--attribution-height', `${height}px`);
    }).observe(attribution);
  }

  // A linked area can be selected before the style has loaded; its highlight waits for the style.
  let styleLoaded = false;
  let selected: number | null = null;
  let level = options.level;
  let ids = levelLayers(level);
  const highlight = (id: number, on: boolean) =>
    map.setFeatureState({ source: ids.source, sourceLayer: ids.source, id }, { selected: on });
  const ready = new Promise<void>((resolve) => {
    map.once('style.load', () => {
      // Add the hatch before any area tile is laid out: a tile laid out without the image keeps
      // its no-data areas unhatched until it is loaded again.
      if (!map.hasImage(HATCH_IMAGE)) map.addImage(HATCH_IMAGE, hatchImage());
      styleLoaded = true;
      if (selected !== null) highlight(selected, true);
      resolve();
    });
  });
  function select(featureId: number | null): void {
    if (styleLoaded && selected !== null) highlight(selected, false);
    selected = featureId;
    if (styleLoaded && selected !== null) highlight(selected, true);
  }

  let clickFilter: ((point: { x: number; y: number }) => boolean) | null = null;
  map.on('click', (e) => {
    if (clickFilter?.(e.point)) return;
    const feature = map.queryRenderedFeatures(e.point, { layers: [ids.fill] })[0];
    // A postal code area's code is in `posti_alue`, a municipality's in `kunta`.
    const code: unknown = feature?.properties[level === 'pno' ? 'posti_alue' : level];
    const id = typeof feature?.id === 'number' ? feature.id : null;
    options.onAreaClick(typeof code === 'string' ? code : null, id);
  });
  for (const fill of ['pno-fill', 'kunta-fill']) {
    map.on('mouseenter', fill, () => (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', fill, () => (map.getCanvas().style.cursor = ''));
  }

  function recolour(colours: Colouring): void {
    map.setPaintProperty(ids.fill, 'fill-color', colours.colour);
    map.setFilter(ids.noData, colours.noData);
  }

  function setLevel(next: Level): void {
    select(null);
    level = next;
    for (const l of ['kunta', 'pno'] as const) {
      const { fill, noData, line, selected: outline } = levelLayers(l);
      for (const id of [fill, noData, line, outline]) {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', l === level ? 'visible' : 'none');
        }
      }
    }
    ids = levelLayers(level);
  }

  function fitArea([west, south, east, north]: [number, number, number, number]): void {
    // An open panel on a wide screen covers the left edge of the map.
    const edge = document.getElementById('panel')?.getBoundingClientRect();
    const covered = edge && container.clientWidth > 900 ? edge.right : 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.fitBounds(
      [
        [west, south],
        [east, north],
      ],
      {
        padding: { top: 40, right: 40, bottom: 40, left: covered + 40 },
        maxZoom: 12,
        duration: reduced ? 0 : 600,
      },
    );
  }

  return {
    map,
    select,
    recolour,
    fitArea,
    setLevel,
    ready,
    setClickFilter(filter) {
      clickFilter = filter;
    },
  };
}
