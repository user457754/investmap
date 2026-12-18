// Entry point: checks WebGL, loads the manifest and the basemap style, then the area index and the
// default metric's values, and shows the coloured map with its selectors and legend.

import './app.css';

import type { Area } from '../core/area-index.ts';
import { createAreaLookup } from '../core/area-index.ts';
import { classifyFor } from '../core/classify.ts';
import { valueFilePath, type ValueFile } from '../core/data-manifest.ts';
import { mapMetric } from '../core/map-metrics.ts';
import { changeSelection, type Selection } from '../core/selection.ts';
import { LANG, t } from '../i18n/index.ts';
import { legendModel, selectionTitle, valueRow } from '../map/legend.ts';
import { colouring } from '../map/style.ts';
import { createControls, renderLegend } from './controls.ts';
import { loadAreaIndex, loadManifest, loadValues, prefetchValues, tilesUrl } from './data.ts';
import { createDetailsPanel } from './details.ts';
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

async function start(): Promise<void> {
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
  const pathOf = (s: Selection) => valueFilePath(manifest, s.metric, s.dwellingType, s.year);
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
  const lookup = createAreaLookup(index);
  const position = new Map(index.codes.map((code, i) => [code, i]));
  const ids = index.codes.map(Number);
  const classes = () => classifyFor(mapMetric(selection.metric).kind, values.v, values.s);
  const colours = () => colouring(classes(), ids);
  const timing = { lastApplyMs: 0 };

  let shown: Area | null = null;
  const details = createDetailsPanel(() => {
    shown = null;
    areaMap.select(null);
    details.hide();
  });
  const valueOf = (area: Area): [string, string] => {
    const i = position.get(area.code);
    const unit = mapMetric(selection.metric).unit;
    return valueRow(
      selection,
      unit,
      i === undefined ? null : values.v[i],
      i === undefined ? undefined : values.s[i],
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

  function showLegend(): void {
    const metric = mapMetric(selection.metric);
    renderLegend(
      legendModel(selection, metric.unit, metric.source, classes(), metric.derived === true),
    );
  }

  let applySeq = 0;
  const controls = createControls(manifest, (change) => {
    void apply(change);
  });

  /** The single path for every selection change: load, classify, recolour, legend, details. */
  async function apply(change: Partial<Selection>): Promise<void> {
    const next = changeSelection(manifest, selection, change);
    const path = next && pathOf(next);
    if (!next || !path) {
      controls.render(selection);
      return;
    }
    const seq = ++applySeq;
    let file: ValueFile;
    try {
      file = await loadValues(path, index.codes.length);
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
    controls.showError(false);
    controls.render(selection);
    areaMap.recolour(colours());
    showLegend();
    if (shown) details.update(shown, valueOf(shown));
    live.textContent = selectionTitle(selection);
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
