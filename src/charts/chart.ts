// Draws one chart of the area panel as SVG: a line with points (price, population) or bars
// (sales), with axes, a marked series break, a text name and summary, and its figures as a table
// behind a disclosure. Elements are created with createElementNS and data goes in as text only.
// Colours come from CSS custom properties, through classes.

import { chartPoints, chartSummary, pointText, type ChartSeries } from '../panel/figures.ts';
import { t } from '../i18n/index.ts';
import { formatNumber, unitText } from '../map/format.ts';
import { FRAME, bars, breakX, dots, layout, linePath, yearTicks } from './geometry.ts';

const SVG = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function html<K extends keyof HTMLElementTagNameMap>(
  name: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(name);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** The chart of one series as a `<figure>`, or a text when no year has a value. */
export function renderChart(series: ChartSeries, id: string): HTMLElement {
  const figure = html('figure', 'chart');
  const caption = html('figcaption', undefined, series.title);
  figure.append(caption);
  const summary = chartSummary(series);
  if (summary === null) {
    figure.append(html('p', 'chart-empty', series.empty));
    return figure;
  }
  const points = chartPoints(series);
  const scale = layout(points, series.kind);
  const { width, height, left, right, bottom } = FRAME;
  const root = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-labelledby': `${id}-title`,
    class: `chart-${series.kind}`,
  });
  root.append(svg('title', { id: `${id}-title` }, summary));

  const axis = svg('g', { class: 'chart-axis', 'aria-hidden': 'true' });
  for (const tick of scale.ticks) {
    const y = scale.y(tick);
    axis.append(
      svg('line', { x1: left, x2: width - right, y1: y, y2: y, class: 'chart-grid' }),
      svg('text', { x: left - 4, y: y + 3, 'text-anchor': 'end' }, formatNumber(tick)),
    );
  }
  for (const year of yearTicks(scale.years[0], scale.years[1])) {
    axis.append(
      svg(
        'text',
        { x: scale.x(year), y: height - bottom + 14, 'text-anchor': 'middle' },
        String(year),
      ),
    );
  }
  root.append(axis);

  const marks = svg('g', { 'aria-hidden': 'true' });
  if (series.kind === 'bars') {
    for (const b of bars(points, scale)) {
      marks.append(
        svg('rect', { x: b.x, y: b.y, width: b.width, height: b.height, class: 'chart-bar' }),
      );
    }
  } else {
    const d = linePath(points, scale);
    if (d) marks.append(svg('path', { d, class: 'chart-line' }));
    for (const p of dots(points, scale)) {
      marks.append(svg('circle', { cx: p.x, cy: p.y, r: 2.5, class: 'chart-dot' }));
    }
  }
  root.append(marks);

  const x = breakX(series.breakYear, scale);
  if (x !== null && series.breakYear !== undefined) {
    const label = t('panel.chart.break', { year: series.breakYear });
    const mark = svg('g', { class: 'chart-break', 'aria-hidden': 'true' });
    mark.append(
      svg('line', { x1: x, x2: x, y1: FRAME.top, y2: height - bottom }),
      svg('text', { x: x + 3, y: FRAME.top + 8 }, label),
    );
    root.append(mark);
  }
  figure.append(root);
  if (series.breakYear !== undefined && x !== null) {
    figure.append(html('p', 'chart-note', t('panel.chart.breakNote', { year: series.breakYear })));
  }

  const details = html('details', 'chart-table');
  details.append(html('summary', undefined, t('panel.chart.table')));
  const table = html('table');
  table.append(html('caption', 'visually-hidden', series.title));
  const head = html('thead');
  const headRow = html('tr');
  headRow.append(
    Object.assign(html('th', undefined, t('panel.chart.year')), { scope: 'col' }),
    Object.assign(html('th', undefined, unitText(series.unit)), { scope: 'col' }),
  );
  head.append(headRow);
  const tbody = html('tbody');
  for (const p of series.points) {
    const tr = html('tr');
    tr.append(
      Object.assign(html('th', undefined, String(p.year)), { scope: 'row' }),
      html('td', undefined, pointText(p, series.unit)),
    );
    tbody.append(tr);
  }
  table.append(head, tbody);
  details.append(table);
  figure.append(details);
  return figure;
}
