// The distance layers' switches ("Ruokakaupat"), one per layer of the layer list that has data in
// the manifest, made from the page's `distance-layer` template. Everything else about a layer
// (busy and error states, the map layers, the distance control, legend and list) is in its
// overlay code, loaded when the layer is first turned on or opened from a link. If that code
// cannot be loaded, the switch turns off with an error and the statistics map keeps working.
//
// By convention a layer's data is the manifest entry named by its id, and its switch texts are
// `<id>.switch` and `<id>.loadError` in fi.ts; its definition is listed in the overlay code.

import type { Map as MapLibreMap } from 'maplibre-gl';

import type { DataManifest } from '../core/data-manifest.ts';
import {
  DISTANCE_LAYERS,
  layerSteps,
  TRANSIT_IDS,
  type CountMode,
  type LayerDistances,
} from '../core/distance-layers.ts';
import { t, type MessageId } from '../i18n/index.ts';
import type { LayerSwitch } from '../distance-layers/overlay.ts';

type ClickFilter = (point: { x: number; y: number }) => boolean;

export interface DistanceSwitchOptions {
  manifest: DataManifest;
  map: MapLibreMap;
  /** Resolves when the map's style has loaded. */
  ready: Promise<void>;
  /** Lets the layers take a map click before it selects an area. */
  setClickFilter: (filter: ClickFilter | null) => void;
  /** Called when a layer is turned on or off or its distance changes. */
  onChange: () => void;
  /** Folds the controls on narrow screens, so that a chosen place's popup is in sight. */
  foldControls: () => void;
}

export interface DistanceSwitches {
  /** The layers that are on, with their distances, in the order of the switches. */
  distances(): LayerDistances;
  /** Turns the layers in `distances` on at their distance and every other layer off. */
  set(distances: LayerDistances): void;
  /** Conditions mode for every layer, or back to dimming with null. */
  setCount(mode: CountMode | null): void;
}

export function createDistanceSwitches(options: DistanceSwitchOptions): DistanceSwitches {
  const root = document.getElementById('distance-layers');
  // The public transport layers have a section of their own after the others, hidden without them.
  const transit = document.getElementById('transit-layers');
  const template = document.getElementById('distance-layer') as HTMLTemplateElement | null;
  const data = options.manifest as unknown as Record<
    string,
    { tiles?: string; minKm?: number; zones?: string } | undefined
  >;
  const state: Record<string, number> = {};
  const setters: Record<string, (km: number | null) => void> = {};
  const filters = new Map<string, ClickFilter>();
  const loaded = new Set<LayerSwitch>();
  let count: CountMode | null = null;

  const heading = transit?.querySelector('legend > span');
  if (heading) heading.textContent = t('transit.heading');

  // A map click goes to the first layer that takes it, if any, before it selects an area.
  options.setClickFilter((point) => [...filters.values()].some((f) => f(point)));

  for (const info of DISTANCE_LAYERS) {
    const { id } = info;
    const tiles = data[id]?.tiles;
    // Without the data's shortest bands (250 or 500 m in releases before them), the steps start later.
    const steps = layerSteps(info, data[id]?.minKm ?? 1);
    const section = template?.content.firstElementChild?.cloneNode(true) as HTMLElement | null;
    if (!root || !section || !tiles) continue;
    // Each element marked `data-id` gets its id with the layer id as the prefix.
    for (const el of section.querySelectorAll<HTMLElement>('[data-id]')) el.id = id + el.dataset.id;
    section.setAttribute('aria-labelledby', `${id}-label`);
    const part = <T extends HTMLElement>(selector: string) => section.querySelector(selector) as T;
    const input = part<HTMLInputElement>('input');
    const error = part('.dlayer-error');
    part<HTMLLabelElement>('label').htmlFor = input.id;
    part('label').textContent = t(`${id}.switch` as MessageId);
    if (transit && TRANSIT_IDS.some((other) => other === id)) {
      transit.append(section);
      transit.hidden = false;
    } else root.insertBefore(section, transit);

    // The last distance, so a layer turned off and on again keeps it.
    let last = info.defaultKm;
    /** The layer's state for the link; its overlay code reports changes once it is loaded. */
    const report = (km: number | null) => {
      if (km === null) delete state[id];
      else state[id] = last = km;
      options.onChange();
    };
    let loading: Promise<LayerSwitch | null> | undefined;
    const load = () =>
      (loading ??= import('../distance-layers/overlay.ts')
        .then(({ connectLayer }) =>
          connectLayer({
            ...options,
            info,
            steps,
            section,
            tiles,
            zones: data[id]?.zones,
            setClickFilter: (filter) => (filter ? filters.set(id, filter) : filters.delete(id)),
            report,
          }),
        )
        .then((layer) => {
          loaded.add(layer);
          layer.count(count);
          return layer;
        })
        .catch(() => {
          loading = undefined;
          input.checked = false;
          error.textContent = t(`${id}.loadError` as MessageId);
          error.hidden = false;
          report(null);
          return null;
        }));
    const set = (km: number | null) => {
      if (km === null && !loading) return;
      if (km !== null) {
        last = km;
        input.checked = true;
        input.setAttribute('aria-busy', 'true');
      }
      report(km);
      void load().then((layer) => layer?.set(km));
    };
    input.addEventListener('change', () => set(input.checked ? last : null));
    setters[id] = set;
  }

  return {
    distances: () =>
      Object.fromEntries(
        DISTANCE_LAYERS.flatMap(({ id }) => {
          const km = state[id];
          return km === undefined ? [] : [[id, km]];
        }),
      ),
    setCount(mode) {
      count = mode;
      for (const layer of loaded) layer.count(mode);
    },
    set(distances) {
      for (const id in setters) {
        const km = distances[id] ?? null;
        if (km !== (state[id] ?? null)) setters[id]?.(km);
      }
    },
  };
}
