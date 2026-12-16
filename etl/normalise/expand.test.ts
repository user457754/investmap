import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { CellState } from '../px/parse-px.ts';
import { assignAreas, type AreaMunicipality } from './assign.ts';
import { expandZoneSeries } from './expand.ts';
import { selectSeries } from './select.ts';
import { AREAS, fixtureJson, fixturePx, ZONE_SPECS, ZONE_TABLE } from './test-fixtures.ts';

const ZONE_AREAS: AreaMunicipality[] = [
  ...AREAS.map((code) => ({ code, municipality: '091' })),
  { code: '07900', municipality: '434' },
  { code: '26100', municipality: '684' },
  { code: '02700', municipality: '235' },
];
const codes = ZONE_AREAS.map((a) => a.code);

const selection = selectSeries(fixturePx('zone-sample.px'), ZONE_TABLE, ZONE_SPECS, codes);
const assignment = assignAreas({
  table: ZONE_TABLE,
  codes: selection.codes,
  labels: selection.labels,
  items: fixtureJson('classification-sample.json'),
  correspondence: fixtureJson('correspondence-sample.json'),
  areas: ZONE_AREAS,
  acknowledged: [{ table: '15is', code: '02290', reason: 'merged' }],
});
const expand = (i: number) =>
  expandZoneSeries(selection.series[i]!, selection.codes.length, assignment);
const at =
  (s: { periods: string[]; values: Float64Array; states: Uint8Array }, w: number) =>
  (period: string, index: number) => {
    const k = s.periods.indexOf(period) * w + index;
    return { value: s.values[k], state: s.states[k] };
  };

describe('zone series expansion', () => {
  test('the assignment has no problems', () => {
    assert.deepEqual(assignment.problems, []);
  });

  test('Price area value: every area of Helsinki 2 gets its value with the state coarse', () => {
    const { area } = expand(1);
    assert.equal(area.id, 'price_m2_q-flat2');
    const get = at(area, codes.length);
    for (const code of ['00130', '00140']) {
      const a = codes.indexOf(code);
      assert.deepEqual(get('2026Q3', a), { value: 6120, state: CellState.coarse });
      assert.deepEqual(area.zones?.[area.z?.[a] ?? -1], { id: '091-2', name: 'Helsinki 2' });
    }
    assert.deepEqual(get('2026Q3', 0), { value: 6600, state: CellState.coarse });
    assert.equal(area.freq, 'quarter');
    assert.deepEqual(area.preliminary, ['2026Q3']);
    assert.equal(area.by, undefined);
  });

  test('Suppressed price area: its areas are suppressed for that quarter', () => {
    const get = at(expand(0).area, codes.length);
    for (const code of ['00130', '00140']) {
      const e = get('2026Q2', codes.indexOf(code));
      assert.equal(e.state, CellState.suppressed);
      assert.ok(Number.isNaN(e.value));
    }
    assert.equal(get('2026Q2', 0).state, CellState.coarse);
  });

  test('Zone value: an area of a city without price areas gets the city value', () => {
    const get = at(expand(1).area, codes.length);
    assert.deepEqual(get('2026Q1', codes.indexOf('26100')), {
      value: 2200,
      state: CellState.coarse,
    });
    // Rauma's studio price is missing in 2026Q3: the area is missing, not coarse.
    assert.equal(at(expand(0).area, codes.length)('2026Q3', codes.indexOf('26100')).state, 3);
  });

  test('Region context: a rural area is missing in the zone series, its region value is context', () => {
    const { area, region } = expand(1);
    const rural = codes.indexOf('07900');
    const e = at(area, codes.length)('2026Q3', rural);
    assert.equal(e.state, CellState.missing);
    assert.ok(Number.isNaN(e.value));

    assert.equal(region.id, 'price_m2_q-flat2-region');
    assert.equal(region.by, 'zone');
    assert.deepEqual(region.zones, [{ id: 'MK01', name: 'Uusimaa' }]);
    assert.deepEqual([...(region.z ?? [])], [0, 0, 0, 0, 0, -1, 0]);
    assert.equal(region.values.length, 3);
    assert.deepEqual(at(region, 1)('2026Q3', region.z?.[rural] ?? -1), {
      value: 4220,
      state: CellState.ok,
    });
    assert.deepEqual(region.preliminary, ['2026Q3']);
  });
});
