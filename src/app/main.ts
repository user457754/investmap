// Entry point: checks WebGL, loads the manifest and the basemap style, then the area index and the
// values of the view in the link (or the default view), and shows the coloured map with its
// selectors and legend. The view is kept in the URL hash from then on.

import './app.css';

import type { Area, AreaIndex } from '../core/area-index.ts';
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
  choiceText,
  defaultChoice,
  groupOf,
  isConditions,
  sortChoices,
  type StatChoice,
} from '../core/filters.ts';
import {
  parseLink,
  type RawLinkState,
  resolveChoices,
  resolveLayers,
  resolveView,
  serialiseLink,
} from '../core/link-state.ts';
import type { Level } from '../core/level.ts';
import { mapMetric, type MetricGroup } from '../core/map-metrics.ts';
import { isPreliminary, type Selection } from '../core/selection.ts';
import { LANG, t } from '../i18n/index.ts';
import { legendModel, valueRows, type LegendModel } from '../map/legend.ts';
import { colouring, type Colouring } from '../map/style.ts';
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
import { createLevelSwitch } from './level-switch.ts';
import { createTableSwitch } from './table-switch.ts';
import type { KuntaLevel, LevelState } from '../kunta/level.ts';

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
  // here, so its first frame is already coloured. The first ticked statistic (or the default one
  // when none is ticked) is the one the table, the area panel's value and value mode show.
  const link = parseLink(location.hash);
  // The shown level's manifest: the root manifest's metrics, index and tiles, or the Kunta level's.
  let levelManifest = manifest;
  let level: Level = 'pno';
  let fallback = defaultChoice(levelManifest);
  const primaryOf = (list: readonly StatChoice[]) => list[0] ?? fallback;
  let choices: StatChoice[] = resolveChoices(link, manifest);
  let selection: Selection = primaryOf(choices).selection;
  const pathOf = (s: Selection) => valueFilePath(levelManifest, s);
  const firstPath = pathOf(selection) ?? '';
  const firstZones = seriesFiles(levelManifest, selection)?.zones;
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
  let index: AreaIndex = loaded.index;
  let values: ValueFile = loaded.values;
  // Quarterly data: the price or rent area of each postal code area.
  let zones: ZoneFile | null = loaded.zones;
  let lookup = createAreaLookup(index);
  let position = new Map(index.codes.map((code, i) => [code, i]));
  // Feature ids are the codes as numbers.
  let ids = index.codes.map(Number);
  let pick: LevelState['pick'];
  const classes = () => {
    const kind = mapMetric(selection.metric).kind;
    return zones
      ? classifyZones(kind, values.v, values.s, zones.z)
      : classifyFor(kind, values.v, values.s);
  };
  /** No statistic ticked: only the outlines. */
  const NONE: Colouring = { colour: 'transparent', noData: false };
  const colours = () => (choices.length > 0 ? colouring(classes(), ids) : NONE);
  /** A statistic's values, and for quarterly data the price or rent area of each area. */
  interface Data {
    values: ValueFile;
    zones: ZoneFile | null;
  }
  const loadData = async (s: Selection): Promise<Data> => {
    const zonesPath = seriesFiles(levelManifest, s)?.zones;
    const [v, z] = await Promise.all([
      loadValues(pathOf(s) ?? '', index.codes.length),
      zonesPath ? loadZones(zonesPath, index.codes.length) : null,
    ]);
    return { values: v, zones: z };
  };
  /** The loaded values of each ticked statistic; one that failed to load is missing. */
  let data = new Map<MetricGroup, Data>();
  type ConditionsModule = typeof import('../conditions/conditions.ts');
  type Conditions = ReturnType<ConditionsModule['createConditions']>;
  let conditionsCode: Promise<Conditions> | undefined;
  /** The conditions on the map while conditions mode is on, else null. */
  let conditions: Conditions | null = null;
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
  const viewOf = (area: Area): PanelView => {
    const i = position.get(area.code);
    const rows = conditions && i !== undefined ? conditions.rows(i) : valueOf(area);
    return { area, rows, selection };
  };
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
            preliminary: isPreliminary(levelManifest, selection),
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
    written = `#${serialiseLink({ choices, code, view, table: table.isOpen(), layers: layers.distances(), level })}`;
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
    // Feature ids are the numeric codes.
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
      onChoose: (code, bbox, file) => {
        // At the Kunta level, the municipality of the postal code.
        if (pick) [code, bbox] = pick(code, file?.bbox);
        selectArea(code, {
          fit: bbox,
          focus: true,
          opener: document.getElementById('search-input'),
        });
      },
    });
  }

  // The table view of all areas, loaded on first use. It follows the selection and selects areas
  // through `selectArea`, without moving the map.
  const table = createTableSwitch({
    map: container,
    onMapShown: () => areaMap.map.resize(),
    state: () => ({
      index,
      manifest: levelManifest,
      selection,
      values,
      zones,
      preliminary: isPreliminary(levelManifest, selection),
    }),
    selected: () => shown?.code ?? null,
    onSelect: (code) => selectArea(code),
    onToggle: () => writeLink(),
    foldControls: () => fold.close(),
    onRendered: (ms) => {
      timing.lastTableMs = ms;
    },
  });
  // The distance layers (shops, schools, daycares, stations, stops), each loaded when first turned on or opened from a link.
  // A layer turned on or off, or a new distance, can switch between value and conditions mode.
  const layers = createDistanceSwitches({
    manifest,
    map: areaMap.map,
    ready: areaMap.ready,
    setClickFilter: (filter) => areaMap.setClickFilter(filter),
    onChange: () => {
      void redraw();
      writeLink();
    },
    foldControls: () => fold.close(),
  });

  /** The legend of value mode: the classes of the first statistic. */
  function valueLegend(): LegendModel {
    const metric = mapMetric(selection.metric);
    const frequency = periodFrequency(selection.period) ?? 'year';
    return legendModel(selection, metric.unit, metric.sources[frequency] ?? '', classes(), {
      // Quarterly price change is published, not derived.
      derived: metric.derived === true && frequency === 'year',
      preliminary: isPreliminary(levelManifest, selection),
      ...(metric.note ? { note: t(metric.note) } : {}),
    });
  }

  /**
   * Draws the map for the ticked statistics and the distance layers: the value colours, only the
   * outlines, or the conditions (loaded on first use); then the legend and the ranges.
   */
  let drawSeq = 0;
  let announced = '';
  async function redraw(): Promise<void> {
    const seq = ++drawSeq;
    // A layer opened from a link reports its distance before the map's style has loaded; the
    // map can only be drawn on after that, and a later draw replaces this one.
    await areaMap.ready;
    if (seq !== drawSeq) return;
    const started = performance.now();
    const distances = layers.distances();
    let model: LegendModel | null = null;
    if (isConditions(choices, Object.keys(distances).length)) {
      conditionsCode ??= Promise.all([
        import('../conditions/conditions.ts'),
        import('../conditions/outline.ts'),
      ]).then(([{ createConditions }, { createOutline }]) => {
        const { map } = areaMap;
        const zoneOutline = createOutline(map);
        return createConditions({ map, manifest: levelManifest, ids, level, zoneOutline });
      });
      const code = await conditionsCode;
      if (seq !== drawSeq) return;
      conditions = code;
      const result = code.render(choices, data, distances);
      layers.setCount(result.count);
      model = result.legend;
    } else {
      conditions?.clear();
      conditions = null;
      layers.setCount(null);
      areaMap.recolour(colours());
      if (choices.length > 0) model = valueLegend();
    }
    renderLegend(model);
    fold.render(model);
    if (shown) details.update(viewOf(shown));
    // Announced when it changes, so a redraw does not repeat it over another announcement.
    const title = model?.title ?? t('controls.none');
    if (title !== announced) live.textContent = announced = title;
    timing.lastApplyMs = performance.now() - started;
    void drawRanges();
  }

  type RangeModule = typeof import('../filters/range.ts');
  let rangeCode: Promise<RangeModule> | undefined;
  /** The ranges, and the controls' changes of the ticked statistics, loaded when first needed. */
  const rangeModule = () => (rangeCode ??= import('../filters/range.ts'));
  /** Each ticked statistic's range, drawn by its own code. */
  async function drawRanges(): Promise<void> {
    if (choices.length === 0) return;
    (await rangeModule()).drawRanges(choices, data, controls.rangeHost, setLimits, writeLink);
  }

  /** A range moved: the map and the panel follow at once; the link when the handle is let go. */
  let frame = 0;
  function setLimits(group: MetricGroup, min?: number, max?: number): void {
    const limited = (c: StatChoice): StatChoice =>
      groupOf(c) === group ? { selection: c.selection, min, max } : c;
    choices = choices.map(limited);
    chosen = chosen.map(limited);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => void redraw());
  }

  let applySeq = 0;
  // The latest choices, which may still be loading: a quick second change builds on them.
  let chosen: StatChoice[] = choices;
  const controls = createControls(manifest, {
    async onTick(group, on) {
      const { firstChoice } = await rangeModule();
      const rest = chosen.filter((c) => groupOf(c) !== group);
      const added = on ? firstChoice(levelManifest, group) : null;
      await update(added ? [...rest, added] : rest);
    },
    async onChange(group, change) {
      const { changeChoice } = await rangeModule();
      await update(
        chosen.map((c) =>
          groupOf(c) === group ? (changeChoice(levelManifest, c, change) ?? c) : c,
        ),
      );
    },
  });

  // The area level, postal code areas or municipalities. The Kunta level's code and data load
  // when it is first chosen.
  const rootIndex = index;
  async function changeLevel(next: Level, kunta: KuntaLevel | null): Promise<void> {
    const code = await import('../kunta/level.ts');
    await areaMap.ready;
    level = next;
    // The new level's statistics are the only ones known from here on, so until its values are
    // loaded nothing is shown: a link written or a redraw meanwhile must not name the old ones.
    const from = chosen;
    choices = chosen = [];
    data = new Map();
    ({
      view: levelManifest,
      index,
      lookup,
      position,
      ids,
      pick,
    } = code.levelState(kunta, manifest, rootIndex));
    fallback = defaultChoice(levelManifest);
    code.showLevel(areaMap.map, level, tilesUrl(levelManifest), manifest.areaVintage);
    areaMap.setLevel(level);
    // The conditions are made again for the level's areas.
    conditions?.clear();
    conditions = null;
    conditionsCode = undefined;
    selectArea(null);
    controls.setManifest(levelManifest);
    code.addHelp();
    await update(await code.nextChoices(from, levelManifest, loadData));
  }
  const levelSwitch = createLevelSwitch({
    manifest,
    onChange: changeLevel,
    announce: (text) => (live.textContent = text),
  });

  /**
   * The single path for every change of the ticked statistics: load their values, then redraw,
   * and update the area panel, the table and the link.
   */
  async function update(next: StatChoice[]): Promise<void> {
    next = sortChoices(next);
    const seq = ++applySeq;
    chosen = next;
    const main = primaryOf(next);
    const [mainData, ...rest] = await Promise.all(
      [main, ...next].map((c) => loadData(c.selection).catch(() => null)),
    );
    if (seq !== applySeq) return; // a later choice won
    if (!mainData) {
      chosen = choices;
      controls.render(choices);
      controls.showError(groupOf(main), true);
      return;
    }
    choices = next;
    selection = main.selection;
    values = mainData.values;
    zones = mainData.zones;
    data = new Map();
    next.forEach((c, k) => {
      const d = rest[k];
      controls.showError(groupOf(c), !d);
      if (d) data.set(groupOf(c), d);
    });
    controls.render(choices);
    await redraw();
    table.update();
    writeLink();
  }

  /**
   * A hash changed outside this page (address bar, a link), or a link opens at the Kunta level:
   * applied like a new link, at its level first. At start-up the page's link is passed as `first`,
   * since the hash may have been rewritten meanwhile, and the map is drawn even when the statistics
   * stay the same.
   */
  async function followLink(first?: RawLinkState): Promise<void> {
    if (!first && location.hash === written) return;
    const next = first ?? parseLink(location.hash);
    await levelSwitch.set(next.level ?? 'pno');
    const target = resolveChoices(next, levelManifest);
    // The level's own key; the lookup knows the level's codes.
    const code = lookup(level === 'kunta' ? next.kunta : next.code)?.code ?? null;
    const view = resolveView(next.view);
    if (code !== (shown?.code ?? null)) selectArea(code);
    if (view) areaMap.map.jumpTo({ center: [view.lon, view.lat], zoom: view.zoom });
    if (next.table === true && !table.isOpen()) void table.open({ focus: false });
    if (next.table !== true && table.isOpen()) table.close({ focus: false });
    layers.set(resolveLayers(next.layers ?? {}, manifest));
    const text = (list: readonly StatChoice[]) => list.map(choiceText).join();
    if (first || text(target) !== text(chosen)) void update(target);
    // Rewrites an invalid or partial hash in its canonical form.
    else writeLink();
  }

  controls.render(choices);
  // A linked area is selected the way a tap selects it; a linked map view is kept as it is.
  const linkedArea = link.level ? undefined : lookup(link.code)?.code;
  if (linkedArea) selectArea(linkedArea);
  if (link.table === true) void table.open({ focus: false });
  if (link.layers !== undefined) layers.set(resolveLayers(link.layers, manifest));
  // The first draw changes the map's style, so it waits until the style has loaded. A link at the
  // Kunta level is opened there.
  void areaMap.ready.then(() => (link.level ? followLink(link) : update(choices)));
  window.addEventListener('hashchange', () => void followLink());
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
