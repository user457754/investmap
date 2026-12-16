import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { CATALOGUE } from '../../etl/normalise/catalogue.ts';
import {
  DEFAULT_METRIC,
  METRIC_GROUPS,
  METRIC_IDS,
  MAP_METRICS,
  allSeries,
  hasDwellingTypes,
  mapMetric,
  seriesId,
} from './map-metrics.ts';

describe('map metrics', () => {
  test('every published series is a catalogued statistics series with the same unit and table', () => {
    for (const metric of MAP_METRICS.filter((m) => !m.derived)) {
      for (const id of allSeries(metric)) {
        const spec = CATALOGUE.series.find((s) => s.id === id);
        assert.ok(spec, `${metric.id}: ${id} is not catalogued`);
        assert.equal(spec.unit, metric.unit, id);
        assert.equal(spec.table, metric.source, id);
      }
    }
  });

  test('metric ids and series ids are unique', () => {
    const ids = MAP_METRICS.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    const series = MAP_METRICS.flatMap(allSeries);
    assert.equal(new Set(series).size, series.length);
  });

  test('only the price metrics have dwelling types', () => {
    assert.deepEqual(
      MAP_METRICS.filter(hasDwellingTypes).map((m) => m.id),
      ['price_m2', 'price_change', 'transactions'],
    );
  });

  test('derived metrics are change % or shares in %, and published ones are levels', () => {
    for (const m of MAP_METRICS) {
      if (m.derived) {
        assert.equal(m.unit, '%', m.id);
        assert.notEqual(m.kind, 'level', m.id);
      } else {
        assert.equal(m.kind, 'level', m.id);
      }
    }
  });

  test('the metrics are listed in id order, and the metrics of a group are next to each other', () => {
    assert.deepEqual(
      MAP_METRICS.map((m) => m.id),
      [...METRIC_IDS],
    );
    const groups = MAP_METRICS.map((m) => m.group).filter((g, i, all) => g !== all[i - 1]);
    assert.deepEqual(groups, [...METRIC_GROUPS]);
  });

  test('the default is the price per m² of two-room flats', () => {
    assert.equal(
      seriesId(mapMetric(DEFAULT_METRIC.metric), DEFAULT_METRIC.dwellingType),
      'price_m2-flat2',
    );
  });

  test('a metric without dwelling types ignores the dwelling type', () => {
    assert.equal(seriesId(mapMetric('population'), 'row'), 'population');
  });
});
