import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DWELLING_TYPES, METRIC_IDS, UNITS } from '../core/map-metrics.ts';
import { dwellingLabel, formatNumber, formatValue, metricLabel, unitText } from './format.ts';

const fi = new Intl.NumberFormat('fi-FI', { maximumFractionDigits: 1 });

describe('formatting', () => {
  test('numbers use the Finnish format', () => {
    assert.equal(formatNumber(2140), fi.format(2140));
    assert.equal(formatNumber(1.94), fi.format(1.9));
    assert.match(formatNumber(1.9), /^1,9$/);
  });

  test('values carry their Finnish unit', () => {
    assert.equal(formatValue(2140, 'EUR/m2'), `${fi.format(2140)} €/m²`);
    assert.equal(formatValue(31_000, 'EUR/year'), `${fi.format(31_000)} €/v`);
    assert.equal(formatValue(12, 'count'), '12 kpl');
    assert.equal(formatValue(820, 'persons'), '820 hlö');
    assert.equal(formatValue(400, 'households'), '400 kotitaloutta');
    assert.equal(formatValue(500, 'dwellings'), '500 asuntoa');
  });

  test('every metric, dwelling type and unit has a text', () => {
    for (const id of METRIC_IDS) assert.ok(metricLabel(id).length > 0, id);
    for (const type of DWELLING_TYPES) assert.ok(dwellingLabel(type).length > 0, type);
    for (const unit of UNITS) assert.ok(unitText(unit).length > 0, unit);
  });
});
