// The Kunta level's pure rules: its view of the data manifest, its codes, and what happens to the
// colour and the conditions when the tab changes. Loaded with the Kunta level's code.

import {
  periodFrequency,
  type DataManifest,
  type DefaultSelection,
  type ValueFile,
} from '../core/data-manifest.ts';
import { layersAt, levelOffers, type LayerDistances } from '../core/distance-layers.ts';
import { latest, type StatChoice } from '../core/filters.ts';
import type { KuntaManifest } from '../core/kunta-manifest.ts';
import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import type { Level } from '../core/level.ts';
import type { MetricId } from '../core/map-metrics.ts';
import { changeSelection, type Selection } from '../core/selection.ts';
import { extent } from '../filters/values.ts';

/**
 * The view the Kunta level opens with: the latest price per m² of Kaikki, which the most
 * municipalities have, else the latest period of the first statistic with values.
 */
function kuntaDefault(kunta: KuntaManifest): DefaultSelection {
  const all = kunta.metrics.price_m2?.series['price_m2-all']?.periods.at(-1);
  if (all) return { metric: 'price_m2', dwellingType: 'all', period: all };
  for (const [metric, m] of Object.entries(kunta.metrics)) {
    for (const [id, s] of Object.entries(m.series)) {
      const period = s.periods.at(-1);
      const dwellingType = KUNTA_METRICS.find((k) => k.id === metric)?.dwellingTypes.find((d) =>
        id.endsWith(`-${d}`),
      );
      if (period)
        return { metric: metric as MetricId, dwellingType: dwellingType ?? 'all', period };
    }
  }
  return { metric: 'price_m2', dwellingType: 'all', period: '' };
}

/** The Kunta level's manifest: the root's, with the municipality metrics, index and tiles. */
export function kuntaView(root: DataManifest, kunta: KuntaManifest): DataManifest {
  return {
    ...root,
    areas: kunta.areas,
    tiles: kunta.tiles,
    metrics: kunta.metrics,
    default: kuntaDefault(kunta),
  };
}

/** A municipality code. */
export const isKuntaCode = (code: unknown): boolean =>
  typeof code === 'string' && /^\d{3}$/.test(code);

/**
 * A statistic at the new level, whose manifest is `target` and whose metrics must be the shown
 * ones. It keeps its dwelling type and frequency where offered; a dwelling type not offered becomes
 * the metric's default there (two-room flats become Kerrostalot, and back), and the period is the
 * latest. Null for a statistic without values there. The limits are kept here; see `keepLimits`.
 */
export function moveChoice(choice: StatChoice, target: DataManifest): StatChoice | null {
  // The type chosen at the other level is not restored here.
  const { metric, dwellingType, period } = choice.selection;
  if (!target.metrics[metric]) return null;
  const moved = changeSelection(target, { metric, dwellingType, period }, {});
  const frequency = moved ? periodFrequency(moved.period) : undefined;
  const selection = moved && frequency ? latest(target, moved, frequency) : null;
  return selection ? { ...choice, selection } : null;
}

/** The choice with each limit that lies outside the values of `values` reset to no limit. */
export function keepLimits(choice: StatChoice, values: ValueFile): StatChoice {
  const { lo, hi, total } = extent({ values, zones: null });
  const inside = (x: number | undefined): x is number =>
    x !== undefined && total > 0 && x >= lo && x <= hi;
  const { selection, min, max } = choice;
  return { selection, ...(inside(min) ? { min } : {}), ...(inside(max) ? { max } : {}) };
}

/** What a tab shows. */
export interface TabState {
  colour: Selection;
  conditions: readonly StatChoice[];
  layers: LayerDistances;
}

/** A tab as it was left, and what its statistics became in the other tab. */
export interface LeftTab extends TabState {
  colourBecame: Selection;
  /** By condition; null for one the other tab does not have. */
  became: readonly (StatChoice | null)[];
}

const sameStat = (a: Selection, b: Selection): boolean =>
  a.metric === b.metric && a.dwellingType === b.dwellingType && a.period === b.period;
const sameChoice = (a: StatChoice, b: StatChoice): boolean =>
  sameStat(a.selection, b.selection) && a.min === b.min && a.max === b.max;

/**
 * Changes the tab to `level`, whose manifest is `target` and whose metrics must be the shown ones.
 * What the tab has when it was left before (`left`) comes back, unless the user has changed or
 * removed what it became in the other tab `now`; everything else of `now` moves along if the tab
 * has it, with the limits that lie within its values. Gives the tab's new state, and `now` as it
 * is to be remembered. `load` gives a statistic's values, or null when they cannot be loaded.
 */
export async function switchTab(
  now: TabState,
  level: Level,
  target: DataManifest,
  left: LeftTab | null,
  load: (selection: Selection) => Promise<ValueFile | null>,
): Promise<{ state: TabState; left: LeftTab }> {
  const became = new Map<StatChoice, StatChoice | null>();
  const conditions: StatChoice[] = [];
  /** Moves a condition of the other tab here, unless this tab already has its statistic. */
  const move = async (choice: StatChoice): Promise<void> => {
    const moved = moveChoice(choice, target);
    if (!moved) return void became.set(choice, null);
    const there = conditions.find((c) => sameStat(c.selection, moved.selection));
    if (there) return void became.set(choice, there);
    const values =
      moved.min !== undefined || moved.max !== undefined ? await load(moved.selection) : null;
    const kept = values ? keepLimits(moved, values) : moved;
    conditions.push(kept);
    became.set(choice, kept);
  };

  for (const [i, own] of (left?.conditions ?? []).entries()) {
    const counterpart = left?.became[i];
    const current =
      counterpart && now.conditions.find((c) => sameStat(c.selection, counterpart.selection));
    if (!counterpart || (current && sameChoice(current, counterpart))) {
      if (conditions.some((c) => sameStat(c.selection, own.selection))) continue;
      conditions.push(own);
      if (current && !became.has(current)) became.set(current, own);
    } else if (current && !became.has(current)) await move(current);
  }
  for (const choice of now.conditions) if (!became.has(choice)) await move(choice);

  const colour =
    left && sameStat(now.colour, left.colourBecame)
      ? left.colour
      : (moveChoice({ selection: now.colour }, target)?.selection ??
        left?.colour ??
        target.default);
  const other: Level = level === 'kunta' ? 'pno' : 'kunta';
  const parked = Object.entries(left?.layers ?? {}).filter(([id]) => !levelOffers(other, id));
  return {
    state: {
      colour,
      conditions,
      layers: { ...Object.fromEntries(parked), ...layersAt(now.layers, level) },
    },
    left: {
      ...now,
      colourBecame: colour,
      became: now.conditions.map((c) => became.get(c) ?? null),
    },
  };
}
