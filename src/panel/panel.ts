// The area panel's figures and charts, loaded on the first selection of an area. Loads the area
// series file of the area's prefix (once per page load), and renders the latest figures with their
// context and warnings, and the charts. Data goes in as text only.

import { parseAreaSeriesFile, type AreaSeriesFile } from '../core/area-series.ts';
import { areaSeriesPath, type DataManifest } from '../core/data-manifest.ts';
import { t } from '../i18n/index.ts';
import { renderChart } from '../charts/chart.ts';
import { loadDataFile } from '../app/data.ts';
import type { PanelView } from '../app/details.ts';
import {
  chartSeries,
  keyFigures,
  mapValueFlags,
  type ChartSeries,
  type FigureGroup,
  type FigureRow,
} from './figures.ts';

const files = new Map<string, Promise<AreaSeriesFile>>();

/** Loads the area series file of a prefix once; a failed load is removed so it can be retried. */
function loadSeries(path: string, prefix: string): Promise<AreaSeriesFile> {
  let pending = files.get(path);
  if (!pending) {
    pending = loadDataFile(path)
      .then((json) => parseAreaSeriesFile(json, prefix))
      .catch((e: unknown) => {
        files.delete(path);
        throw e;
      });
    files.set(path, pending);
  }
  return pending;
}

function el<K extends keyof HTMLElementTagNameMap>(
  name: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function figureRow(row: FigureRow): HTMLElement {
  const group = el('div', 'figure');
  const dd = el('dd');
  dd.append(el('span', 'figure-value', row.value));
  if (row.sales) dd.append(el('span', 'figure-sales', row.sales));
  for (const flag of row.flags) dd.append(el('span', 'flag', flag));
  if (row.context) dd.append(el('span', 'figure-context', row.context));
  dd.append(el('span', 'figure-source', row.source));
  group.append(el('dt', undefined, row.label), dd);
  return group;
}

export interface PanelTarget {
  /** Where the figures and charts go. */
  body: HTMLElement;
  /** Where the warnings about the value on the map go. */
  flags: HTMLElement;
}

/**
 * Renders the figures and charts of `view` into `target.body`. `current` tells whether this render
 * is still wanted; a later selection makes it false and the result is dropped.
 */
export async function renderPanel(
  target: PanelTarget,
  view: PanelView,
  manifest: DataManifest,
  current: () => boolean,
): Promise<void> {
  const { code } = view.area;
  // A municipality's panel has code of its own, loaded with its first selection.
  if (code.length === 3) {
    const kunta = await import('../kunta/panel.ts');
    return kunta.renderPanel(target, view, manifest, current);
  }
  const path = areaSeriesPath(manifest, code);
  if (!path) throw new Error(`no area series file for ${code}`);
  const file = await loadSeries(path, code.slice(0, 2));
  if (!current()) return;
  const i = file.areas.indexOf(code);
  if (i < 0) throw new Error(`${code} is not in its area series file`);

  fillPanel(
    target,
    mapValueFlags(file, i, view.selection),
    keyFigures(file, i),
    chartSeries(file, i, view.selection),
  );
}

/** Puts the warnings, the figure groups and the charts of an area into the panel. */
export function fillPanel(
  target: PanelTarget,
  flags: readonly string[],
  groups: readonly FigureGroup[],
  series: readonly ChartSeries[],
): void {
  target.flags.replaceChildren(...flags.map((f) => el('span', 'flag', f)));

  const figures = el('section', 'panel-figures');
  figures.setAttribute('aria-labelledby', 'panel-figures-heading');
  const heading = el('h3', undefined, t('panel.figures'));
  heading.id = 'panel-figures-heading';
  figures.append(heading);
  for (const group of groups) {
    figures.append(el('h4', undefined, group.heading));
    const list = el('dl', 'figures');
    list.append(...group.rows.map(figureRow));
    figures.append(list);
  }

  const charts = el('section', 'panel-charts');
  charts.setAttribute('aria-labelledby', 'panel-charts-heading');
  const chartsHeading = el('h3', undefined, t('panel.charts'));
  chartsHeading.id = 'panel-charts-heading';
  charts.append(chartsHeading);
  series.forEach((s, k) => {
    charts.append(renderChart(s, `panel-chart-${k}`));
  });

  target.body.replaceChildren(figures, charts);
}
