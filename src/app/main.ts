// Entry point: checks WebGL, loads the manifest and the basemap style, then the area index and the
// values of the view in the link (or the default view), and shows the coloured map with its
// selectors and legend. The view is kept in the URL hash from then on.

import './app.css';

import type { Area } from '../core/area-index.ts';
import { createAreaLookup } from '../core/area-index.ts';
import { classifyFor, classifyZones } from '../core/classify.ts';
import {
  periodFrequency,
  seriesFiles,
  valueFilePath,
  type ValueFile,
  type ZoneFile,
} from '../core/data-manifest.ts';
import {
  parseLink,
  resolveArea,
  resolveSelection,
  resolveView,
  serialiseLink,
} from '../core/link-state.ts';
import { hasDwellingTypes, mapMetric } from '../core/map-metrics.ts';
import {
  changeSelection,
  isPreliminary,
  type Selection,
  type SelectionChange,
} from '../core/selection.ts';
import { LANG, t } from '../i18n/index.ts';
import { legendModel, selectionTitle, valueRows } from '../map/legend.ts';
import { colouring } from '../map/style.ts';
import { createControls, renderLegend } from './controls.ts';
import {
  loadAreaIndex,
  loadManifest,
  loadValues,
  loadZones,
  prefetchValues,
  tilesUrl,
} from './data.ts';
import { createDetailsPanel, type PanelView } from './details.ts';
import { showDisclaimer } from './disclaimer.ts';
import { createFold } from './fold.ts';
import { createMap, loadBasemapStyle } from './map.ts';
import { createSearchBox, loadSearchData } from './search-box.ts';
import { createDistanceSwitches } from './distance-switch.ts';
import { createTableSwitch } from './table-switch.ts';

function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el;
}

function hasWebgl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** The "About the data" button; the view's code is loaded on the first click. */
function setupAbout(): void {
  const button = byId('about-open');
  button.textContent = t('about.open');
  button.addEventListener('click', () => {
    void import('./about.ts').then(({ openAbout }) => openAbout(button));
  });
}

async function start(): Promise<void> {
  // The disclaimer first, so it is shown on every error below too.
  showDisclaimer(byId('map'));
  setupAbout();
  document.documentElement.lang = LANG;
  document.title = t('page.title');
  const container = byId('map');
  const status = byId('status');
  const live = byId('announce');
  container.setAttribute('aria-label', t('map.label'));
  status.textContent = t('map.loading');

  if (!hasWebgl()) {
    container.hidden = true;
    status.textContent = t('map.noWebgl');
    return;
  }

  const [loadedManifest, basemap] = await Promise.all([
    loadManifest().catch(() => null),
    loadBasemapStyle(),
  ]);
  if (!loadedManifest) {
    status.textContent = t('map.dataError');
    return;
  }
  const manifest = loadedManifest;

  // The link is read before any value file is requested, so the first one is the linked view's.
  // The area index and that value file load in parallel; the map is created only when both are
  // here, so its first frame is already coloured.
  const link = parseLink(location.hash);
  let selection: Selection = resolveSelection(link, manifest);
  const pathOf = (s: Selection) => valueFilePath(manifest, s);
  const firstPath = pathOf(selection) ?? '';
  const firstZones = seriesFiles(manifest, selection)?.zones;
  prefetchValues(firstPath);
  const loaded = await loadAreaIndex(manifest)
    .then(async (index) => {
      const count = index.codes.length;
      const [values, zones] = await Promise.all([
        loadValues(firstPath, count),
        firstZones ? loadZones(firstZones, count) : null,
      ]);
      return { index, values, zones };
    })
    .catch(() => null);
  if (!loaded) {
    status.textContent = t('map.dataError');
    return;
  }
  const { index } = loaded;
  let values: ValueFile = loaded.values;
  // Quarterly data: the price or rent area of each postal code area.
  let zones: ZoneFile | null = loaded.zones;
  const lookup = createAreaLookup(index);
  const areaExists = (code: string) => lookup(code) !== undefined;
  const position = new Map(index.codes.map((code, i) => [code, i]));
  const ids = index.codes.map(Number);
  const classes = () => {
    const kind = mapMetric(selection.metric).kind;
    return zones
      ? classifyZones(kind, values.v, values.s, zones.z)
      : classifyFor(kind, values.v, values.s);
  };
  const colours = () => colouring(classes(), ids);
  const timing = { lastApplyMs: 0, lastTableMs: 0 };

  let shown: Area | null = null;
  // The area panel and the folded controls on narrow screens: opening one collapses the other.
  const details = createDetailsPanel({
    manifest,
    onClose: () => {
      shown = null;
      areaMap.select(null);
      details.hide();
      writeLink();
    },
    onExpand: () => fold.close(),
  });
  const fold = createFold({ onOpen: () => details.collapse() });
  const viewOf = (area: Area): PanelView => ({ area, rows: valueOf(area), selection });
  const valueOf = (area: Area): [string, string][] => {
    const i = position.get(area.code);
    const metric = mapMetric(selection.metric);
    const zone = zones && i !== undefined ? (zones.z[i] ?? -1) : -1;
    return valueRows(
      selection,
      metric.unit,
      i === undefined ? null : values.v[i],
      i === undefined ? undefined : values.s[i],
      zones
        ? {
            area: {
              kind: metric.group === 'rents' ? 'rent' : 'price',
              name: zones.areas[zone]?.name ?? null,
            },
            preliminary: isPreliminary(manifest, selection),
          }
        : undefined,
    );
  };

  const areaMap = createMap({
    container,
    basemap,
    tilesUrl: tilesUrl(manifest),
    vintage: manifest.areaVintage,
    colours: colours(),
    onAreaClick: (code) => selectArea(code),
    initialView: resolveView(link.view),
    onMoveEnd: () => writeLink(),
  });

  // The hash this page last wrote. `replaceState` fires no `hashchange`, and a `hashchange` to
  // this hash is not applied again.
  let written = '';
  /** Writes the shown view into the hash, replacing the history entry rather than adding one. */
  function writeLink(): void {
    const { lng, lat } = areaMap.map.getCenter();
    const view = { zoom: areaMap.map.getZoom(), lat, lon: lng };
    const code = shown?.code ?? null;
    written = `#${serialiseLink({ selection, code, view, table: table.isOpen(), layers: layers.distances() })}`;
    if (location.hash !== written) history.replaceState(history.state, '', written);
  }

  /**
   * The single path for choosing an area, by a tap on the map, from search or by a link. A choice
   * from search moves focus to the panel; focus returns to `opener` when the panel closes.
   */
  function selectArea(
    code: string | null,
    {
      fit,
      focus = false,
      opener = areaMap.map.getCanvas(),
    }: {
      fit?: [number, number, number, number] | null;
      focus?: boolean;
      opener?: HTMLElement | null;
    } = {},
  ): void {
    // Feature ids are the numeric postal codes.
    areaMap.select(code === null ? null : Number(code));
    const area = code === null ? undefined : lookup(code);
    if (code === null) {
      shown = null;
      details.hide();
    } else if (area) {
      shown = area;
      details.show(viewOf(area), { focus, opener });
    } else {
      shown = null;
      details.showUnknown(code);
    }
    if (fit) areaMap.fitArea(fit);
    table.markSelected(shown?.code ?? null);
    writeLink();
  }

  const searchRoot = document.getElementById('search');
  const searchPath = manifest.search;
  if (searchRoot && searchPath) {
    createSearchBox({
      root: searchRoot,
      index,
      load: () => loadSearchData(searchPath, index.codes.length),
      onChoose: (code, bbox) =>
        selectArea(code, {
          fit: bbox,
          focus: true,
          opener: document.getElementById('search-input'),
        }),
    });
  }

  // The table view of all areas, loaded on first use. It follows the selection and selects areas
  // through `selectArea`, without moving the map.
  const table = createTableSwitch({
    manifest,
    index,
    map: container,
    onMapShown: () => areaMap.map.resize(),
    state: () => ({ selection, values, zones, preliminary: isPreliminary(manifest, selection) }),
    selected: () => shown?.code ?? null,
    onSelect: (code) => selectArea(code),
    onToggle: () => writeLink(),
    foldControls: () => fold.close(),
    onRendered: (ms) => {
      timing.lastTableMs = ms;
    },
  });
  // The distance layers (grocery shops), each loaded when first turned on or opened from a link.
  const layers = createDistanceSwitches({
    manifest,
    map: areaMap.map,
    ready: areaMap.ready,
    setClickFilter: (filter) => areaMap.setClickFilter(filter),
    onChange: writeLink,
    foldControls: () => fold.close(),
  });
  function showLegend(): void {
    const metric = mapMetric(selection.metric);
    const frequency = periodFrequency(selection.period) ?? 'year';
    const model = legendModel(selection, metric.unit, metric.sources[frequency] ?? '', classes(), {
      // Quarterly price change is published, not derived.
      derived: metric.derived === true && frequency === 'year',
      preliminary: isPreliminary(manifest, selection),
    });
    renderLegend(model);
    fold.render(model);
  }

  let applySeq = 0;
  // The latest choice, which may still be loading: a quick second choice builds on it, so that
  // choosing a dwelling type and then a metric keeps the dwelling type.
  let chosen: Selection = selection;
  const controls = createControls(manifest, (change) => {
    void apply(change);
  });

  /** The single path for every selection change: load, classify, recolour, legend, details. */
  async function apply(change: SelectionChange): Promise<void> {
    const next = changeSelection(manifest, chosen, change);
    const path = next && pathOf(next);
    if (!next || !path) {
      controls.render(selection);
      return;
    }
    const seq = ++applySeq;
    chosen = next;
    // Quarterly data: the table's assignment file loads with the value file, once per table.
    const zonesPath = seriesFiles(manifest, next)?.zones;
    let file: ValueFile;
    let nextZones: ZoneFile | null;
    try {
      [file, nextZones] = await Promise.all([
        loadValues(path, index.codes.length),
        zonesPath ? loadZones(zonesPath, index.codes.length) : null,
      ]);
    } catch {
      if (seq === applySeq) {
        chosen = selection;
        controls.render(selection);
        controls.showError(true);
      }
      return;
    }
    if (seq !== applySeq) return; // a later choice won
    const started = performance.now();
    selection = next;
    values = file;
    zones = nextZones;
    controls.showError(false);
    controls.render(selection);
    areaMap.recolour(colours());
    showLegend();
    if (shown) details.update(viewOf(shown));
    table.update();
    live.textContent = selectionTitle(selection, isPreliminary(manifest, selection));
    timing.lastApplyMs = performance.now() - started;
    writeLink();
  }

  /** A hash changed outside this page (address bar, a link): applied like a new link. */
  function followLink(): void {
    if (location.hash === written) return;
    const next = parseLink(location.hash);
    const target = resolveSelection(next, manifest);
    const code = resolveArea(next.code, areaExists);
    const view = resolveView(next.view);
    if (code !== (shown?.code ?? null)) selectArea(code);
    if (view) areaMap.map.jumpTo({ center: [view.lon, view.lat], zoom: view.zoom });
    if (next.table === true && !table.isOpen()) void table.open({ focus: false });
    if (next.table !== true && table.isOpen()) table.close({ focus: false });
    layers.set(next.layers ?? {});
    const only = (s: Selection) => serialiseLink({ selection: s, code: null, view: null });
    if (only(target) !== only(chosen)) {
      void apply({
        metric: target.metric,
        ...(hasDwellingTypes(mapMetric(target.metric))
          ? { dwellingType: target.dwellingType }
          : {}),
        frequency: periodFrequency(target.period),
        period: target.period,
      });
    } else {
      // Rewrites an invalid or partial hash in its canonical form.
      writeLink();
    }
  }

  controls.render(selection);
  showLegend();
  // A linked area is selected the way a tap selects it; a linked map view is kept as it is.
  const linkedArea = resolveArea(link.code, areaExists);
  if (linkedArea !== null) selectArea(linkedArea);
  if (link.table === true) void table.open({ focus: false });
  if (link.layers !== undefined) layers.set(link.layers);
  writeLink();
  window.addEventListener('hashchange', followLink);
  status.textContent = basemap ? t('map.hint') : `${t('map.basemapUnavailable')} ${t('map.hint')}`;

  // Browser tests need the map instance; it is exposed only when the page is opened with ?e2e.
  if (new URLSearchParams(location.search).has('e2e')) {
    (window as unknown as { __investmap: unknown }).__investmap = {
      map: areaMap.map,
      basemap: basemap !== null,
      timing,
    };
  }
}

void start();
