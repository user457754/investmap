// Entry point: checks WebGL, loads the manifest and the basemap style, then the area index and the
// default metric's values, and shows the coloured map with its selectors and legend.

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
import { mapMetric } from '../core/map-metrics.ts';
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
import { createDetailsPanel } from './details.ts';
import { showDisclaimer } from './disclaimer.ts';
import { createFold } from './fold.ts';
import { createMap, loadBasemapStyle } from './map.ts';
import { createSearchBox, loadSearchData } from './search-box.ts';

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

  // The area index and the default value file load in parallel; the map is created only when
  // both are here, so its first frame is already coloured.
  let selection: Selection = { ...manifest.default };
  const pathOf = (s: Selection) => valueFilePath(manifest, s);
  const defaultPath = pathOf(selection) ?? '';
  prefetchValues(defaultPath);
  const loaded = await loadAreaIndex(manifest)
    .then(async (index) => ({ index, values: await loadValues(defaultPath, index.codes.length) }))
    .catch(() => null);
  if (!loaded) {
    status.textContent = t('map.dataError');
    return;
  }
  const { index } = loaded;
  let values: ValueFile = loaded.values;
  // Quarterly data: the price or rent area of each postal code area.
  let zones: ZoneFile | null = null;
  const lookup = createAreaLookup(index);
  const position = new Map(index.codes.map((code, i) => [code, i]));
  const ids = index.codes.map(Number);
  const classes = () => {
    const kind = mapMetric(selection.metric).kind;
    return zones
      ? classifyZones(kind, values.v, values.s, zones.z)
      : classifyFor(kind, values.v, values.s);
  };
  const colours = () => colouring(classes(), ids);
  const timing = { lastApplyMs: 0 };

  let shown: Area | null = null;
  const details = createDetailsPanel(() => {
    shown = null;
    areaMap.select(null);
    details.hide();
  });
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
  });

  /** The single path for choosing an area, by a tap on the map or from search. */
  function selectArea(
    code: string | null,
    { fit }: { fit?: [number, number, number, number] | null } = {},
  ): void {
    // Feature ids are the numeric postal codes.
    areaMap.select(code === null ? null : Number(code));
    const area = code === null ? undefined : lookup(code);
    if (code === null) {
      shown = null;
      details.hide();
    } else if (area) {
      shown = area;
      details.show(area, valueOf(area));
    } else {
      shown = null;
      details.showUnknown(code);
    }
    if (fit) areaMap.fitArea(fit);
  }

  const searchRoot = document.getElementById('search');
  const searchPath = manifest.search;
  if (searchRoot && searchPath) {
    createSearchBox({
      root: searchRoot,
      index,
      load: () => loadSearchData(searchPath, index.codes.length),
      onChoose: (code, bbox) => selectArea(code, { fit: bbox }),
    });
  }

  const fold = createFold();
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
  const controls = createControls(manifest, (change) => {
    void apply(change);
  });

  /** The single path for every selection change: load, classify, recolour, legend, details. */
  async function apply(change: SelectionChange): Promise<void> {
    const next = changeSelection(manifest, selection, change);
    const path = next && pathOf(next);
    if (!next || !path) {
      controls.render(selection);
      return;
    }
    const seq = ++applySeq;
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
    if (shown) details.update(shown, valueOf(shown));
    live.textContent = selectionTitle(selection, isPreliminary(manifest, selection));
    timing.lastApplyMs = performance.now() - started;
  }

  controls.render(selection);
  showLegend();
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
