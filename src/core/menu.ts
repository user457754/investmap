// The menus of statistics and distance layers: their headings, in the order of an investor's
// questions, and what is under each. Both menus use it, so that a statistic is found in the same
// place for the colour and for a condition. Pure, so it can be tested without a DOM.

import type { DataManifest } from './data-manifest.ts';
import { LAYER_IDS, TRANSIT_IDS, levelOffers, type LayerId } from './distance-layers.ts';
import type { Level } from './level.ts';
import { mapMetric, type MetricGroup, type MetricId } from './map-metrics.ts';
import { availableMetrics } from './selection.ts';

export const HEADINGS = ['prices', 'demand', 'housing', 'services', 'transit', 'safety'] as const;
export type Heading = (typeof HEADINGS)[number];

/** The statistic groups under each heading, in order. */
const GROUPS: Readonly<Record<Heading, readonly MetricGroup[]>> = {
  prices: ['prices', 'rents'],
  demand: ['population', 'migration', 'income', 'jobs', 'households'],
  housing: ['dwellings', 'buildings', 'supply'],
  services: [],
  transit: [],
  safety: ['safety'],
};

const isTransit = (id: LayerId): boolean => TRANSIT_IDS.some((t) => t === id);

export interface MenuSection {
  heading: Heading;
  metrics: MetricId[];
  layers: LayerId[];
}

/** The menu of the colour: the shown level's statistics, without empty headings. */
export function colourMenu(manifest: DataManifest): MenuSection[] {
  const metrics = availableMetrics(manifest);
  return HEADINGS.map((heading) => ({
    heading,
    metrics: GROUPS[heading].flatMap((g) => metrics.filter((m) => mapMetric(m).group === g)),
    layers: [],
  })).filter((s) => s.metrics.length > 0);
}

/** The menu of the conditions: the statistics, and the distance layers with data at the level. */
export function conditionMenu(manifest: DataManifest, level: Level): MenuSection[] {
  const own = colourMenu(manifest);
  const layers = LAYER_IDS.filter((id) => manifest[id] && levelOffers(level, id));
  return HEADINGS.map((heading) => ({
    heading,
    metrics: own.find((s) => s.heading === heading)?.metrics ?? [],
    layers:
      heading === 'services'
        ? layers.filter((id) => !isTransit(id))
        : heading === 'transit'
          ? layers.filter(isTransit)
          : [],
  })).filter((s) => s.metrics.length + s.layers.length > 0);
}
