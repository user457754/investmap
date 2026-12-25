import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { Map as MapLibreMap } from 'maplibre-gl';

import { STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import { groupOf, type StatChoice } from '../core/filters.ts';
import {
  createConditions,
  evaluate,
  layerOpacity,
  layerText,
  rangeText,
  stepColour,
  type StatCondition,
} from './conditions.ts';
import type { OutlineMode } from './edge.ts';

/** The texts with ordinary spaces for the non-breaking ones of the number format. */
const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x).replace(/[\u00a0\u202f]/g, ' ')) as T;

const MANIFEST: DataManifest = {
  version: 3,
  generated: '2026-12-16',
  areaVintage: 2026,
  areas: 'data/areas.00000000.json',
  tiles: 't/00000000/{z}/{x}/{y}.pbf',
  metrics: {
    price_m2: {
      unit: 'EUR/m2',
      kind: 'level',
      sources: { year: '13mu', quarter: '15is' },
      dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
      series: {
        'price_m2-flat2': { periods: ['2025'], files: { 2025: 'data/m/p-2025.00000000.json' } },
      },
    },
    income_median: {
      unit: 'EUR/year',
      kind: 'level',
      sources: { year: '12f1' },
      series: {
        income_median: { periods: ['2024'], files: { 2024: 'data/m/i-2024.00000000.json' } },
      },
    },
  },
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};

const PRICE: StatChoice = {
  selection: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
  max: 2500,
};
const INCOME: StatChoice = {
  selection: { metric: 'income_median', dwellingType: 'all', period: '2024' },
  min: 26606,
};
const IDS = [10, 11, 12, 13];
const STATS: StatCondition[] = [
  {
    choice: PRICE,
    values: { v: [2000, 2500, 3000, null], s: [STATE_OK, STATE_OK, STATE_OK, STATE_OK] },
    zones: null,
  },
  {
    choice: INCOME,
    values: {
      v: [30000, 20000, 30000, 30000],
      s: [STATE_OK, STATE_OK, STATE_SUPPRESSED, STATE_OK],
    },
    zones: null,
  },
];

/** The ticked statistics and their loaded values by group, as main.ts passes them. */
const input = (stats: StatCondition[]) =>
  [
    stats.map((s) => s.choice),
    new Map(stats.map(({ choice, values, zones }) => [groupOf(choice), { values, zones }])),
  ] as const;

/** Enough of a MapLibre map to follow the layers, their order, filters and paint. */
function fakeMap(level = 'pno') {
  const layers: {
    id: string;
    filter?: unknown;
    paint: Record<string, unknown>;
    layout: Record<string, unknown>;
  }[] = ['fill', 'nodata', 'line', 'selected']
    .map((kind) => `${level}-${kind}`)
    .map((id) => ({
      id,
      paint: {},
      layout: {},
    }));
  const find = (id: string) => layers.find((l) => l.id === id);
  const outlined: (OutlineMode | null)[] = [];
  const map = {
    getLayer: find,
    addLayer(
      spec: { id: string; filter?: unknown; paint?: Record<string, unknown> },
      before?: string,
    ) {
      const at = before ? layers.findIndex((l) => l.id === before) : layers.length;
      layers.splice(at, 0, {
        id: spec.id,
        filter: spec.filter,
        paint: { ...spec.paint },
        layout: {},
      });
    },
    removeLayer(id: string) {
      layers.splice(
        layers.findIndex((l) => l.id === id),
        1,
      );
    },
    setFilter(id: string, filter: unknown) {
      const l = find(id);
      if (l) l.filter = filter;
    },
    setPaintProperty(id: string, key: string, value: unknown) {
      const l = find(id);
      if (l) l.paint[key] = value;
    },
    setLayoutProperty(id: string, key: string, value: unknown) {
      const l = find(id);
      if (l) l.layout[key] = value;
    },
  };
  const zoneOutline = { set: (mode: OutlineMode | null) => void outlined.push(mode) };
  return { map: map as unknown as MapLibreMap, layers, find, zoneOutline, outlined };
}

describe('conditions', () => {
  test('each layer is 1 − 0.15^(1/N) opaque, so all N together are 85 %', () => {
    assert.equal(layerOpacity(1), 0.85);
    assert.ok(Math.abs(1 - (1 - layerOpacity(3)) ** 3 - 0.85) < 1e-12);
    assert.equal(stepColour(0, 3), '#ffffff');
    assert.equal(stepColour(1, 1), stepColour(3, 3));
  });

  test('range ends are met, a missing or suppressed value is not, and is listed as missing', () => {
    const { passing, missing, allMet } = evaluate(STATS, IDS);
    assert.deepEqual(passing, [[10, 11], [10, 11, 13].filter((id) => id !== 11)]);
    assert.deepEqual(missing, [12, 13]);
    assert.deepEqual(allMet, [10]);
  });

  test('the condition texts: the statistic with its period, and the range or the distance', () => {
    assert.equal(plain(rangeText(PRICE)), 'enintään 2 500 €/m²');
    assert.equal(plain(rangeText(INCOME)), 'vähintään 26 606 €/v');
    assert.equal(plain(rangeText({ ...PRICE, min: 1000 })), '1 000–2 500 €/m²');
    const built: StatChoice = {
      selection: { metric: 'building_year_median', dwellingType: 'flat2', period: '2026' },
      min: 1990,
    };
    assert.equal(rangeText(built), 'vähintään 1990');
    assert.equal(rangeText({ ...built, max: 2005 }), '1990–2005');
    assert.equal(layerText('shops', 5), 'Ruokakauppa alle 5 km tietä pitkin');
    assert.equal(layerText('bus', 0.25), 'Bussipysäkki alle 250 m tietä pitkin');
    assert.equal(layerText('tram', 0.5), 'Raitiovaunupysäkki alle 500 m tietä pitkin');
    assert.equal(layerText('schools', 2), 'Alle 2 km tietä pitkin');
  });

  test('the source line names Statistics Finland with its tables, Ryhti for building figures, or both', () => {
    const { map, zoneOutline } = fakeMap();
    const built: StatCondition = {
      choice: {
        selection: { metric: 'building_year_median', dwellingType: 'flat2', period: '2026' },
        min: 1990,
      },
      values: { v: [1995, 1980, 2001, null], s: [STATE_OK, STATE_OK, STATE_OK, STATE_OK] },
      zones: null,
    };
    const [, income] = STATS;
    assert.ok(income);
    const conditions = createConditions({ map, manifest: MANIFEST, ids: IDS, zoneOutline });
    const source = (stats: StatCondition[]) => conditions.render(...input(stats), {}).legend.source;
    const ryhti = 'Rakennustiedot: Ryhti, Suomen ympäristökeskus, CC BY 4.0';
    assert.equal(source([income]), 'Lähde: Tilastokeskus, taulukot 12f1, CC BY 4.0');
    assert.equal(source([built]), ryhti);
    assert.equal(
      source([income, built]),
      `Lähde: Tilastokeskus, taulukot 12f1, CC BY 4.0. ${ryhti}`,
    );
  });

  test('one fill per condition under the hatching, the value colours transparent, and the outline', () => {
    const { map, layers, find, zoneOutline } = fakeMap();
    const conditions = createConditions({ map, manifest: MANIFEST, ids: IDS, zoneOutline });
    const { count, legend } = conditions.render(...input(STATS), {});
    assert.deepEqual(
      layers.map((l) => l.id),
      ['pno-fill', 'cond-0', 'cond-1', 'pno-nodata', 'pno-line', 'cond-outline', 'pno-selected'],
    );
    assert.equal(find('pno-fill')?.paint['fill-opacity'], 0);
    assert.equal(find('cond-0')?.paint['fill-opacity'], layerOpacity(2));
    assert.deepEqual(find('cond-0')?.filter, ['match', ['id'], [10, 11], true, false]);
    assert.deepEqual(find('pno-nodata')?.filter, ['match', ['id'], [12, 13], true, false]);
    assert.deepEqual(find('cond-outline')?.filter, ['match', ['id'], [10], true, false]);
    assert.deepEqual(count, { opacity: layerOpacity(2), level: 'pno' });

    assert.equal(legend.title, '2 ehtoa');
    assert.deepEqual(
      legend.classes.map((c) => c.label),
      [
        '2/2 ehtoa täyttyy',
        '1/2 ehtoa täyttyy',
        '0/2: pohjakartta',
        'Reunaviiva: kaikki ehdot täyttyvät',
      ],
    );
    assert.equal(
      plain(legend.note),
      'Neliöhinta, kerrostalokaksiot, 2025: enintään 2 500 €/m²\nMediaanitulot, 2024: vähintään 26 606 €/v',
    );
    assert.match(legend.source, /13mu, 12f1/);
    assert.match(legend.noData, /2 aluetta/);

    assert.deepEqual(plain(conditions.rows(1)), [
      ['Neliöhinta, kerrostalokaksiot, 2025', 'täyttyy (2 500 €/m²)'],
      ['Mediaanitulot, 2024', 'ei täyty (20 000 €/v)'],
    ]);
    assert.equal(conditions.rows(3)[0]?.[1], 'ei tietoa');
  });

  test('with a distance layer, it counts as a condition and the areas are not outlined themselves', () => {
    const { map, layers, zoneOutline, outlined } = fakeMap();
    const conditions = createConditions({ map, manifest: MANIFEST, ids: IDS, zoneOutline });
    const { count, legend } = conditions.render(...input(STATS.slice(0, 1)), { shops: 5 });
    // The zone is outlined inside the areas that meet every statistic, until the conditions go.
    assert.deepEqual(outlined, [{ distances: { shops: 5 }, allMet: [10, 11], level: 'pno' }]);
    assert.deepEqual(count, { opacity: layerOpacity(2), level: 'pno' });
    assert.ok(!layers.some((l) => l.id === 'cond-outline'));
    assert.equal(
      plain(legend.note),
      'Neliöhinta, kerrostalokaksiot, 2025: enintään 2 500 €/m²\nRuokakauppa alle 5 km tietä pitkin',
    );
    assert.deepEqual(plain(conditions.rows(0)[1]), [
      'Ruokakauppa alle 5 km tietä pitkin',
      'kartalla',
    ]);

    conditions.clear();
    assert.equal(outlined.at(-1), null);
    assert.deepEqual(
      layers.map((l) => l.id),
      ['pno-fill', 'pno-nodata', 'pno-line', 'pno-selected'],
    );
    assert.equal(layers[0]?.paint['fill-opacity'], 0.75);
  });

  test('at the Kunta level, on the municipality layers, the outline included', () => {
    const { map, layers, zoneOutline } = fakeMap('kunta');
    const conditions = createConditions({
      map,
      manifest: MANIFEST,
      ids: IDS,
      level: 'kunta',
      zoneOutline,
    });
    const { count } = conditions.render(...input(STATS), {});
    assert.deepEqual(
      layers.map((l) => l.id),
      [
        'kunta-fill',
        'cond-0',
        'cond-1',
        'kunta-nodata',
        'kunta-line',
        'cond-outline',
        'kunta-selected',
      ],
    );
    assert.equal(count.level, 'kunta');
    const shops = conditions.render(...input(STATS.slice(0, 1)), { shops: 5 });
    assert.deepEqual(shops.count, { opacity: layerOpacity(2), level: 'kunta' });
  });

  test('fewer conditions remove the extra layers; one condition has no outline', () => {
    const { map, layers, zoneOutline } = fakeMap();
    const conditions = createConditions({ map, manifest: MANIFEST, ids: IDS, zoneOutline });
    conditions.render(...input(STATS), {});
    const { legend } = conditions.render(...input(STATS.slice(0, 1)), {});
    assert.deepEqual(
      layers.map((l) => l.id),
      ['pno-fill', 'cond-0', 'pno-nodata', 'pno-line', 'pno-selected'],
    );
    assert.equal(legend.classes.length, 2);
  });
});
