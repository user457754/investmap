import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { KUNTA_METRICS } from './kunta-metrics.ts';
import { BUILDING_TABLE, buildingSeries } from '../../etl/buildings/series.ts';
import { CATALOGUE } from '../../etl/normalise/catalogue.ts';
import {
  BUILDING_SOURCE,
  DEFAULT_METRIC,
  METRIC_GROUPS,
  METRIC_IDS,
  MAP_METRICS,
  allSeries,
  hasDwellingTypes,
  mapMetric,
  metricFrequencies,
  seriesId,
} from './map-metrics.ts';

const BUILDINGS = MAP_METRICS.filter((m) => m.sources.year === BUILDING_SOURCE);

describe('map metrics', () => {
  test('the building metrics are the building series, with the same units, in two groups', () => {
    assert.equal(BUILDING_SOURCE, BUILDING_TABLE);
    assert.deepEqual(
      BUILDINGS.map((m) => [m.id, m.series, m.unit]),
      buildingSeries(2026).map((s) => [s.id, s.id, s.unit]),
    );
    const inGroup = (group: string) => MAP_METRICS.filter((m) => m.group === group);
    assert.deepEqual([...inGroup('buildings'), ...inGroup('supply')], BUILDINGS);
    assert.equal(inGroup('buildings')[0]?.id, 'building_year_median');
    assert.equal(inGroup('supply')[0]?.id, 'dwellings_completed');
    for (const m of BUILDINGS) {
      assert.equal(m.kind, m.unit === '%' ? 'share' : 'level', m.id);
      assert.equal(m.derived, undefined, m.id);
    }
  });

  test('every published yearly series is a catalogued statistics series with the same unit and table', () => {
    for (const metric of MAP_METRICS.filter((m) => !m.derived && !BUILDINGS.includes(m))) {
      for (const id of allSeries(metric, 'year')) {
        const spec = CATALOGUE.series.find((s) => s.id === id);
        assert.ok(spec, `${metric.id}: ${id} is not catalogued`);
        assert.equal(spec.unit, metric.unit, id);
        assert.equal(spec.table, metric.sources.year, id);
        assert.equal(spec.by, undefined, id);
      }
    }
  });

  test('every quarterly series is a catalogued zone series of its quarterly table', () => {
    const zoneTables = new Set(CATALOGUE.tables.filter((t) => t.kind === 'zone').map((t) => t.id));
    for (const metric of MAP_METRICS) {
      for (const id of allSeries(metric, 'quarter')) {
        const spec = CATALOGUE.series.find((s) => s.id === id);
        assert.ok(spec, `${metric.id}: ${id} is not catalogued`);
        assert.equal(spec.unit, metric.unit, id);
        assert.equal(spec.table, metric.sources.quarter, id);
        assert.ok(zoneTables.has(spec.table), `${id}: ${spec.table} is not a zone table`);
        assert.equal(spec.by, undefined, `${id} is a region series`);
      }
    }
  });

  test('price metrics have both frequencies, rents only quarters, the rest only years', () => {
    for (const m of MAP_METRICS) {
      const expected =
        m.group === 'prices' ? ['year', 'quarter'] : m.group === 'rents' ? ['quarter'] : ['year'];
      assert.deepEqual(metricFrequencies(m), expected, m.id);
      assert.deepEqual(Object.keys(m.sources), expected, m.id);
    }
  });

  test('metric ids and series ids are unique', () => {
    const ids = MAP_METRICS.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
    const series = MAP_METRICS.flatMap((m) => allSeries(m));
    assert.equal(new Set(series).size, series.length);
  });

  test('only the price metrics and rent per m² have dwelling types, each with its default', () => {
    assert.deepEqual(
      MAP_METRICS.filter(hasDwellingTypes).map((m) => m.id),
      ['price_m2', 'price_change', 'transactions', 'rent_m2'],
    );
    for (const m of MAP_METRICS.filter(hasDwellingTypes)) {
      assert.ok(m.defaultDwellingType && m.dwellingTypes.includes(m.defaultDwellingType), m.id);
      for (const d of m.dwellingTypes) {
        for (const f of metricFrequencies(m)) assert.ok(seriesId(m, d, f), `${m.id} ${d} ${f}`);
      }
    }
    assert.deepEqual(mapMetric('rent_m2').dwellingTypes, ['all', 'studio', 'flat2', 'flat3']);
    assert.equal(mapMetric('rent_m2').defaultDwellingType, 'all');
    assert.equal(seriesId(mapMetric('rent_m2'), 'row', 'quarter'), undefined);
  });

  test('rents have no yearly series and no series of the rent observation counts', () => {
    for (const id of ['rent_m2', 'rent_change'] as const) {
      assert.deepEqual(allSeries(mapMetric(id), 'year'), [], id);
    }
    const all = MAP_METRICS.flatMap((m) => allSeries(m));
    assert.ok(!all.some((id) => id.startsWith('rent_obs')));
  });

  test('derived, change and building share metrics are in %, and other published ones are levels', () => {
    for (const m of MAP_METRICS) {
      if (m.derived || m.kind === 'change' || (BUILDINGS.includes(m) && m.unit === '%')) {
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
    // The groups of both levels: the postal code areas' first, then the Kunta level's own.
    const kuntaOnly = KUNTA_METRICS.filter((k) => !MAP_METRICS.some((m) => m.id === k.id));
    const runs = (list: readonly { group: string }[]) =>
      list.map((m) => m.group).filter((g, i, all) => g !== all[i - 1]);
    assert.deepEqual(runs(MAP_METRICS), METRIC_GROUPS.slice(0, 8));
    assert.deepEqual(runs(kuntaOnly), ['population', 'migration', 'jobs', 'safety']);
    // At the Kunta level too, each group's statistics are next to each other.
    const kunta = runs(KUNTA_METRICS);
    assert.equal(new Set(kunta).size, kunta.length);
  });

  test('the default is the price per m² of two-room flats', () => {
    assert.equal(
      seriesId(mapMetric(DEFAULT_METRIC.metric), DEFAULT_METRIC.dwellingType),
      'price_m2-flat2',
    );
  });

  test('a metric without dwelling types ignores the dwelling type', () => {
    assert.equal(seriesId(mapMetric('population'), 'row'), 'population');
    assert.equal(seriesId(mapMetric('population'), 'row', 'quarter'), undefined);
    assert.equal(seriesId(mapMetric('rent_change'), 'all', 'quarter'), 'rent_change');
  });
});
