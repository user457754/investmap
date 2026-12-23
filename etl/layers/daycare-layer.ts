// The daycare layer: PTV daycares read nationally, filled with OpenStreetMap kindergartens that
// PTV lacks. PTV must be read: without it the run fails, rather than publishing the
// OpenStreetMap kindergartens alone. The layer's count is checked against its bounds, PTV's
// share against its own floor, and the layer's drop against the locked release.

import { checkCount } from './check.ts';
import { type Daycare, type DaycareFill, fillDaycares } from './daycare-fill.ts';
import { type DaycareSelection, readServices, selectDaycares } from './daycares.ts';
import type { Layer } from './layer.ts';
import { writePoints } from './polygons.ts';
import { pacedJson, type PtvOptions, type PtvRead, readServiceLocations } from './ptv.ts';

/** Bounds of the layer's count, OpenStreetMap kindergartens included. */
export const DAYCARE_RANGE: readonly [number, number] = [2400, 4500];
/** The fewest daycares PTV may give: fewer means its read or the selection went wrong. */
export const MIN_PTV_DAYCARES = 1600;

export interface PtvDaycares {
  read: PtvRead;
  /** Distinct services read for the channels. */
  services: number;
  selection: DaycareSelection;
}

/** The PTV steps of the run, named when one fails. */
export type PtvStep = 'service locations' | 'services';

/**
 * Reads the service locations, then their services, and selects the daycares. Any failure,
 * after the read's own retries, fails with the PTV step named.
 */
export async function readPtvDaycares(options: PtvOptions): Promise<PtvDaycares> {
  const http = pacedJson(options);
  const run = async <T>(step: PtvStep, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw new Error(`PTV daycare read failed at ${step}: ${(error as Error).message}`, {
        cause: error,
      });
    }
  };
  const read = await run('service locations', () => readServiceLocations(options));
  const services = await run('services', () => readServices(read.channels, { ...options, http }));
  return { read, services: services.size, selection: selectDaycares(read.channels, services) };
}

/** The layer's count and drop, and PTV's floor. */
export function checkDaycares(
  daycares: readonly Daycare[],
  previous: number | undefined,
): string[] {
  const problems = checkCount('daycares', daycares.length, previous, DAYCARE_RANGE);
  const fromPtv = daycares.filter((d) => d.source === 'ptv').length;
  if (fromPtv < MIN_PTV_DAYCARES) {
    problems.push(`${fromPtv} daycares from PTV; expected at least ${MIN_PTV_DAYCARES}`);
  }
  return problems;
}

/** Writes the daycares gzipped as GeoJSON points with name, source and source id. */
export function writeDaycares(
  dir: string,
  name: string,
  daycares: readonly Daycare[],
): ReturnType<typeof writePoints> {
  return writePoints(dir, name, daycares, (d) => ({
    name: d.name,
    source: d.source,
    source_id: d.sourceId,
  }));
}

/**
 * The daycare layer over a PTV read. Its places are the PTV daycares and the extract's
 * kindergartens that no PTV daycare is near; `fill()` gives the last fill's counts for the summary.
 */
export function daycareLayer(ptv: PtvDaycares): {
  layer: Layer<Daycare>;
  fill: () => DaycareFill | undefined;
} {
  let last: DaycareFill | undefined;
  const layer: Layer<Daycare> = {
    id: 'daycare',
    label: 'Päiväkodit',
    points: (ctx) => {
      last = fillDaycares(ptv.selection.points, ctx.loaded.kindergartens);
      return last.daycares;
    },
    check: checkDaycares,
    nameOf: (d) => (d.name === '' ? undefined : d.name),
    write: writeDaycares,
  };
  return { layer, fill: () => last };
}
