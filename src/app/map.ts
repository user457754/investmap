// MapLibre setup: style with or without the basemap, area selection and highlight.

import * as maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import {
  BASEMAP_STYLE_URL,
  FILL_LAYER,
  SOURCE_ID,
  SOURCE_LAYER,
  areaSource,
  fallbackStyle,
  withAreas,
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
}

export function createMap(options: {
  container: HTMLElement;
  basemap: StyleSpecification | null;
  tilesUrl: string;
  vintage: number;
  onAreaClick: (code: string | null, featureId: number | null) => void;
}): AreaMap {
  const source = areaSource(options.tilesUrl, options.vintage);
  const style = options.basemap ? withAreas(options.basemap, source) : fallbackStyle(source);
  const map = new maplibregl.Map({
    container: options.container,
    style,
    center: [25.5, 64.8],
    zoom: 4.3,
    minZoom: 3.5,
    maxZoom: 14,
    attributionControl: false,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
  map.addControl(new maplibregl.AttributionControl({ compact: false }));

  let selected: number | null = null;
  function select(featureId: number | null): void {
    if (selected !== null) {
      map.setFeatureState(
        { source: SOURCE_ID, sourceLayer: SOURCE_LAYER, id: selected },
        { selected: false },
      );
    }
    selected = featureId;
    if (selected !== null) {
      map.setFeatureState(
        { source: SOURCE_ID, sourceLayer: SOURCE_LAYER, id: selected },
        { selected: true },
      );
    }
  }

  map.on('click', (e) => {
    const feature = map.queryRenderedFeatures(e.point, { layers: [FILL_LAYER] })[0];
    const code: unknown = feature?.properties['posti_alue'];
    const id = typeof feature?.id === 'number' ? feature.id : null;
    options.onAreaClick(typeof code === 'string' ? code : null, id);
  });
  map.on('mouseenter', FILL_LAYER, () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', FILL_LAYER, () => (map.getCanvas().style.cursor = ''));

  return { map, select };
}
