// The Kunta level's code, loaded when the level is first chosen: it checks the manifest's Kunta
// section, loads the municipality index, checks that the municipality tiles can be loaded, and
// gives the app the level's manifest, area index and metrics, so that the value, conditions and
// legend code works at this level unchanged. It also adds the municipality layers to the map; the
// rules for the ticked statistics when the level changes are in switch.ts.

import type { Map as MapLibreMap } from 'maplibre-gl';

import { createAreaLookup, type AreaIndex, type AreaLookup } from '../core/area-index.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import type { StatChoice } from '../core/filters.ts';
import type { Level } from '../core/level.ts';
import {
  parseKuntaIndex,
  parseKuntaManifest,
  type KuntaIndex,
  type KuntaManifest,
} from '../core/kunta-manifest.ts';
import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import { MAP_METRICS, useMetrics, type MapMetric } from '../core/map-metrics.ts';
import type { StatData } from '../filters/values.ts';
import { NO_COLOURING, areaLayers, areaSource, levelLayers } from '../map/style.ts';
import { loadDataFile } from '../app/data.ts';
import { fiKunta } from '../i18n/fi-kunta.ts';
import { addMessages, t } from '../i18n/index.ts';
import { isKuntaCode, keepLimits, kuntaView, municipalityOf, switchChoices } from './switch.ts';
import { useCountTexts } from './texts.ts';

addMessages(fiKunta);

export interface KuntaLevel {
  manifest: KuntaManifest;
  index: KuntaIndex;
  /** The data manifest as the app reads it at this level: its metrics, index and tiles. */
  view: DataManifest;
  /** The municipalities as an area index: each is its own municipality. */
  areas: AreaIndex;
  metrics: readonly MapMetric[];
}

/** The zoom 4 tile over Helsinki, which every build of the municipality tiles has. */
const PROBE = '4/9/4';

/** Rejects when the municipality tiles cannot be loaded. */
async function probe(template: string): Promise<void> {
  const path = template.replace('{z}/{x}/{y}', PROBE);
  const res = await fetch(new URL(`/${path}`, location.origin));
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
}

/** Rejects when the Kunta section is not valid or the index or tiles cannot be loaded. */
export async function loadKuntaLevel(manifest: DataManifest): Promise<KuntaLevel> {
  const kunta = parseKuntaManifest(manifest.kunta);
  const [json] = await Promise.all([loadDataFile(kunta.areas), probe(kunta.tiles)]);
  const index = parseKuntaIndex(json);
  return {
    manifest: kunta,
    index,
    view: kuntaView(manifest, kunta),
    areas: { ...index, municipalities: index.names },
    metrics: KUNTA_METRICS,
  };
}

/** What the app reads at a level: its manifest, areas and their lookup, positions and ids. */
export interface LevelState {
  view: DataManifest;
  index: AreaIndex;
  lookup: AreaLookup;
  position: Map<string, number>;
  /** Feature ids: the codes as numbers. */
  ids: number[];
  /** At the Kunta level: the municipality of a postal code chosen from search, and its box. */
  pick?: (code: string, boxes?: readonly Box[]) => [string, Box | null];
}

type Box = [number, number, number, number];

/**
 * Makes `kunta`'s metrics the shown ones, or the postal code areas' with null, and returns what
 * the app reads at that level.
 */
export function levelState(
  kunta: KuntaLevel | null,
  root: DataManifest,
  rootIndex: AreaIndex,
): LevelState {
  useMetrics(kunta?.metrics ?? MAP_METRICS);
  useCountTexts(kunta !== null);
  const index = kunta?.areas ?? rootIndex;
  return {
    view: kunta?.view ?? root,
    index,
    lookup: createAreaLookup(index, kunta ? isKuntaCode : undefined),
    position: new Map(index.codes.map((c, i) => [c, i])),
    ids: index.codes.map(Number),
    ...(kunta ? { pick: (code, boxes) => municipalityOf(code, rootIndex, index, boxes) } : {}),
  };
}

/**
 * Shows the areas of `level` on the map and hides the other level's, adding the municipality
 * source and layers below the postal code areas' layers the first time. `tilesUrl` is the
 * Kunta level's absolute tile URL template.
 */
export function showLevel(map: MapLibreMap, level: Level, tilesUrl: string, vintage: number): void {
  if (level === 'kunta' && !map.getSource('kunta')) {
    map.addSource('kunta', areaSource(tilesUrl, vintage));
    const before = map.getLayer('pno-fill') ? 'pno-fill' : undefined;
    for (const layer of areaLayers(NO_COLOURING, 'kunta')) map.addLayer(layer, before);
  }
  for (const l of ['pno', 'kunta'] as const) {
    const { source, ...layers } = levelLayers(l);
    void source;
    for (const id of Object.values(layers)) {
      if (map.getLayer(id))
        map.setLayoutProperty(id, 'visibility', l === level ? 'visible' : 'none');
    }
  }
}

/**
 * The ticked statistics at the new level (see switchChoices), each limit that lies outside the
 * statistic's values there reset; `load` loads a statistic's values.
 */
export async function nextChoices(
  choices: readonly StatChoice[],
  target: DataManifest,
  load: (selection: StatChoice['selection']) => Promise<StatData>,
): Promise<StatChoice[]> {
  const moved = switchChoices(choices, target);
  const data = await Promise.all(moved.map((c) => load(c.selection).catch(() => null)));
  return moved.map((c, k) => {
    const d = data[k];
    return d ? keepLimits(c, d.values) : c;
  });
}

/**
 * The help of the Turvallisuus group: an "i" button after its name that opens a popover saying
 * what the crime rate counts. Added after the groups are built for the Kunta level.
 */
export function addHelp(): void {
  const legend = document.getElementById('g-safety-on')?.closest('legend');
  if (!legend || legend.querySelector('.help')) return;
  const pop = document.createElement('div');
  pop.id = 'help-safety';
  pop.className = 'help-pop';
  pop.popover = 'auto';
  pop.textContent = t('help.crime');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'help';
  button.textContent = 'i';
  button.setAttribute('aria-label', t('help.crimeButton'));
  button.popoverTargetElement = pop;
  legend.append(button, pop);
}
