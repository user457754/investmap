import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  codeUri,
  DISTRICT_HEATING,
  LEFT_OUT_LIFE_CYCLES,
  NEW_BUILDING,
  parseCode,
  PLANNED,
  RESIDENTIAL_PURPOSES,
  STARTED,
} from './codes.ts';

const RYTJ = 'http://uri.suomi.fi/codelist/rytj';

test('main purpose: 05 and 06 are residential, others are not', () => {
  const purpose = (code: string) =>
    parseCode('mainPurpose', `${RYTJ}/avoin_rakennusluokitus/code/${code}`, 'test');
  assert.equal(purpose('05'), '05');
  assert.ok(RESIDENTIAL_PURPOSES.has(purpose('05') ?? ''));
  assert.ok(RESIDENTIAL_PURPOSES.has(purpose('06') ?? ''));
  assert.ok(!RESIDENTIAL_PURPOSES.has(purpose('03') ?? ''));
  assert.ok(!RESIDENTIAL_PURPOSES.has(purpose('07') ?? ''));
});

test('life cycle: 04 to 07 are left out, 03 and 99 stay', () => {
  const state = (code: string) =>
    parseCode('lifeCycle', `http://uri.suomi.fi/codelist/rakrek/rakelinvaih/code/${code}`, 'test');
  for (const code of ['04', '05', '06', '07'])
    assert.ok(LEFT_OUT_LIFE_CYCLES.has(state(code) ?? ''));
  for (const code of ['03', '99']) assert.ok(!LEFT_OUT_LIFE_CYCLES.has(state(code) ?? ''));
});

test('heating source: 01 is district heating; four-digit codes and empty values parse', () => {
  const heating = (value: string) => parseCode('heatingSource', value, 'test');
  assert.equal(heating(`${RYTJ}/lammitysenergianlahde/code/01`), DISTRICT_HEATING);
  assert.equal(heating(`${RYTJ}/lammitysenergianlahde/code/1101`), '1101');
  assert.equal(heating(''), null);
  assert.equal(parseCode('heatingSource', null, 'test'), null);
});

test('construction action 01 and statuses 1 and 2', () => {
  assert.equal(
    parseCode('constructionAction', `${RYTJ}/Rakentamistoimenpide/code/01`, 'test'),
    NEW_BUILDING,
  );
  assert.equal(
    parseCode('constructionStatus', `${RYTJ}/rakkohteen-toimenpiteen-tila/code/1`, 'test'),
    PLANNED,
  );
  assert.equal(
    parseCode('constructionStatus', `${RYTJ}/rakkohteen-toimenpiteen-tila/code/2`, 'test'),
    STARTED,
  );
});

test('codeUri writes the URI parseCode reads', () => {
  assert.equal(codeUri('mainPurpose', '06'), `${RYTJ}/avoin_rakennusluokitus/code/06`);
  assert.equal(parseCode('mainPurpose', codeUri('mainPurpose', '06'), 'test'), '06');
});

test('an unexpected prefix fails naming the list, the value and the place', () => {
  assert.throws(
    () =>
      parseCode(
        'mainPurpose',
        'https://uri.suomi.fi/codelist/rytj/avoin_rakennusluokitus/code/05',
        'line 7',
      ),
    /line 7: unexpected mainPurpose value "https:\/\/uri.suomi.fi\/.*", expected http:\/\/uri.suomi.fi\/codelist\/rytj\/avoin_rakennusluokitus\/code\/<code>/,
  );
  assert.throws(
    () => parseCode('heatingSource', `${RYTJ}/avoin_rakennusluokitus/code/05`, 'x'),
    /unexpected heatingSource/,
  );
  assert.throws(() => parseCode('lifeCycle', '03', 'x'), /unexpected lifeCycle value "03"/);
  assert.throws(
    () => parseCode('mainPurpose', `${RYTJ}/avoin_rakennusluokitus/code/`, 'x'),
    /unexpected mainPurpose/,
  );
});
