import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parsePostalCode } from '../../src/core/postal-code.ts';
import { formatAreasCsv, parseAreasCsv } from './areas-csv.ts';
import type { AreaRecord } from './validate.ts';

function area(
  code: string,
  nameFi: string,
  nameSv = nameFi,
  m: [string, string] = ['179', 'Jyväskylä'],
): AreaRecord {
  return {
    code: parsePostalCode(code),
    nameFi,
    nameSv,
    municipalityCode: m[0],
    municipalityFi: m[1],
  };
}

const RECORDS: AreaRecord[] = [
  area('40100', 'Jyväskylä Keskus', 'Jyväskylä centrum'),
  area('00100', 'Helsinki keskusta - Etu-Töölö', 'Helsingfors centrum - Främre Tölö', [
    '091',
    'Helsinki',
  ]),
  area('05800', 'Hyvinkää, sairaala-alue', 'Hyvinge, sjukhusområde', ['106', 'Hyvinkää']),
  area('99999', 'Nimi "lainausmerkeillä"', 'Namn "med citat"', ['698', 'Rovaniemi']),
];

describe('areas.csv', () => {
  test('writes a header and rows in postal code order', () => {
    const lines = formatAreasCsv(RECORDS).split('\n');
    assert.equal(lines[0], 'postal_code,name_fi,name_sv,municipality_code,municipality_fi');
    assert.equal(
      lines[1],
      '00100,Helsinki keskusta - Etu-Töölö,Helsingfors centrum - Främre Tölö,091,Helsinki',
    );
    assert.equal(lines[2], '05800,"Hyvinkää, sairaala-alue","Hyvinge, sjukhusområde",106,Hyvinkää');
    assert.equal(lines[3], '40100,Jyväskylä Keskus,Jyväskylä centrum,179,Jyväskylä');
    assert.equal(lines[4], '99999,"Nimi ""lainausmerkeillä""","Namn ""med citat""",698,Rovaniemi');
    assert.equal(lines[5], '');
  });

  test('round trip keeps every field, including commas and quotes', () => {
    const sorted = [...RECORDS].sort((a, b) => a.code.localeCompare(b.code));
    assert.deepEqual(parseAreasCsv(formatAreasCsv(RECORDS)), sorted);
  });

  test('leading zeros survive the round trip', () => {
    assert.equal(parseAreasCsv(formatAreasCsv(RECORDS))[0]?.code, '00100');
  });

  test('accepts CRLF line endings', () => {
    const crlf = formatAreasCsv(RECORDS).replaceAll('\n', '\r\n');
    assert.equal(parseAreasCsv(crlf).length, 4);
  });

  test('rejects a wrong header', () => {
    assert.throws(() => parseAreasCsv('code,name\n00100,x\n'), /header must be/);
  });

  test('rejects a short postal code', () => {
    const csv =
      'postal_code,name_fi,name_sv,municipality_code,municipality_fi\n100,a,b,091,Helsinki\n';
    assert.throws(() => parseAreasCsv(csv), /"100"/);
  });

  test('rejects rows out of order or repeated', () => {
    const header = 'postal_code,name_fi,name_sv,municipality_code,municipality_fi\n';
    assert.throws(
      () => parseAreasCsv(`${header}40100,a,b,179,J\n00100,a,b,091,H\n`),
      /line 3: 00100 is not after 40100/,
    );
    assert.throws(() => parseAreasCsv(`${header}00100,a,b,091,H\n00100,a,b,091,H\n`), /line 3/);
  });

  test('rejects a row with a wrong field count', () => {
    const csv = 'postal_code,name_fi,name_sv,municipality_code,municipality_fi\n00100,a,b,091\n';
    assert.throws(() => parseAreasCsv(csv), /line 2: expected 5 fields, got 4/);
  });
});
