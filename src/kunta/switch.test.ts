import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import type { DataManifest, ManifestMetric, SeriesFiles } from '../core/data-manifest.ts';
import { groupOf, type StatChoice } from '../core/filters.ts';
import type { KuntaManifest } from '../core/kunta-manifest.ts';
import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import {
  FREQUENCIES,
  MAP_METRICS,
  allSeries,
  mapMetric,
  useMetrics,
  type MetricId,
} from '../core/map-metrics.ts';
import { availableDwellingTypes, availableMetrics } from '../core/selection.ts';
import { groupLabel, metricLabel } from '../map/format.ts';
import { isKuntaCode, keepLimits, kuntaView, municipalityOf, switchChoices } from './switch.ts';
import { fiKunta } from '../i18n/fi-kunta.ts';
import { addMessages } from '../i18n/index.ts';

// The Kunta level's code adds its texts when it loads.
addMessages(fiKunta);

const files = (dir: string, id: string, periods: string[]): SeriesFiles => ({
  periods,
  files: Object.fromEntries(periods.map((p) => [p, `data/${dir}/${id}-${p}.00000000.json`])),
});
const YEARS = ['2024', '2025'];
const QUARTERS = ['2026Q2', '2026Q3'];

/** A manifest section with every series of `metrics`, in `dir`. */
function metricsOf(
  metrics: typeof MAP_METRICS,
  dir: string,
  only?: readonly MetricId[],
): Partial<Record<MetricId, ManifestMetric>> {
  return Object.fromEntries(
    metrics
      .filter((m) => !only || only.includes(m.id))
      .map((m) => [
        m.id,
        {
          unit: m.unit,
          kind: m.kind,
          sources: { ...m.sources },
          ...(m.dwellingTypes.length > 0 ? { dwellingTypes: [...m.dwellingTypes] } : {}),
          series: Object.fromEntries(
            FREQUENCIES.flatMap((f) =>
              allSeries(m, f).map((id) => [id, files(dir, id, f === 'year' ? YEARS : QUARTERS)]),
            ),
          ),
        },
      ]),
  );
}

const ROOT: DataManifest = {
  version: 3,
  generated: '2026-12-22',
  areaVintage: 2026,
  areas: 'data/areas.00000000.json',
  tiles: 't/00000000/{z}/{x}/{y}.pbf',
  metrics: metricsOf(MAP_METRICS, 'm'),
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};
const KUNTA: KuntaManifest = {
  areas: 'data/kunta.00000000.json',
  tiles: 'data/t-kunta-00000000/{z}/{x}/{y}.pbf',
  series: { '1': 'data/ks/1.00000000.json' },
  metrics: metricsOf(KUNTA_METRICS, 'km'),
};
const VIEW = kuntaView(ROOT, KUNTA);

const choice = (
  metric: MetricId,
  dwellingType: StatChoice['selection']['dwellingType'],
  period: string,
  limits: Pick<StatChoice, 'min' | 'max'> = {},
): StatChoice => ({ selection: { metric, dwellingType, period }, ...limits });

// The shown level's metrics are module state: every test starts at the postal code level.
afterEach(() => useMetrics(MAP_METRICS));

describe('the Kunta level view', () => {
  test('the municipality metrics, index and tiles, opening at the latest Kerrostalot price', () => {
    assert.equal(VIEW.areas, KUNTA.areas);
    assert.equal(VIEW.tiles, KUNTA.tiles);
    assert.deepEqual(VIEW.default, { metric: 'price_m2', dwellingType: 'flats', period: '2025' });
    // The rest of the root manifest stays, e.g. the area version.
    assert.equal(VIEW.areaVintage, 2026);
  });

  test('without Kerrostalot prices, the first statistic with values is the default', () => {
    const view = kuntaView(ROOT, {
      ...KUNTA,
      metrics: metricsOf(KUNTA_METRICS, 'km', ['crime_rate']),
    });
    assert.deepEqual(view.default, { metric: 'crime_rate', dwellingType: 'all', period: '2025' });
  });

  test('municipality codes have three digits', () => {
    assert.ok(isKuntaCode('091'));
    assert.ok(!isKuntaCode('00100'));
    assert.ok(!isKuntaCode(91));
  });
});

describe('statistics by level', () => {
  test('Municipality-only group: Muuttoliike, Työpaikat and Turvallisuus only at the Kunta level', () => {
    const groups = (view: DataManifest) => [
      ...new Set(availableMetrics(view).map((m) => groupLabel(mapMetric(m).group))),
    ];
    assert.deepEqual(groups(ROOT), [
      'Asuntokaupat',
      'Vuokrat',
      'Väestö',
      'Tulot',
      'Kotitaloudet',
      'Asunnot',
      'Rakennukset',
      'Uudistuotanto',
    ]);
    useMetrics(KUNTA_METRICS);
    assert.deepEqual(groups(VIEW), [
      'Asuntokaupat',
      'Vuokrat',
      'Tulot',
      'Väestö',
      'Muuttoliike',
      'Työpaikat',
      'Turvallisuus',
    ]);
  });

  test('Price dwelling types at the Kunta level: Kerrostalot, Rivitalot and Kaikki', () => {
    useMetrics(KUNTA_METRICS);
    assert.deepEqual(availableDwellingTypes(VIEW, 'price_m2', 'year'), ['flats', 'row', 'all']);
  });

  test('Väestö at each level: population change and projected change only at the Kunta level', () => {
    const population = (view: DataManifest) =>
      availableMetrics(view).filter((m) => mapMetric(m).group === 'population');
    assert.ok(!population(ROOT).includes('pop_change'));
    assert.ok(!population(ROOT).includes('pop_projection_change'));
    useMetrics(KUNTA_METRICS);
    assert.deepEqual(population(VIEW).map(metricLabel), [
      'Väkiluvun muutos, %',
      'Ennustettu väestönmuutos, %',
    ]);
  });
});

describe('switching level', () => {
  test('Two-room flats to Kerrostalot: the type is mapped and the limit kept', () => {
    useMetrics(KUNTA_METRICS);
    const moved = switchChoices([choice('price_m2', 'flat2', '2025', { max: 2500 })], VIEW);
    assert.deepEqual(moved, [choice('price_m2', 'flats', '2025', { max: 2500 })]);
  });

  test('Price with a limit: row houses stay row houses', () => {
    useMetrics(KUNTA_METRICS);
    const moved = switchChoices([choice('price_m2', 'row', '2025', { max: 2500 })], VIEW);
    assert.deepEqual(moved, [choice('price_m2', 'row', '2025', { max: 2500 })]);
  });

  test('Back to postal code areas from Kerrostalot: two-room flats; Kaikki likewise', () => {
    const moved = switchChoices(
      [choice('price_m2', 'flats', '2025'), choice('rent_m2', 'all', '2026Q3')],
      ROOT,
    );
    assert.deepEqual(moved, [
      choice('price_m2', 'flat2', '2025'),
      choice('rent_m2', 'all', '2026Q3'),
    ]);
    assert.deepEqual(switchChoices([choice('price_m2', 'all', '2025')], ROOT), [
      choice('price_m2', 'flat2', '2025'),
    ]);
  });

  test('the frequency stays where offered: quarterly prices stay quarterly', () => {
    useMetrics(KUNTA_METRICS);
    const moved = switchChoices([choice('price_m2', 'flat3', '2026Q3')], VIEW);
    assert.deepEqual(moved, [choice('price_m2', 'flats', '2026Q3')]);
  });

  test('Statistic with no source at the new level: Muuttoliike is unticked', () => {
    const moved = switchChoices(
      [choice('price_m2', 'flats', '2025'), choice('net_migration_rate', 'all', '2025')],
      ROOT,
    );
    assert.deepEqual(moved.map(groupOf), ['prices']);
    // And a postal code statistic going to the Kunta level.
    useMetrics(KUNTA_METRICS);
    assert.deepEqual(switchChoices([choice('households', 'all', '2025')], VIEW), []);
  });

  test('Limit outside the range: reset to no limit; a limit within the values is kept', () => {
    const values = { v: [1200, 2400, null], s: [0, 0, 3] };
    const c = choice('price_m2', 'flats', '2025', { min: 1000, max: 2000 });
    assert.deepEqual(keepLimits(c, values), choice('price_m2', 'flats', '2025', { max: 2000 }));
    assert.deepEqual(
      keepLimits(choice('price_m2', 'flats', '2025', { min: 1300, max: 9000 }), values),
      choice('price_m2', 'flats', '2025', { min: 1300 }),
    );
    // No values at all: no limit can lie within them.
    assert.deepEqual(keepLimits(c, { v: [null], s: [3] }), choice('price_m2', 'flats', '2025'));
  });
});

describe('search at the Kunta level', () => {
  const POSTAL = {
    vintage: 2026,
    codes: ['40100', '40250', '41160', '91100'],
    names: ['Jyväskylä Keskus', 'Kypärämäki', 'Tikkakoski', 'Ii'],
    municipalities: ['Jyväskylä', 'Jyväskylä', 'Jyväskylä', 'Ii'],
  };
  const MUNICIPALITIES = {
    vintage: 2026,
    codes: ['139', '179'],
    names: ['Ii', 'Jyväskylä'],
    municipalities: ['Ii', 'Jyväskylä'],
  };
  const BOXES: [number, number, number, number][] = [
    [25.7, 62.2, 25.8, 62.3],
    [25.6, 62.1, 25.75, 62.25],
    [25.5, 62.3, 25.9, 62.5],
    [25.3, 65.2, 25.5, 65.4],
  ];

  test('40100 selects Jyväskylä, fitted to all of its postal code areas', () => {
    assert.deepEqual(municipalityOf('40100', POSTAL, MUNICIPALITIES, BOXES), [
      '179',
      [25.5, 62.1, 25.9, 62.5],
    ]);
  });

  test('without the search file the municipality is still chosen, without a box', () => {
    assert.deepEqual(municipalityOf('91100', POSTAL, MUNICIPALITIES), ['139', null]);
  });

  test('a postal code of no known municipality stays as it is', () => {
    assert.deepEqual(municipalityOf('99999', POSTAL, MUNICIPALITIES, BOXES), ['99999', null]);
  });
});
