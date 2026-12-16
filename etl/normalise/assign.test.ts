import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { assignAreas, type AreaMunicipality, type AssignInput } from './assign.ts';
import type { AcknowledgedCode } from './catalogue.ts';
import { selectSeries } from './select.ts';
import { AREAS, fixtureJson, fixturePx, ZONE_SPECS, ZONE_TABLE } from './test-fixtures.ts';

/** Helsinki (four areas), Kauniainen, rural Uusimaa (Loviisa), Åland (Mariehamn) and Rauma. */
const ZONE_AREAS: AreaMunicipality[] = [
  { code: '00100', municipality: '091' },
  { code: '00120', municipality: '091' },
  { code: '00130', municipality: '091' },
  { code: '00140', municipality: '091' },
  { code: '02700', municipality: '235' },
  { code: '07900', municipality: '434' },
  { code: '22100', municipality: '478' },
  { code: '26100', municipality: '684' },
];
const MERGED: AcknowledgedCode = { table: '15is', code: '02290', reason: 'merged into 02210' };

type Item = { code: string; explanatoryNotes: { type: string[]; includes: string[] }[] };
const items = (): Item[] => structuredClone(fixtureJson('classification-sample.json')) as Item[];
const selection = selectSeries(fixturePx('zone-sample.px'), ZONE_TABLE, ZONE_SPECS, AREAS);

function assign(over: Partial<AssignInput> = {}) {
  return assignAreas({
    table: ZONE_TABLE,
    codes: selection.codes,
    labels: selection.labels,
    items: items(),
    correspondence: fixtureJson('correspondence-sample.json'),
    areas: ZONE_AREAS,
    acknowledged: [MERGED],
    ...over,
  });
}

const zoneOf = (a: ReturnType<typeof assign>, code: string): string | undefined => {
  const i = a.z[ZONE_AREAS.findIndex((x) => x.code === code)] ?? -1;
  return i < 0 ? undefined : a.zones[i]?.id;
};

describe('area assignment', () => {
  test('zones are the price areas and cities without price areas, in table order', () => {
    const a = assign();
    assert.deepEqual(a.problems, []);
    assert.deepEqual(a.zones, [
      { id: '091-1', name: 'Helsinki 1' },
      { id: '091-2', name: 'Helsinki 2' },
      { id: '684', name: 'Rauma' },
    ]);
    assert.deepEqual(a.zoneSource, [3, 4, 5]);
    assert.deepEqual(
      { p: a.report.priceAreas, c: a.report.cities, n: a.report.none },
      { p: 5, c: 1, n: 2 },
    );
  });

  test('Price area list: the codes of 091-1 Helsinki 1 come from its list', () => {
    const a = assign();
    assert.equal(zoneOf(a, '00100'), '091-1');
    assert.equal(zoneOf(a, '00120'), '091-1');
  });

  test('Helsinki 2: the updated list wins over the original one', () => {
    const a = assign();
    assert.equal(zoneOf(a, '00130'), '091-2');
    assert.equal(zoneOf(a, '00140'), '091-2', 'only in the updated list');
  });

  test('City without price areas: an area in Rauma gets 684 Rauma', () => {
    assert.equal(zoneOf(assign(), '26100'), '684');
  });

  test('Rural area: an area of a municipality published only in its region has no area', () => {
    assert.equal(zoneOf(assign(), '07900'), undefined);
  });

  test('Listed in a neighbouring municipality: list membership comes before municipality', () => {
    const a = assign();
    assert.equal(zoneOf(a, '02700'), '091-1');
    assert.deepEqual(a.report.otherMunicipality, [
      { code: '02700', zone: '091-1', municipality: '235' },
    ]);
  });

  test('Region of an area: from the municipality -> region correspondence', () => {
    const a = assign();
    assert.deepEqual(a.regions, [{ id: 'MK01', name: 'Uusimaa' }]);
    assert.deepEqual(a.regionSource, [1]);
    const region = (code: string) => a.regionOf[ZONE_AREAS.findIndex((x) => x.code === code)];
    assert.equal(region('00100'), 0);
    assert.equal(region('07900'), 0);
    assert.equal(region('26100'), -1, 'MK04 is not in the test table');
  });

  test('Åland: no area and no region', () => {
    const a = assign();
    const i = ZONE_AREAS.findIndex((x) => x.code === '22100');
    assert.equal(a.z[i], -1);
    assert.equal(a.regionOf[i], -1);
    assert.equal(a.report.noRegion, 2);
  });

  test('Code in two price areas: the run fails naming the code and both areas', () => {
    const list = items();
    list.find((i) => i.code === '091-1')!.explanatoryNotes[0]!.includes[0] += ', 00130';
    const a = assign({ items: list });
    assert.deepEqual(a.problems, [
      '15is: postal code 00130 is in both 091-1 Helsinki 1 and 091-2 Helsinki 2',
    ]);
  });

  test('Acknowledged merged code: 02290 is reported, and fails without the acknowledgement', () => {
    const a = assign();
    assert.deepEqual(a.report.acknowledged, [
      { code: '02290', reason: 'merged into 02210', finding: 'listed but not in the geometry' },
    ]);
    assert.deepEqual(a.report.removable, []);
    assert.deepEqual(assign({ acknowledged: [] }).problems, [
      '15is: listed postal codes not in the geometry: 02290',
    ]);
  });

  test('Missing from the rent list: an unlisted area of a price-area city', () => {
    const list = items();
    const helsinki2 = list.find((i) => i.code === '091-2')!.explanatoryNotes[0]!;
    helsinki2.type = ['alkuperäinen'];
    helsinki2.includes = ['00130, 02290'];
    assert.deepEqual(assign({ items: list }).problems, [
      '15is: areas of price-area cities in none of their lists: 00140',
    ]);
    const ack = { table: '15is', code: '00140', reason: 'missing from the list' };
    const a = assign({ items: list, acknowledged: [MERGED, ack] });
    assert.deepEqual(a.problems, []);
    assert.equal(zoneOf(a, '00140'), undefined);
    assert.deepEqual(a.report.acknowledged.at(-1), {
      code: '00140',
      reason: 'missing from the list',
      finding: 'in 091 but in none of its lists',
    });
  });

  test('an acknowledgement that is no longer needed is reported as removable', () => {
    const stale = { table: '15is', code: '00999', reason: 'old' };
    assert.deepEqual(assign({ acknowledged: [MERGED, stale] }).report.removable, [stale]);
  });

  test('a price area in the table but not in the classification fails, and the reverse', () => {
    const without = items().filter((i) => i.code !== '091-2');
    assert.deepEqual(assign({ items: without }).problems, [
      '15is: price areas without a list in alue_43_20260625: 091-2',
      '15is: areas of price-area cities in none of their lists: 00130, 00140',
    ]);
    const extra = items();
    extra.push({ ...structuredClone(extra[3]!), code: '091-9' });
    assert.match(
      assign({ items: extra }).problems.join('\n'),
      /price areas of alue_43_20260625 missing from the table: 091-9/,
    );
  });

  test('strict notes: unequal lists, unknown types and bad codes are problems', () => {
    const unequal = items();
    unequal.find((i) => i.code === '091-2')!.explanatoryNotes[0]!.includes.pop();
    assert.match(
      assign({ items: unequal }).problems[0] ?? '',
      /091-2: the explanatory note is not parallel lists/,
    );
    const bad = items();
    bad.find((i) => i.code === '091-1')!.explanatoryNotes[0]!.includes[0] = '00100, 0012';
    assert.match(
      assign({ items: bad }).problems[0] ?? '',
      /091-1: not five-digit postal codes in its list: "0012"/,
    );
  });

  test('a municipality missing from the correspondence is a problem', () => {
    const corr = (fixtureJson('correspondence-sample.json') as string[]).filter(
      (u) => !u.includes('/684/'),
    );
    assert.deepEqual(assign({ correspondence: corr }).problems, [
      '15is: municipalities missing from the region correspondence: 684',
    ]);
  });
});
