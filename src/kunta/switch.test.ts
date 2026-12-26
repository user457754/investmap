import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';

import type { DataManifest, ManifestMetric, SeriesFiles } from '../core/data-manifest.ts';
import type { StatChoice } from '../core/filters.ts';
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
import type { LayerDistances } from '../core/distance-layers.ts';
import {
  isKuntaCode,
  keepLimits,
  kuntaView,
  moveChoice,
  switchTab,
  type LeftTab,
  type TabState,
} from './switch.ts';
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

const switchChoices = (choices: StatChoice[], target: DataManifest): StatChoice[] =>
  choices.flatMap((c) => moveChoice(c, target) ?? []);

// The shown level's metrics are module state: every test starts at the postal code level.
afterEach(() => useMetrics(MAP_METRICS));

describe('the Kunta level view', () => {
  test('the municipality metrics, index and tiles, opening at the latest price of Kaikki', () => {
    assert.equal(VIEW.areas, KUNTA.areas);
    assert.equal(VIEW.tiles, KUNTA.tiles);
    assert.deepEqual(VIEW.default, { metric: 'price_m2', dwellingType: 'all', period: '2025' });
    // The rest of the root manifest stays, e.g. the area version.
    assert.equal(VIEW.areaVintage, 2026);
  });

  test('without prices, the first statistic with values is the default', () => {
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

  test('Statistic with no source at the new level: Muuttoliike is left out', () => {
    const moved = switchChoices(
      [choice('price_m2', 'flats', '2025'), choice('net_migration_rate', 'all', '2025')],
      ROOT,
    );
    assert.deepEqual(
      moved.map((c) => c.selection.metric),
      ['price_m2'],
    );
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

describe('each tab remembers what the other tab lacks', () => {
  const VALUES = { v: [0, 9000], s: [0, 0] };
  const tab = (
    colour: StatChoice,
    conditions: StatChoice[] = [],
    layers: LayerDistances = {},
  ): TabState => ({ colour: colour.selection, conditions, layers });
  const FLAT2 = choice('price_m2', 'flat2', '2025');
  const FLATS = choice('price_m2', 'flats', '2025');
  const CRIME = choice('crime_rate', 'flat2', '2025', { max: 80 });
  const limited = (c: StatChoice, limits: Pick<StatChoice, 'min' | 'max'>) => ({ ...c, ...limits });
  const to = (level: 'kunta' | 'pno', now: TabState, left: LeftTab | null = null, v = VALUES) => {
    useMetrics(level === 'kunta' ? KUNTA_METRICS : MAP_METRICS);
    return switchTab(now, level, level === 'kunta' ? VIEW : ROOT, left, () => Promise.resolve(v));
  };

  test('crime rate and distances are left out, and come back on return', async () => {
    const kunta = tab(FLATS, [CRIME, limited(FLATS, { max: 2500 })]);
    const pno = await to('pno', kunta);
    assert.deepEqual(pno.state, tab(FLAT2, [limited(FLAT2, { max: 2500 })]));
    const withShops = { ...pno.state, layers: { shops: 1, rail: 5 } };
    const back = await to('kunta', withShops, pno.left);
    assert.deepEqual(back.state, { ...kunta, layers: { rail: 5 } });
    const again = await to('pno', back.state, back.left);
    assert.deepEqual(again.state, withShops);
  });

  test('three-room flats become Kerrostalot, and are three-room flats again', async () => {
    const flat3 = choice('price_m2', 'flat3', '2025', { max: 3000 });
    const kunta = await to('kunta', tab(flat3, [flat3]));
    assert.deepEqual(kunta.state, tab(FLATS, [limited(FLATS, { max: 3000 })]));
    assert.deepEqual(
      (await to('pno', kunta.state, kunta.left)).state,
      tab({ selection: flat3.selection }, [flat3]),
    );
  });

  test('a counterpart the user changed or removed wins over what was left', async () => {
    const flat3 = choice('price_m2', 'flat3', '2025', { max: 3000 });
    const households = choice('households', 'flat2', '2025', { min: 10 });
    const { state, left } = await to('kunta', tab(FLAT2, [flat3, households]));
    const changed = { ...state, conditions: [limited(FLATS, { max: 2000 })] };
    assert.deepEqual((await to('pno', changed, left)).state.conditions, [
      limited(FLAT2, { max: 2000 }),
      households,
    ]);
    assert.deepEqual((await to('pno', { ...state, conditions: [] }, left)).state.conditions, [
      households,
    ]);
  });

  test('two conditions that become one both come back', async () => {
    const both = [
      choice('price_m2', 'flat2', '2025', { max: 2500 }),
      choice('price_m2', 'flat3', '2025', { max: 3000 }),
    ];
    const { state, left } = await to('kunta', tab(FLAT2, both));
    assert.deepEqual(state.conditions, [limited(FLATS, { max: 2500 })]);
    assert.deepEqual((await to('pno', state, left)).state.conditions, both);
  });

  test('a limit outside the values is reset there and comes back here', async () => {
    const cheap = limited(FLAT2, { max: 900 });
    const { state, left } = await to('kunta', tab(FLAT2, [cheap]), null, {
      v: [1000, 2000],
      s: [0, 0],
    });
    assert.deepEqual(state.conditions, [FLATS]);
    assert.deepEqual((await to('pno', state, left)).state.conditions, [cheap]);
  });

  test('a colour the other tab lacks: its default there, and back again', async () => {
    const { state, left } = await to('pno', tab(CRIME));
    assert.deepEqual(state.colour, ROOT.default);
    assert.deepEqual((await to('kunta', state, left)).state.colour, CRIME.selection);
    // Another colour chosen meanwhile moves along.
    const rent = choice('rent_m2', 'all', '2026Q3').selection;
    assert.deepEqual((await to('kunta', { ...state, colour: rent }, left)).state.colour, rent);
  });

  test('railway stations removed in one tab are removed in the other', async () => {
    const { state, left } = await to('kunta', tab(FLAT2, [], { shops: 1, rail: 5 }));
    assert.deepEqual(state.layers, { rail: 5 });
    assert.deepEqual((await to('pno', { ...state, layers: {} }, left)).state.layers, { shops: 1 });
  });
});
