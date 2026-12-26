// Entry point: checks WebGL, loads the manifest and the basemap style, then the areas and the
// statistic of the view in the link (or the default view), and shows the coloured map with its
// panel. The statistic that colours the map and the conditions are held here, and every change of
// them goes through this module. The view is kept in the URL hash from then on.

import './app.css';

import { createAreaLookup, type Area, type AreaIndex } from '../core/area-index.ts';
import { classifyFor, classifyZones } from '../core/classify.ts';
import { kuntaTiles, periodFrequency, valueFilePath } from '../core/data-manifest.ts';
import {
  distanceLayer,
  layerSteps,
  offeredKm,
  type LayerDistances,
} from '../core/distance-layers.ts';
import { statKey, type StatChoice } from '../core/filters.ts';
import type { Level } from '../core/level.ts';
import {
  linkLevel,
  parseLink,
  resolveLayers,
  resolveStats,
  resolveView,
  serialiseLink,
  type RawLinkState,
} from '../core/link-state.ts';
import { isMetricId, mapMetric } from '../core/map-metrics.ts';
import {
  changeSelection,
  isPreliminary,
  type Selection,
  type SelectionChange,
} from '../core/selection.ts';
import type { ConditionsView, ViewState } from '../conditions/conditions-view.ts';
import type { LeftTab } from '../kunta/switch.ts';
import { LANG, t, type MessageId } from '../i18n/index.ts';
import {
  legendModel,
  selectionTitle,
  sourceLine,
  valueRows,
  type LegendModel,
} from '../map/legend.ts';
import { areaSource, colouring } from '../map/style.ts';
import { postalSource } from '../search/sources.ts';
import { createControls, renderLegend } from './controls.ts';
import {
  loadManifest,
  loadStat,
  loadValues,
  prefetchValues,
  probeTiles,
  tilesUrl,
  type StatFiles,
  once,
} from './data.ts';
import { createDetailsPanel, type PanelView } from './details.ts';
import { byId } from './dom.ts';
import { createFold } from './fold.ts';
import { createInfo, type Source } from './info.ts';
import { createLevels, enter, type LevelSource } from './levels.ts';
import { createMap, loadBasemapStyle } from './map.ts';
import { createSearchBox, loadSearchData } from './search-box.ts';
import { createTableSwitch } from './table-switch.ts';
import { createTabs } from './tabs.ts';

function hasWebgl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** A level that is ready to be shown: its source and its areas. */
interface Ready {
  source: LevelSource;
  index: AreaIndex;
}

/** The statistics in use at the shown level. */
interface State {
  /** The statistic that colours the map; its values are loaded. */
  colour: Selection;
  /** The statistic conditions, in the order they were added. */
  conditions: StatChoice[];
  /** The distance conditions. */
  layers: LayerDistances;
}

async function start(): Promise<void> {
  document.documentElement.lang = LANG;
  document.title = t('page.title');
  const container = byId('map');
  const status = byId('status');
  const live = byId('announce');
  container.setAttribute('aria-label', t('map.label'));
  status.textContent = t('map.loading');
  // The info button and the folding work on every error below too.
  let sources: () => Source[] = () => [];
  createInfo(() => sources());
  let collapseDetails = (): void => undefined;
  const fold = createFold({ onOpen: () => collapseDetails() });

  if (!hasWebgl()) {
    container.hidden = true;
    status.textContent = t('map.noWebgl');
    return;
  }

  const link = parseLink(location.hash);
  // The municipalities' code is on its way while the manifest loads.
  if (linkLevel(link, 'kunta') === 'kunta') {
    import('../kunta/level.ts').catch(() => undefined);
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
  const levels = createLevels(manifest);
  const kunta = kuntaTiles(manifest);
  const levelOf = (raw: RawLinkState): Level => (kunta ? linkLevel(raw, 'kunta') : 'pno');

  /**
   * Loads what the page opens with at `level`. The link is read before any value file is requested,
   * so that the first one is the linked view's, in parallel with the areas; the map is created only
   * when both are here, so its first frame is already coloured.
   */
  async function openAt(
    level: Level,
  ): Promise<(Ready & { state: State; first: StatFiles }) | null> {
    try {
      const source = await levels[level]();
      enter(source);
      const stats = resolveStats(link, source.view);
      prefetchValues(valueFilePath(source.view, stats.colour) ?? '');
      const [index] = await Promise.all([
        source.index(),
        level === 'kunta' ? probeTiles(source.view) : null,
      ]);
      const first = await loadStat(source.view, stats.colour, index.codes.length);
      const layers = resolveLayers(link.layers ?? {}, manifest, level);
      return { source, index, state: { ...stats, layers }, first };
    } catch {
      return null;
    }
  }
  const wantedLevel = levelOf(link);
  let failedLevel: Level | null = null;
  let opened = await openAt(wantedLevel);
  if (!opened && kunta) {
    failedLevel = wantedLevel;
    opened = await openAt(wantedLevel === 'kunta' ? 'pno' : 'kunta');
  }
  if (!opened) {
    status.textContent = t('map.dataError');
    return;
  }

  // The shown level and what follows from it.
  let { source, index } = opened;
  let state: State = opened.state;
  let lookup = createAreaLookup(index);
  let position = new Map<string, number>();
  // Feature ids are the codes as numbers.
  let ids: number[] = [];
  /** The loaded values by `statKey`, of the colour and the conditions. */
  let data = new Map<string, StatFiles>();
  /** The conditions whose values could not be loaded, and those being loaded. */
  const failed = new Set<string>();
  const pending = new Set<string>();
  /** The colour last chosen, which may still be loading: a quick second change builds on it. */
  let wanted = state.colour;
  /** Each tab as it was left, for when it is opened again. */
  const left: Partial<Record<Level, LeftTab>> = {};
  /** A change of level is being made: nothing of the old one is drawn or written meanwhile. */
  let switching = false;
  function setSwitching(on: boolean): void {
    switching = on;
    // The controls name statistics of the level that is being left.
    byId('tabpanel').inert = on;
  }

  function setAreas(ready: Ready, isCode?: (code: unknown) => boolean): void {
    ({ source, index } = ready);
    lookup = createAreaLookup(index, isCode);
    position = new Map(index.codes.map((code, i) => [code, i]));
    ids = index.codes.map(Number);
  }
  const kuntaCode = async () => (await import('../kunta/level.ts')).isKuntaCode;
  setAreas(opened, opened.source.level === 'kunta' ? await kuntaCode() : undefined);
  data.set(statKey(state.colour), opened.first);

  /** The values of the statistic on the map. */
  const shownData = (): StatFiles => data.get(statKey(state.colour)) as StatFiles;
  const classes = () => {
    const { values, zones } = shownData();
    const { kind } = mapMetric(state.colour.metric);
    return zones
      ? classifyZones(kind, values.v, values.s, zones.z)
      : classifyFor(kind, values.v, values.s);
  };
  const timing = { lastApplyMs: 0, lastTableMs: 0 };

  let shown: Area | null = null;
  /** The conditions' code, once it is loaded. */
  let conditions: ConditionsView | null = null;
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
  collapseDetails = () => details.collapse();
  /** The value on the map, then each condition with an effect. */
  const viewOf = (area: Area): PanelView => {
    const { colour } = state;
    const i = position.get(area.code) ?? -1;
    const metric = mapMetric(colour.metric);
    const { values, zones } = shownData();
    const value = valueRows(
      colour,
      metric.unit,
      values.v[i] ?? null,
      values.s[i],
      zones
        ? {
            area: {
              kind: metric.group === 'rents' ? 'rent' : 'price',
              name: zones.areas[zones.z[i] ?? -1]?.name ?? null,
            },
            preliminary: isPreliminary(source.view, colour),
          }
        : undefined,
    );
    return {
      area,
      rows: [...value, ...(i < 0 ? [] : (conditions?.rows(i) ?? []))],
      selection: colour,
    };
  };

  const areaMap = createMap({
    container,
    basemap,
    sources: {
      pno: areaSource(tilesUrl(manifest.tiles), manifest.areaVintage),
      ...(kunta ? { kunta: areaSource(tilesUrl(kunta), manifest.areaVintage) } : {}),
    },
    level: source.level,
    colours: colouring(classes(), ids),
    onAreaClick: (code) => {
      if (!switching) selectArea(code);
    },
    initialView: resolveView(link.view),
    onMoveEnd: () => writeLink(),
  });

  // The hash this page last wrote. `replaceState` fires no `hashchange`, and a `hashchange` to
  // this hash is not applied again.
  let written = '';
  /** Writes the shown view into the hash, replacing the history entry rather than adding one. */
  function writeLink(): void {
    if (switching) return;
    const { lng, lat } = areaMap.map.getCenter();
    written = `#${serialiseLink({
      ...state,
      level: source.level,
      code: shown?.code ?? null,
      view: { zoom: areaMap.map.getZoom(), lat, lon: lng },
      table: table.isOpen(),
    })}`;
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

  const searchPath = manifest.search;
  const search = searchPath
    ? createSearchBox({
        root: byId('search'),
        onChoose: (code, bbox) =>
          selectArea(code, { fit: bbox, focus: true, opener: byId('search-input') }),
      })
    : null;
  const names = once(async () => {
    const { codes } = await (await levels.pno()).index();
    return loadSearchData(searchPath ?? '', codes.length);
  });
  /** The search of the shown level; that of municipalities is in their code. */
  async function useSearch(): Promise<void> {
    if (!search) return;
    const { level } = source;
    if (level === 'pno') search.use(postalSource(index, names));
    else {
      const { municipalitySource } = await import('../kunta/level.ts');
      const postal = async () => (await levels.pno()).index();
      if (source.level === level) search.use(municipalitySource(index, postal, names));
    }
  }

  // The table view of all areas, loaded on first use. It follows the statistic on the map and
  // selects areas through `selectArea`, without moving the map.
  const table = createTableSwitch({
    map: container,
    onMapShown: () => areaMap.map.resize(),
    state: () => ({
      index,
      manifest: source.view,
      selection: state.colour,
      ...shownData(),
      preliminary: isPreliminary(source.view, state.colour),
    }),
    selected: () => shown?.code ?? null,
    onSelect: (code) => selectArea(code),
    onToggle: () => writeLink(),
    foldControls: () => fold.close(),
    onRendered: (ms) => {
      timing.lastTableMs = ms;
    },
  });

  const hasConditions = () => state.conditions.length + Object.keys(state.layers).length > 0;
  const conditionState = (): ViewState => ({
    ...state,
    manifest: source.view,
    level: source.level,
    ids,
    data,
    failed,
  });

  function removeLayer(id: string): void {
    state.layers = Object.fromEntries(Object.entries(state.layers).filter(([key]) => key !== id));
  }

  const conditionError = byId('cond-error');
  function showConditionError(message: MessageId | null): void {
    conditionError.textContent = message === null ? '' : t(message);
    conditionError.hidden = message === null;
  }

  /** Loads the conditions' code; null, with an error note, when it cannot be loaded. */
  const conditionsCode = once(async () => {
    const { createConditionsView, newCondition } = await import('../conditions/conditions-view.ts');
    await areaMap.ready;
    conditions = createConditionsView({
      map: areaMap.map,
      ready: areaMap.ready,
      manifest,
      list: byId('cond-list'),
      menu: byId<HTMLSelectElement>('cond-add'),
      setClickFilter: (filter) => areaMap.setClickFilter(filter),
      foldControls: () => fold.close(),
      onReplace: (key, next) => changeConditions((c) => (statKey(c.selection) === key ? next : c)),
      onLimits: setLimits,
      onCommit: writeLink,
      onRemove(key) {
        showConditionError(null);
        removeLayer(key);
        changeConditions((c) => (statKey(c.selection) === key ? null : c));
      },
      onOpen(key) {
        if (failed.delete(key)) loadConditions();
      },
      onDistance(id, km) {
        state.layers = { ...state.layers, [id]: km };
        changed();
      },
      onFail(id) {
        removeLayer(id);
        showConditionError(`${id}.loadError` as MessageId);
        changed();
      },
    });
    return { view: conditions, newCondition };
  });
  const loadCode = () =>
    conditionsCode().catch(() => {
      showConditionError('conditions.loadError');
      return null;
    });

  /** Shows the conditions in the panel, with their code when there are any. */
  function listConditions(): void {
    byId('cond-empty').hidden = hasConditions();
    if (conditions) conditions.list(conditionState());
    else if (hasConditions()) {
      void loadCode().then((code) => {
        if (code && !switching) code.view.list(conditionState());
      });
    }
  }

  /** Loads the values of the conditions that lack them; each is drawn once its values are here. */
  function loadConditions(): void {
    for (const { selection } of state.conditions) {
      const key = statKey(selection);
      if (data.has(key) || failed.has(key) || pending.has(key)) continue;
      pending.add(key);
      const { level, view } = source;
      const into = data;
      loadStat(view, selection, index.codes.length)
        .then(
          (d) => void into.set(key, d),
          () => {
            if (data === into) failed.add(key);
          },
        )
        .finally(() => {
          if (data !== into || source.level !== level) return;
          pending.delete(key);
          listConditions();
          void redraw();
        });
    }
  }

  /** Changes the conditions and shows it at once in the panel, on the map and in the link. */
  function changed(): void {
    if (switching) return;
    loadConditions();
    listConditions();
    void redraw();
    writeLink();
  }

  /** Changes each statistic condition with `change`, or removes it where that gives null. */
  function changeConditions(change: (c: StatChoice) => StatChoice | null): void {
    state.conditions = state.conditions.flatMap((c) => change(c) ?? []);
    changed();
  }

  /** A range moved: the map and the panel follow at once; the link when the handle is let go. */
  let frame = 0;
  function setLimits(key: string, min: number | undefined, max: number | undefined): void {
    state.conditions = state.conditions.map((c) =>
      statKey(c.selection) === key
        ? {
            selection: c.selection,
            ...(min === undefined ? {} : { min }),
            ...(max === undefined ? {} : { max }),
          }
        : c,
    );
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (switching) return;
      listConditions();
      void redraw();
    });
  }

  /** Adds the condition chosen from the menu, opens it and moves the focus to it. */
  async function addCondition(id: string): Promise<void> {
    showConditionError(null);
    const code = await loadCode();
    if (!code || switching) return;
    let key = id;
    const layer = distanceLayer(id);
    if (layer) {
      const km = offeredKm(layerSteps(layer, manifest[layer.id]), layer.defaultKm);
      state.layers = { ...state.layers, [id]: km };
    } else if (isMetricId(id)) {
      const added = code.newCondition(source.view, id, state.colour, state.conditions);
      if (!added) return;
      state.conditions = [...state.conditions, added];
      key = statKey(added.selection);
    } else return;
    changed();
    code.view.open(key, { focus: true });
  }

  const controls = createControls({
    onColour: (change) => void changeColour(change),
    onAdd: (id) => void addCondition(id),
  });

  let colourSeq = 0;
  /** Another statistic for the map: shown once its values are here, else the old one stays. */
  async function changeColour(change: SelectionChange): Promise<void> {
    if (switching) return;
    const next = changeSelection(source.view, wanted, { ...change, period: undefined });
    // Always the latest period.
    const latest =
      next &&
      changeSelection(source.view, next, {
        frequency: periodFrequency(next.period),
      });
    if (!latest) return;
    const seq = ++colourSeq;
    wanted = latest;
    controls.showError(false);
    controls.render(wanted);
    const key = statKey(latest);
    const into = data;
    const loaded =
      data.get(key) ?? (await loadStat(source.view, latest, index.codes.length).catch(() => null));
    if (seq !== colourSeq || into !== data) return; // a later choice won
    if (!loaded) {
      wanted = state.colour;
      controls.render(wanted);
      controls.showError(true);
      return;
    }
    data.set(key, loaded);
    state.colour = latest;
    listConditions();
    await redraw();
    table.update();
    writeLink();
  }

  /** The legend of the statistic on the map. */
  function mapLegend(): LegendModel {
    const { colour } = state;
    const metric = mapMetric(colour.metric);
    const frequency = periodFrequency(colour.period) ?? 'year';
    return legendModel(colour, metric.unit, metric.sources[frequency] ?? '', classes(), {
      // Quarterly price change is published, not derived.
      derived: metric.derived === true && frequency === 'year',
      preliminary: isPreliminary(source.view, colour),
      ...(metric.note ? { note: t(metric.note) } : {}),
    });
  }

  /** The sources of the statistics in use, each once. */
  sources = () => {
    if (switching) return [];
    const used = [state.colour, ...state.conditions.map((c) => c.selection)];
    return [...new Map(used.map((s) => [statKey(s), s])).values()].map((s) => ({
      title: selectionTitle(s, isPreliminary(source.view, s)),
      source: sourceLine(s),
    }));
  };

  /** Draws the colours when they have changed, the conditions, and what the panel says of both. */
  let drawSeq = 0;
  let drawn: StatFiles | null = shownData();
  let announced = '';
  async function redraw(): Promise<void> {
    const seq = ++drawSeq;
    // The map can only be drawn on once its style has loaded, and a later draw replaces this one.
    await areaMap.ready;
    if (hasConditions() && !conditions) await loadCode();
    if (seq !== drawSeq || switching) return;
    const started = performance.now();
    if (drawn !== shownData()) {
      drawn = shownData();
      areaMap.recolour(colouring(classes(), ids));
    }
    const result = conditions?.draw(conditionState());
    const model = { ...mapLegend(), ...(result ? { marks: result.marks } : {}) };
    renderLegend(model);
    fold.render(model, result?.summary ?? '');
    byId('cond-count').textContent = result?.matching ?? '';
    if (shown) details.update(viewOf(shown));
    // Announced when it changes, so a redraw does not repeat it over another announcement.
    if (model.title !== announced) live.textContent = announced = model.title;
    timing.lastApplyMs = performance.now() - started;
  }

  const tabs = createTabs({ kunta: kunta !== undefined, onChoose: (level) => void openTab(level) });

  /** The panel's parts for the shown level and state, before the map is drawn. */
  function showState(): void {
    controls.setLevel(source.view, source.level);
    controls.showError(false);
    controls.render(state.colour);
    showConditionError(null);
    loadConditions();
    listConditions();
    conditions?.open(null);
  }

  // A change of level: `levelSeq` tells whether a later one has been asked for, and `commits` makes
  // them one at a time, since the shown level's statistics are the only ones known.
  let levelSeq = 0;
  let commits: Promise<unknown> = Promise.resolve();

  /**
   * Loads `level`, then shows on it the state that `make` gives, unless a later change was asked
   * for. Resolves true when it is shown. A level that cannot be loaded leaves the shown one with an
   * error note.
   */
  async function goTo(
    level: Level,
    make: (target: LevelSource, count: number) => Promise<State>,
  ): Promise<boolean> {
    const seq = ++levelSeq;
    tabs.fail(null);
    tabs.show(level, { busy: level !== source.level });
    const fail = () => {
      if (seq !== levelSeq) return;
      tabs.show(source.level);
      if (level !== source.level) tabs.fail(level);
      else controls.showError(true);
    };
    let target: Ready;
    let isCode: ((code: unknown) => boolean) | undefined;
    try {
      const next = await levels[level]();
      const [nextIndex] = await Promise.all([
        next.index(),
        level === source.level ? null : probeTiles(next.view),
      ]);
      target = { source: next, index: nextIndex };
      if (level === 'kunta') isCode = await kuntaCode();
    } catch {
      fail();
      return false;
    }
    const commit = async (): Promise<boolean> => {
      await areaMap.ready;
      if (seq !== levelSeq) return false;
      const from = source;
      setSwitching(true);
      try {
        enter(target.source);
        const count = target.index.codes.length;
        const next = await make(target.source, count);
        const values = await loadStat(target.source.view, next.colour, count);
        if (seq !== levelSeq) {
          enter(from);
          return false;
        }
        const moved = from.level !== level;
        if (moved) {
          // The selected area is one of the old level.
          areaMap.select(null);
          shown = null;
          details.hide();
          data = new Map();
          failed.clear();
          pending.clear();
        }
        colourSeq++;
        setAreas(target, isCode);
        state = next;
        wanted = next.colour;
        data.set(statKey(next.colour), values);
        if (moved) {
          areaMap.setLevel(level);
          table.markSelected(null);
          void useSearch();
        }
        return true;
      } catch {
        enter(from);
        fail();
        return false;
      } finally {
        setSwitching(false);
      }
    };
    const result = commits.then(commit);
    commits = result;
    if (!(await result)) return false;
    tabs.show(level);
    showState();
    return true;
  }

  /** A tab was chosen: what fits moves along, and what the tab had before comes back. */
  async function openTab(level: Level): Promise<void> {
    if (level === source.level) {
      // Back before the other level was shown.
      levelSeq++;
      tabs.show(level);
      return;
    }
    const shownNow = await goTo(level, async (target, count) => {
      const { switchTab } = await import('../kunta/level.ts');
      const load = (s: Selection) =>
        loadValues(valueFilePath(target.view, s) ?? '', count).catch(() => null);
      const now = { ...state, colour: wanted };
      const from = source.level;
      const result = await switchTab(now, level, target.view, left[level] ?? null, load);
      left[from] = result.left;
      const layers = resolveLayers(result.state.layers, manifest, level);
      return { ...result.state, conditions: [...result.state.conditions], layers };
    });
    if (!shownNow) return;
    await redraw();
    live.textContent = t('level.now', { level: t(`level.${level}`) });
    table.update();
    writeLink();
  }

  /** A hash changed outside this page (address bar, a link): applied like a new link. */
  async function followLink(): Promise<void> {
    if (location.hash === written) return;
    const next = parseLink(location.hash);
    const done = await goTo(levelOf(next), (target) => {
      // A link gives the whole view, so nothing of an earlier tab comes back.
      delete left.kunta;
      delete left.pno;
      const layers = resolveLayers(next.layers ?? {}, manifest, target.level);
      return Promise.resolve({ ...resolveStats(next, target.view), layers });
    });
    if (!done) {
      writeLink();
      return;
    }
    const code = linkedArea(next);
    if (code !== (shown?.code ?? null)) selectArea(code);
    const view = resolveView(next.view);
    if (view) areaMap.map.jumpTo({ center: [view.lon, view.lat], zoom: view.zoom });
    if (next.table === true && !table.isOpen()) void table.open({ focus: false });
    if (next.table !== true && table.isOpen()) table.close({ focus: false });
    await redraw();
    table.update();
    // Rewrites an invalid or partial hash in its canonical form.
    writeLink();
  }

  /** The area a link selects: the level's own key. */
  const linkedArea = (raw: RawLinkState): string | null =>
    lookup(source.level === 'kunta' ? raw.kunta : raw.code)?.code ?? null;

  tabs.show(source.level);
  tabs.fail(failedLevel);
  showState();
  void useSearch();
  // A linked area is selected the way a tap selects it; a linked map view is kept as it is.
  const linked = linkedArea(link);
  if (linked) selectArea(linked);
  if (link.table === true) void table.open({ focus: false });
  void redraw().then(writeLink);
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
