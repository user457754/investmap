// The area panel of a municipality, loaded on the first selection at the Kunta level: its
// figures and history charts (see figures.ts). Loads the municipality series file of the code's
// first digit once per page load. Data goes in as text only.

import type { PanelView } from '../app/details.ts';
import { loadDataFile } from '../app/data.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import { parseKuntaManifest } from '../core/kunta-manifest.ts';
import { parseKuntaSeriesFile, type KuntaSeriesFile } from '../core/kunta-series.ts';
import { fillPanel, type PanelTarget } from '../panel/panel.ts';
import { kuntaCharts, kuntaFigures } from './figures.ts';

const files = new Map<string, Promise<KuntaSeriesFile>>();

/** Loads a municipality series file once; a failed load is removed so it can be retried. */
function loadSeries(path: string, digit: string): Promise<KuntaSeriesFile> {
  let pending = files.get(path);
  if (!pending) {
    pending = loadDataFile(path)
      .then((json) => parseKuntaSeriesFile(json, digit))
      .catch((e: unknown) => {
        files.delete(path);
        throw e;
      });
    files.set(path, pending);
  }
  return pending;
}

/** Renders the figures and charts of a municipality; called by the postal code panel's `renderPanel`. */
export async function renderPanel(
  target: PanelTarget,
  view: PanelView,
  manifest: DataManifest,
  current: () => boolean,
): Promise<void> {
  const { code } = view.area;
  const digit = code.slice(0, 1);
  const path = parseKuntaManifest(manifest.kunta).series[digit];
  if (!path) throw new Error(`no municipality series file for ${code}`);
  const file = await loadSeries(path, digit);
  if (!current()) return;
  const i = file.areas.indexOf(code);
  if (i < 0) throw new Error(`${code} is not in its municipality series file`);
  fillPanel(target, [], kuntaFigures(file, i), kuntaCharts(file, i, view.selection));
}
