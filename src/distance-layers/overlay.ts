// One distance layer on the map, loaded when it is first a condition: the cover over everything
// beyond the chosen road distance, the layer's places as dots, the distance control, a popup per
// place, and the list of places in view. Place names come from the layer's data and are inserted
// as text only.
//
// The popup is the overlay's own element rather than MapLibre's, so that no MapLibre code is
// added to what every visitor loads at start-up.

import './overlay.css';

import type { Map as MapLibreMap } from 'maplibre-gl';

import type { DistanceLayerInfo } from '../core/distance-layers.ts';
import { placeEntry, placeList, type PlaceEntry, type PlaceFields } from './list.ts';
import {
  DOT_SIZE,
  beforeId,
  beyondFilter,
  coverId,
  dotImageId,
  dotLayer,
  dotLayerId,
  layerSource,
  shapeCorners,
  sourceId,
  withinFilter,
  withinId,
  zoneLayers,
} from './style.ts';
import type { DistanceLayer } from './types.ts';

export interface DistanceOverlayOptions {
  layer: DistanceLayer;
  info: DistanceLayerInfo;
  /** The distances in km the control offers: the layer's steps the data has bands for. */
  steps: readonly number[];
  map: MapLibreMap;
  /** Resolves when the map's style has loaded. */
  ready: Promise<void>;
  /** The layer's controls in its condition, filled by the overlay. */
  controls: HTMLElement;
  tilesUrl: string;
  /** Takes the map's clicks on the layer's dots, or gives them back with null. */
  setClickFilter: (filter: ((point: { x: number; y: number }) => boolean) | null) => void;
  /** Called after the distance changed. */
  onDistance: (km: number) => void;
  /** Called when a place is chosen from the list. */
  onShowPlace: () => void;
  /** Called when the layer's tiles fail to load while it is shown. */
  onFail: () => void;
}

export interface DistanceOverlay {
  /** Draws the layer at `km`; resolves false when its tiles cannot be loaded. */
  show(km: number): Promise<boolean>;
  hide(): void;
}

/** Pixels around a tap within which a dot counts as hit. */
const HIT = 8;
const LIST_DEBOUNCE_MS = 200;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  content?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

/** Hides the popup that is open, so that only one layer's is at a time. */
let hideOpenPopup: (() => void) | null = null;

/** Draws the layer's dot image, at twice its size for sharp screens. */
function dotImage(layer: DistanceLayer): ImageData | null {
  if (layer.dotShape === 'circle') return null;
  const size = DOT_SIZE * 2;
  const canvas = el('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (const [x, y] of shapeCorners(layer.dotShape, size)) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = layer.dotColour;
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.stroke();
  return ctx.getImageData(0, 0, size, size);
}

/** The popup: an element over the map at the place, moved with the map. */
function createPopup(map: MapLibreMap, layer: DistanceLayer) {
  const box = el('div', undefined, 'place-popup');
  box.hidden = true;
  box.tabIndex = -1;
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-labelledby', `${layer.id}-popup-name`);
  const body = el('div');
  const close = el('button', '×', 'place-popup-close');
  close.type = 'button';
  close.setAttribute('aria-label', layer.texts.close);
  box.append(body, close);
  map.getContainer().append(box);
  let at: [number, number] | null = null;

  const place = () => {
    if (!at) return;
    const p = map.project(at);
    box.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-50%, calc(-100% - 0.6rem))`;
  };
  const hide = () => {
    at = null;
    box.hidden = true;
  };
  const closeAndFocus = () => {
    hide();
    map.getCanvas().focus();
  };
  close.addEventListener('click', closeAndFocus);
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    closeAndFocus();
  });
  map.on('move', place);

  return {
    show(entry: PlaceEntry, { focus = false } = {}): void {
      if (hideOpenPopup !== hide) hideOpenPopup?.();
      hideOpenPopup = hide;
      const name = el('strong', entry.title);
      name.id = `${layer.id}-popup-name`;
      body.replaceChildren(name);
      const detail = entry.detail ?? layer.kind;
      if (detail && detail !== entry.title) body.append(el('span', detail));
      body.append(el('small', layer.texts.credit(entry.source)));
      at = [entry.lon, entry.lat];
      box.hidden = false;
      place();
      if (focus) box.focus();
    },
    hide,
  };
}

export function createDistanceOverlay(options: DistanceOverlayOptions): DistanceOverlay {
  const { layer, info, steps, map, controls } = options;
  const { id, texts } = layer;
  const fields: PlaceFields = {
    idField: layer.idField,
    titleField: layer.titleField,
    detailField: layer.detailField,
    unnamed: texts.unnamed,
  };

  // The controls: the distance with its value, and the list of places in view.
  const label = el('label', texts.distance);
  label.htmlFor = `${id}-km`;
  const output = el('output');
  output.id = `${id}-km-out`;
  output.htmlFor.add(`${id}-km`);
  const head = el('div', undefined, 'dlayer-distance');
  head.append(label, output);
  controls.style.setProperty('--dot', layer.dotColour);
  const range = el('input');
  range.type = 'range';
  range.id = `${id}-km`;
  // The range runs over the step indices, so each arrow key press moves by one step.
  range.min = '0';
  range.max = String(steps.length - 1);
  range.step = '1';
  range.value = String(Math.max(0, steps.indexOf(info.defaultKm)));
  const details = el('details', undefined, 'dlayer-list');
  details.id = `${id}-list`;
  const summary = el('summary', texts.list);
  const note = el('p', undefined, 'dlayer-list-note');
  note.hidden = true;
  const list = el('ul');
  details.append(summary, note, list);
  const count = el('p', undefined, 'visually-hidden');
  count.id = `${id}-count`;
  count.setAttribute('aria-live', 'polite');
  count.setAttribute('aria-atomic', 'true');
  controls.replaceChildren(head, range, details, count);

  const popup = createPopup(map, layer);
  let shown = false;
  let failed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let announced = '';

  function paint(km: number): void {
    if (!shown || !map.getLayer(coverId(id))) return;
    map.setFilter(coverId(id), beyondFilter(km));
    map.setFilter(withinId(id), withinFilter(km));
  }

  function distance(): number {
    return steps[Number(range.value)] ?? info.defaultKm;
  }

  function renderDistance(km: number): void {
    const value = texts.km(km);
    output.textContent = value;
    range.setAttribute('aria-valuetext', value);
  }

  range.addEventListener('input', () => {
    const km = distance();
    renderDistance(km);
    paint(km);
    options.onDistance(km);
  });

  /** A tap on a dot shows its place and is not passed on to the area selection. */
  function onClick(point: { x: number; y: number }): boolean {
    if (!shown || !map.getLayer(dotLayerId(layer))) return false;
    const features = map.queryRenderedFeatures(
      [
        [point.x - HIT, point.y - HIT],
        [point.x + HIT, point.y + HIT],
      ],
      { layers: [dotLayerId(layer)] },
    );
    let nearest: { entry: PlaceEntry; d: number } | null = null;
    for (const f of features) {
      const entry = placeEntry(f, fields);
      if (!entry) continue;
      const p = map.project([entry.lon, entry.lat]);
      const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
      if (!nearest || d < nearest.d) nearest = { entry, d };
    }
    if (!nearest) return false;
    popup.show(nearest.entry);
    return true;
  }

  function announce(message: string): void {
    if (message === announced) return;
    announced = message;
    count.textContent = message;
  }

  /** A place chosen from the list: the map centres on it and its popup takes the focus. */
  function choose(entry: PlaceEntry): void {
    options.onShowPlace();
    map.jumpTo({ center: [entry.lon, entry.lat], zoom: Math.max(map.getZoom(), 13) });
    popup.show(entry, { focus: true });
  }

  function renderList(): void {
    if (!shown) return;
    if (map.getZoom() < layer.listMinZoom) {
      summary.textContent = texts.list;
      note.textContent = texts.zoomIn;
      note.hidden = false;
      list.replaceChildren();
      announce('');
      return;
    }
    const { total, places } = placeList(
      map.queryRenderedFeatures({ layers: [dotLayerId(layer)] }),
      fields,
    );
    summary.textContent = texts.listCount(total);
    note.textContent =
      total === 0 ? texts.none : total > places.length ? texts.listMore(places.length, total) : '';
    note.hidden = note.textContent === '';
    list.replaceChildren(
      ...places.map((entry) => {
        const button = el('button');
        button.type = 'button';
        button.append(el('span', entry.title));
        if (entry.detail) button.append(el('span', entry.detail, 'place-detail'));
        button.addEventListener('click', () => choose(entry));
        const li = el('li');
        li.append(button);
        return li;
      }),
    );
    announce(details.open ? texts.countAnnounce(total) : '');
  }

  const scheduleList = () => {
    clearTimeout(timer);
    timer = setTimeout(renderList, LIST_DEBOUNCE_MS);
  };
  map.on('moveend', scheduleList);
  map.on('idle', scheduleList);
  details.addEventListener('toggle', renderList);

  map.on('error', (e) => {
    if ((e as { sourceId?: unknown }).sourceId !== sourceId(layer) || !shown) return;
    failed = true;
    options.onFail();
  });
  map.on('mouseenter', dotLayerId(layer), () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', dotLayerId(layer), () => (map.getCanvas().style.cursor = ''));

  async function show(km: number): Promise<boolean> {
    await options.ready;
    range.value = String(Math.max(0, steps.indexOf(km)));
    renderDistance(km);
    failed = false;
    shown = true;
    if (!map.getSource(sourceId(layer))) {
      map.addSource(sourceId(layer), layerSource(layer, options.tilesUrl));
      const below = beforeId(map.getStyle().layers, 'cover');
      for (const zones of zoneLayers(layer, km)) map.addLayer(zones, below);
      const image = dotImage(layer);
      if (image && !map.hasImage(dotImageId(layer))) {
        map.addImage(dotImageId(layer), image, { pixelRatio: 2 });
      }
      map.addLayer(dotLayer(layer), beforeId(map.getStyle().layers, 'dot'));
    }
    paint(km);
    options.setClickFilter(onClick);
    // The first tiles in view have loaded, or failed, when the map is next idle.
    await map.once('idle');
    if (failed || !shown) return false;
    renderList();
    return true;
  }

  function hide(): void {
    shown = false;
    clearTimeout(timer);
    options.setClickFilter(null);
    popup.hide();
    for (const lid of [dotLayerId(layer), coverId(id), withinId(id)]) {
      if (map.getLayer(lid)) map.removeLayer(lid);
    }
    if (map.getSource(sourceId(layer))) map.removeSource(sourceId(layer));
    details.open = false;
    announce('');
  }

  return { show, hide };
}

export interface LayerSwitch {
  /** Shows the layer at `km`, or hides it with null. */
  set(km: number | null): void;
}

/** Each layer's definition, loaded with the first use of that layer. */
const DEFINITIONS: Record<string, () => Promise<DistanceLayer>> = {
  shops: () => import('./shops.ts').then((m) => m.shopsLayer),
  school: () => import('./schools.ts').then((m) => m.schoolLayer),
  upper: () => import('./schools.ts').then((m) => m.upperLayer),
  daycare: () => import('./daycares.ts').then((m) => m.daycareLayer),
  rail: () => import('./rail.ts').then((m) => m.railLayer),
  metro: () => import('./rail.ts').then((m) => m.metroLayer),
  tram: () => import('./rail.ts').then((m) => m.tramLayer),
  bus: () => import('./rail.ts').then((m) => m.busLayer),
};

export interface ConnectOptions {
  info: DistanceLayerInfo;
  /** The distances the control offers. */
  steps: readonly number[];
  /** The element the layer's controls go in. */
  controls: HTMLElement;
  map: MapLibreMap;
  ready: Promise<void>;
  /** The tiles' URL template, relative to the site root. */
  tiles: string;
  /** The zones' layer in tiles that several layers share. */
  zones?: string | undefined;
  setClickFilter: (filter: ((point: { x: number; y: number }) => boolean) | null) => void;
  /** Called when the user has changed the distance. */
  onDistance: (km: number) => void;
  /** Whether the layer's tiles are being loaded. */
  onBusy: (busy: boolean) => void;
  /** Called when the tiles cannot be loaded; the layer is hidden then. */
  onFail: () => void;
  foldControls: () => void;
}

/** Loads a layer's definition and gives the switch that shows and hides the layer on the map. */
export async function connectLayer(options: ConnectOptions): Promise<LayerSwitch> {
  const { info } = options;
  const definition = DEFINITIONS[info.id];
  if (!definition) throw new Error(`no definition for the distance layer ${info.id}`);
  const own = await definition();
  const layer = { ...own, zonesLayer: options.zones ?? own.zonesLayer };
  let seq = 0;

  const off = () => {
    seq++;
    options.onBusy(false);
    overlay.hide();
  };
  const fail = () => {
    off();
    options.onFail();
  };
  const overlay = createDistanceOverlay({
    layer,
    info,
    steps: options.steps,
    map: options.map,
    ready: options.ready,
    controls: options.controls,
    tilesUrl: `${location.origin}/${options.tiles}`,
    setClickFilter: options.setClickFilter,
    onDistance: options.onDistance,
    onShowPlace: options.foldControls,
    onFail: fail,
  });

  return {
    set(km) {
      if (km === null) {
        off();
        return;
      }
      const mine = ++seq;
      options.onBusy(true);
      void overlay.show(km).then((shown) => {
        if (mine !== seq) return;
        options.onBusy(false);
        if (!shown) fail();
      });
    },
  };
}
