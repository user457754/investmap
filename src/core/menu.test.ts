import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import type { DataManifest } from './data-manifest.ts';
import { LAYER_IDS } from './distance-layers.ts';
import { KUNTA_METRICS } from './kunta-metrics.ts';
import { FREQUENCIES, MAP_METRICS, allSeries, useMetrics } from './map-metrics.ts';
import { colourMenu, conditionMenu } from './menu.ts';

afterEach(() => useMetrics(MAP_METRICS));

/** A manifest with every statistic of `metrics` and every distance layer. */
const manifestOf = (metrics: typeof MAP_METRICS): DataManifest => ({
  version: 3,
  generated: '2026-12-26',
  areaVintage: 2026,
  areas: 'data/areas.00000000.json',
  tiles: 't/00000000/{z}/{x}/{y}.pbf',
  metrics: Object.fromEntries(
    metrics.map((m) => [
      m.id,
      {
        unit: m.unit,
        kind: m.kind,
        sources: { ...m.sources },
        ...(m.dwellingTypes.length > 0 ? { dwellingTypes: [...m.dwellingTypes] } : {}),
        series: Object.fromEntries(
          FREQUENCIES.flatMap((f) =>
            allSeries(m, f).map((id) => [
              id,
              { periods: [f === 'year' ? '2025' : '2026Q3'], files: {} },
            ]),
          ),
        ),
      },
    ]),
  ),
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
  ...Object.fromEntries(
    LAYER_IDS.map((id) => [id, { tiles: `k/${id}/{z}/{x}/{y}.pbf`, minKm: 0.5, maxKm: 5 }]),
  ),
});

test('every statistic and distance layer is under exactly one heading, at both levels', () => {
  for (const metrics of [MAP_METRICS, KUNTA_METRICS]) {
    useMetrics(metrics);
    const manifest = manifestOf(metrics);
    const sorted = (ids: string[]) => ids.sort();
    for (const menu of [colourMenu(manifest), conditionMenu(manifest, 'pno')]) {
      assert.deepEqual(sorted(menu.flatMap((s) => s.metrics)), sorted(metrics.map((m) => m.id)));
    }
    const layers = conditionMenu(manifest, 'pno').flatMap((s) => s.layers);
    assert.deepEqual(sorted(layers), sorted([...LAYER_IDS]));
  }
});

test('postal code areas: every heading but safety, and all distance layers', () => {
  const manifest = manifestOf(MAP_METRICS);
  assert.deepEqual(
    conditionMenu(manifest, 'pno').map((s) => s.heading),
    ['prices', 'demand', 'housing', 'services', 'transit'],
  );
  assert.deepEqual(
    colourMenu(manifest).map((s) => s.heading),
    ['prices', 'demand', 'housing'],
  );
});

test('municipalities: no services, and only the railway stations of public transport', () => {
  useMetrics(KUNTA_METRICS);
  const menu = conditionMenu(manifestOf(KUNTA_METRICS), 'kunta');
  assert.deepEqual(
    menu.map((s) => [s.heading, s.layers]),
    [
      ['prices', []],
      ['demand', []],
      ['transit', ['rail']],
      ['safety', []],
    ],
  );
});

test('a layer without data is not in the menu', () => {
  const manifest = manifestOf(MAP_METRICS);
  delete manifest.rail;
  delete manifest.shops;
  assert.deepEqual(
    conditionMenu(manifest, 'pno').flatMap((s) => s.layers),
    ['school', 'upper', 'daycare', 'metro', 'tram', 'bus'],
  );
});
