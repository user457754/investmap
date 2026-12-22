// The Kunta level's pure rules: its view of the data manifest, its codes, and what happens to the
// ticked statistics when the level changes. Loaded with the Kunta level's code.

import {
  periodFrequency,
  type DataManifest,
  type DefaultSelection,
  type ValueFile,
} from '../core/data-manifest.ts';
import type { AreaIndex } from '../core/area-index.ts';
import { latest, type StatChoice } from '../core/filters.ts';
import type { KuntaManifest } from '../core/kunta-manifest.ts';
import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import type { MetricId } from '../core/map-metrics.ts';
import { changeSelection } from '../core/selection.ts';
import { extent } from '../filters/values.ts';

/**
 * The view the Kunta level opens with: the latest price per m² of Kerrostalot, else the latest
 * period of the first statistic with values.
 */
function kuntaDefault(kunta: KuntaManifest): DefaultSelection {
  const flats = kunta.metrics.price_m2?.series['price_m2-flats']?.periods.at(-1);
  if (flats) return { metric: 'price_m2', dwellingType: 'flats', period: flats };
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
  return { metric: 'price_m2', dwellingType: 'flats', period: '' };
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
 * The ticked statistics at the new level, whose manifest is `target` and whose metrics must be
 * the shown ones. Each statistic with values there stays, with its dwelling type and frequency
 * where offered; a dwelling type not offered becomes the metric's default there (two-room flats
 * become Kerrostalot, and back), and the period is the latest. Statistics without values at the
 * new level are left out. The limits are kept here; see `keepLimits`.
 */
export function switchChoices(choices: readonly StatChoice[], target: DataManifest): StatChoice[] {
  return choices.flatMap((c) => {
    if (!target.metrics[c.selection.metric]) return [];
    // The type chosen at the other level is not restored here.
    const { metric, dwellingType, period } = c.selection;
    const moved = changeSelection(target, { metric, dwellingType, period }, {});
    const frequency = moved ? periodFrequency(moved.period) : undefined;
    const selection = moved && frequency ? latest(target, moved, frequency) : null;
    return selection ? [{ ...c, selection }] : [];
  });
}

/** The choice with each limit that lies outside the values of `values` reset to no limit. */
export function keepLimits(choice: StatChoice, values: ValueFile): StatChoice {
  const { lo, hi, total } = extent({ values, zones: null });
  const inside = (x: number | undefined): x is number =>
    x !== undefined && total > 0 && x >= lo && x <= hi;
  const { selection, min, max } = choice;
  return { selection, ...(inside(min) ? { min } : {}), ...(inside(max) ? { max } : {}) };
}

type Box = [number, number, number, number];

/**
 * The municipality of postal code `code`, and its bounding box: the union of the boxes of its
 * postal code areas (`boxes` in postal index order), which make up the municipality. Null without
 * boxes; the postal code itself when it has no municipality in `kunta`.
 */
export function municipalityOf(
  code: string,
  postal: AreaIndex,
  kunta: AreaIndex,
  boxes?: readonly Box[],
): [string, Box | null] {
  const name = postal.municipalities[postal.codes.indexOf(code)];
  const j = name === undefined ? -1 : kunta.names.indexOf(name);
  if (j < 0) return [code, null];
  let box: Box | null = null;
  postal.municipalities.forEach((m, i) => {
    const b = boxes?.[i];
    if (m !== name || !b) return;
    box = box
      ? [
          Math.min(box[0], b[0]),
          Math.min(box[1], b[1]),
          Math.max(box[2], b[2]),
          Math.max(box[3], b[3]),
        ]
      : [...b];
  });
  return [kunta.codes[j] ?? code, box];
}
