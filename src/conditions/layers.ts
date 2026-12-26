// The distance conditions on the map. The overlay code and a layer's tiles are loaded when the
// layer is first a condition; one that cannot be loaded is given back to the app, which takes it
// out of use. Each layer's controls (its distance and its list of places) are an element of their
// own, which the layer's card shows while it is open.
//
// By convention a layer's data is the manifest entry named by its id.

import type { Map as MapLibreMap } from 'maplibre-gl';

import type { DataManifest } from '../core/data-manifest.ts';
import { DISTANCE_LAYERS, layerSteps, type LayerDistances } from '../core/distance-layers.ts';
import type { LayerSwitch } from '../distance-layers/overlay.ts';

export type ClickFilter = (point: { x: number; y: number }) => boolean;

export interface LayersOptions {
  manifest: DataManifest;
  map: MapLibreMap;
  /** Resolves when the map's style has loaded. */
  ready: Promise<void>;
  /** Lets the layers take a map click before it selects an area. */
  setClickFilter: (filter: ClickFilter | null) => void;
  /** The user has changed a layer's distance. */
  onDistance: (id: string, km: number) => void;
  /** A layer has started or stopped loading. */
  onBusy: (id: string, busy: boolean) => void;
  /** A layer cannot be loaded and is no longer on the map. */
  onFail: (id: string) => void;
  /** Folds the controls on narrow screens, so that a chosen place's popup is in sight. */
  foldControls: () => void;
}

export interface Layers {
  /** Shows the layers in `distances` at their distance, and hides every other one. */
  sync(distances: LayerDistances): void;
  /** The element with a layer's controls. */
  controls(id: string): HTMLElement;
}

export function createLayers(options: LayersOptions): Layers {
  const current = new Map<string, number>();
  const hosts = new Map<string, HTMLElement>();
  const connected = new Map<string, Promise<LayerSwitch>>();
  const filters = new Map<string, ClickFilter>();
  // A map click goes to the first layer that takes it, if any, before it selects an area.
  options.setClickFilter((point) => [...filters.values()].some((f) => f(point)));

  function controls(id: string): HTMLElement {
    let host = hosts.get(id);
    if (!host) {
      host = document.createElement('div');
      host.className = 'dlayer';
      hosts.set(id, host);
    }
    return host;
  }

  function fail(id: string): void {
    options.onBusy(id, false);
    if (current.delete(id)) options.onFail(id);
  }

  async function connect(id: string): Promise<LayerSwitch> {
    const info = DISTANCE_LAYERS.find((l) => l.id === id);
    const data = info && options.manifest[info.id];
    if (!info || !data) throw new Error(`no data for the distance layer ${id}`);
    const { connectLayer } = await import('../distance-layers/overlay.ts');
    return connectLayer({
      info,
      steps: layerSteps(info, data),
      controls: controls(id),
      map: options.map,
      ready: options.ready,
      tiles: data.tiles,
      zones: data.zones,
      setClickFilter: (filter) => (filter ? filters.set(id, filter) : filters.delete(id)),
      onDistance: (km) => {
        current.set(id, km);
        options.onDistance(id, km);
      },
      onBusy: (busy) => options.onBusy(id, busy),
      onFail: () => fail(id),
      foldControls: options.foldControls,
    });
  }

  function set(id: string, km: number | null): void {
    if (km === null) current.delete(id);
    else current.set(id, km);
    let layer = connected.get(id);
    if (!layer) {
      if (km === null) return;
      options.onBusy(id, true);
      layer = connect(id);
      connected.set(id, layer);
    }
    layer.then(
      // The latest distance: it may have changed, or the layer been removed, while loading.
      (l) => l.set(current.get(id) ?? null),
      () => {
        connected.delete(id);
        fail(id);
      },
    );
  }

  return {
    controls,
    sync(distances) {
      for (const { id } of DISTANCE_LAYERS) {
        const km = distances[id] ?? null;
        if (km !== (current.get(id) ?? null)) set(id, km);
      }
    },
  };
}
