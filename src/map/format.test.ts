import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { KUNTA_METRICS } from '../core/kunta-metrics.ts';
import { DWELLING_TYPES, METRIC_GROUPS, METRIC_IDS, UNITS } from '../core/map-metrics.ts';
import { fiKunta } from '../i18n/fi-kunta.ts';
import { addMessages } from '../i18n/index.ts';
import {
  dwellingLabel,
  formatBound,
  formatNumber,
  formatValue,
  groupLabel,
  metricLabel,
  unitText,
} from './format.ts';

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

  test('a year has no thousands separator, decimals or unit', () => {
    assert.equal(formatNumber(1975, 'year'), '1975');
    assert.equal(formatValue(1975, 'year'), '1975');
    assert.equal(formatValue(1974.6, 'year'), '1975');
    assert.equal(formatBound(1989, 'year'), '1989');
    assert.notEqual(formatNumber(1975), '1975');
  });

  test('every metric, group, dwelling type and unit has a text', () => {
    // The Kunta level's own statistics and groups have theirs in fi-kunta.ts, added when it loads.
    addMessages(fiKunta);
    for (const id of METRIC_IDS) assert.ok(metricLabel(id).length > 0, id);
    for (const { id } of KUNTA_METRICS) assert.ok(metricLabel(id).length > 0, id);
    for (const group of METRIC_GROUPS) assert.ok(groupLabel(group).length > 0, group);
    for (const type of DWELLING_TYPES) assert.ok(dwellingLabel(type).length > 0, type);
    for (const unit of UNITS) assert.ok(unitText(unit).length > 0, unit);
  });
});
