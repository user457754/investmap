// The two area levels as the app reads them: each one's manifest, statistics and areas. A level's
// index is loaded when its tab is first opened, and for municipalities also their code; a failed
// load is retried next time.

import type { AreaIndex } from '../core/area-index.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import type { Level } from '../core/level.ts';
import { MAP_METRICS, useMetrics, type MapMetric } from '../core/map-metrics.ts';
import { countMunicipalities } from '../i18n/index.ts';
import { loadAreaIndex, once } from './data.ts';

export interface LevelSource {
  level: Level;
  /** The data manifest at this level: its statistics, index and tiles. */
  view: DataManifest;
  metrics: readonly MapMetric[];
  /** The level's areas; loaded once. */
  index(): Promise<AreaIndex>;
}

/** Makes a level's statistics and texts the shown ones. */
export function enter({ level, metrics }: LevelSource): void {
  useMetrics(metrics);
  countMunicipalities(level === 'kunta');
}

export function createLevels(manifest: DataManifest): Record<Level, () => Promise<LevelSource>> {
  const pno: LevelSource = {
    level: 'pno',
    view: manifest,
    metrics: MAP_METRICS,
    index: once(() => loadAreaIndex(manifest)),
  };
  return {
    pno: () => Promise.resolve(pno),
    kunta: once(async () => (await import('../kunta/level.ts')).kuntaSource(manifest)),
  };
}
