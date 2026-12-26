import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { Map as MapLibreMap } from 'maplibre-gl';

import { STATE_OK, STATE_SUPPRESSED } from '../core/classify.ts';
import type { DataManifest } from '../core/data-manifest.ts';
import type { LayerDistances } from '../core/distance-layers.ts';
import { statKey, type StatChoice } from '../core/filters.ts';
import type { Level } from '../core/level.ts';
import type { StatData } from '../filters/values.ts';
import {
  COVER,
  createConditions,
  evaluate,
  limitText,
  placeText,
  rangeText,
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
  metrics: {},
  default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
};

const PRICE: StatChoice = {
  selection: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
  max: 2500,
};
const INCOME: StatChoice = {
  selection: { metric: 'income_median', dwellingType: 'flat2', period: '2024' },
  min: 26606,
};
const IDS = [10, 11, 12, 13];
const OK = [STATE_OK, STATE_OK, STATE_OK, STATE_OK];
const STATS: StatCondition[] = [
  { choice: PRICE, values: { v: [2000, 2500, 3000, null], s: OK }, zones: null },
  {
    choice: INCOME,
    values: {
      v: [30000, 20000, 30000, 30000],
      s: [STATE_OK, STATE_OK, STATE_SUPPRESSED, STATE_OK],
    },
    zones: null,
  },
];
const [price, income] = STATS as [StatCondition, StatCondition];

/** The conditions and their loaded values, as the app passes them. */
const view = (stats: StatCondition[], layers: LayerDistances = {}, level: Level = 'pno') => ({
  level,
  manifest: MANIFEST,
  ids: IDS,
  conditions: stats.map((s) => s.choice),
  data: new Map<string, StatData>(
    stats.map(({ choice, values, zones }) => [statKey(choice.selection), { values, zones }]),
  ),
  layers,
});

interface FakeLayer {
  id: string;
  type: string;
  source: string;
  filter?: unknown;
}

/** Enough of a MapLibre map to follow the layers, their order and filters. */
function setup() {
  const layers: FakeLayer[] = [];
  for (const kind of ['fill', 'line']) {
    for (const level of ['kunta', 'pno']) {
      const [a, b] = kind === 'fill' ? ['fill', 'nodata'] : ['line', 'selected'];
      layers.push({ id: `${level}-${a}`, type: kind, source: level });
      layers.push({ id: `${level}-${b}`, type: kind, source: level });
    }
  }
  const find = (id: string) => layers.find((l) => l.id === id);
  const map = {
    getStyle: () => ({ layers }),
    getLayer: find,
    addLayer(spec: FakeLayer, before?: string) {
      const at = before ? layers.findIndex((l) => l.id === before) : layers.length;
      assert.ok(at >= 0, `no layer ${before}`);
      layers.splice(at, 0, { ...spec });
    },
    removeLayer: (id: string) => {
      layers.splice(
        layers.findIndex((l) => l.id === id),
        1,
      );
    },
    setFilter(id: string, filter: unknown) {
      const l = find(id);
      if (l) l.filter = filter;
    },
  };
  const outlined: (OutlineMode | null)[] = [];
  const conditions = createConditions({
    map: map as unknown as MapLibreMap,
    zoneOutline: { set: (mode) => void outlined.push(mode) },
  });
  const order = () => layers.map((l) => l.id);
  return { conditions, find, order, outlined };
}

describe('conditions', () => {
  test('range ends are met; a missing or suppressed value misses the condition', () => {
    assert.deepEqual(evaluate(STATS, IDS), { met: [10], missed: [11, 12, 13] });
    assert.deepEqual(evaluate([price], IDS), { met: [10, 11], missed: [12, 13] });
    assert.deepEqual(evaluate([], IDS), { met: IDS, missed: [] });
  });

  test('the texts of a limit and of a distance', () => {
    assert.equal(plain(rangeText(PRICE)), 'enintään 2 500 €/m²');
    assert.equal(plain(rangeText(INCOME)), 'vähintään 26 606 €/v');
    assert.equal(plain(rangeText({ ...PRICE, min: 1000 })), '1 000–2 500 €/m²');
    assert.equal(rangeText({ selection: PRICE.selection }), 'ei rajaa');
    const built: StatChoice = {
      selection: { metric: 'building_year_median', dwellingType: 'flat2', period: '2026' },
      min: 1990,
    };
    assert.equal(rangeText(built), 'vähintään 1990');
    assert.equal(rangeText({ ...built, max: 2005 }), '1990–2005');
    assert.equal(`${placeText('shops')} ${limitText(5)}`, 'Ruokakauppa alle 5 km tietä pitkin');
    assert.equal(`${placeText('bus')} ${limitText(0.25)}`, 'Bussipysäkki alle 250 m tietä pitkin');
  });

  test('an area is covered once however many it misses, under the borders, and matches are outlined', () => {
    const { conditions, find, order } = setup();
    const result = conditions.render(view(STATS));
    assert.deepEqual(order(), [
      'kunta-fill',
      'kunta-nodata',
      'pno-fill',
      'pno-nodata',
      COVER,
      'kunta-line',
      'kunta-selected',
      'pno-line',
      'cond-outline',
      'pno-selected',
    ]);
    assert.deepEqual(find(COVER)?.filter, ['match', ['id'], [11, 12, 13], true, false]);
    assert.deepEqual(find('cond-outline')?.filter, ['match', ['id'], [10], true, false]);
    assert.equal(result.active, 2);
    assert.equal(result.summary, '2 ehtoa');
    assert.equal(result.matching, '1 / 4 aluetta täyttää ehdot');
    assert.deepEqual(
      result.marks.map((m) => m.kind),
      ['faded', 'outline'],
    );
  });

  test('one condition alone fades and outlines too', () => {
    const { conditions, find } = setup();
    const result = conditions.render(view([price]));
    assert.equal(result.summary, '1 ehto');
    assert.deepEqual(find(COVER)?.filter, ['match', ['id'], [12, 13], true, false]);
    assert.deepEqual(find('cond-outline')?.filter, ['match', ['id'], [10, 11], true, false]);
  });

  test('a condition without a limit, or without its values, has no effect', () => {
    const { conditions, order, outlined } = setup();
    const before = order();
    const open: StatCondition = { ...price, choice: { selection: PRICE.selection } };
    const none = { active: 0, summary: '', matching: '', marks: [] };
    assert.deepEqual(conditions.render(view([open])), none);
    assert.deepEqual(order(), before);
    assert.equal(outlined.at(-1), null);
    assert.deepEqual(conditions.render({ ...view([price]), data: new Map() }), none);
    assert.deepEqual(conditions.rows(0), []);
  });

  test('with a distance, the zone is outlined inside the areas that meet every statistic', () => {
    const { conditions, order, outlined } = setup();
    const result = conditions.render(view([price], { shops: 5 }));
    assert.deepEqual(outlined, [{ distances: { shops: 5 }, allMet: [10, 11], level: 'pno' }]);
    assert.ok(order().includes(COVER));
    assert.ok(!order().includes('cond-outline'));
    assert.equal(result.summary, '2 ehtoa');
    assert.equal(
      result.matching,
      '2 / 4 aluetta täyttää tilastoehdot (etäisyydet eivät ole mukana luvussa)',
    );
  });

  test('a distance alone covers no area itself and has no count', () => {
    const { conditions, order, outlined } = setup();
    const result = conditions.render(view([], { rail: 5 }));
    assert.ok(!order().includes(COVER));
    assert.deepEqual(outlined, [{ distances: { rail: 5 }, allMet: IDS, level: 'pno' }]);
    assert.equal(result.matching, '');
    assert.equal(result.active, 1);
  });

  test('removing the last condition leaves the map as it was', () => {
    const { conditions, order, outlined } = setup();
    const before = order();
    conditions.render(view([price], { shops: 5 }));
    conditions.render(view(STATS));
    conditions.render(view([]));
    assert.deepEqual(order(), before);
    assert.equal(outlined.at(-1), null);
  });

  test('at the other level, the cover and the outline are on its areas', () => {
    const { conditions, find } = setup();
    conditions.render(view([price]));
    conditions.render(view([price], {}, 'kunta'));
    assert.equal(find(COVER)?.source, 'kunta');
    assert.equal(find('cond-outline')?.source, 'kunta');
  });

  test('the area panel says of each condition whether the area meets it', () => {
    const { conditions } = setup();
    conditions.render(view(STATS, { shops: 5 }));
    assert.deepEqual(plain(conditions.rows(1)), [
      ['Neliöhinta, kerrostalokaksiot, 2025: enintään 2 500 €/m²', 'täyttyy (2 500 €/m²)'],
      ['Mediaanitulot, 2024: vähintään 26 606 €/v', 'ei täyty (20 000 €/v)'],
      ['Ruokakauppa alle 5 km tietä pitkin', 'kartalla'],
    ]);
    assert.equal(conditions.rows(3)[0]?.[1], 'ei tietoa');
    assert.equal(income.choice, INCOME);
  });
});
