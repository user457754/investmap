import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { isPostalCode, parsePostalCode, postalCodeFromNumber } from './postal-code.ts';

describe('postal codes are five-digit strings', () => {
  test('Helsinki city centre is the string 00100', () => {
    const code = parsePostalCode('00100');
    assert.equal(code, '00100');
    assert.equal(typeof code, 'string');
  });
});

describe('parsePostalCode: text is validated, not repaired', () => {
  test('surrounding whitespace is removed', () => {
    assert.equal(parsePostalCode(' 00100 '), '00100');
    assert.equal(parsePostalCode('\t33100\n'), '33100');
  });

  test('short text is rejected, not padded', () => {
    assert.throws(() => parsePostalCode('100'), { name: 'RangeError', message: /"100"/ });
  });

  for (const bad of ['0010A', '001000', '', '   ', '00 100', '-0100', '１２３４５']) {
    test(`rejects ${JSON.stringify(bad)} and names it`, () => {
      assert.throws(() => parsePostalCode(bad), {
        name: 'RangeError',
        message: new RegExp(escape(JSON.stringify(bad))),
      });
    });
  }

  test('non-string input is a TypeError', () => {
    assert.throws(() => parsePostalCode(100 as unknown as string), { name: 'TypeError' });
  });
});

describe('postalCodeFromNumber: numbers are padded to five digits', () => {
  test('100 becomes 00100', () => {
    assert.equal(postalCodeFromNumber(100), '00100');
  });

  test('range ends', () => {
    assert.equal(postalCodeFromNumber(0), '00000');
    assert.equal(postalCodeFromNumber(99999), '99999');
  });

  for (const bad of [100000, -1, 100.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    test(`rejects ${String(bad)} and names it`, () => {
      assert.throws(() => postalCodeFromNumber(bad), {
        name: 'RangeError',
        message: new RegExp(escape(String(bad))),
      });
    });
  }

  test('non-number input is a TypeError', () => {
    assert.throws(() => postalCodeFromNumber('100' as unknown as number), { name: 'TypeError' });
  });
});

describe('isPostalCode: validity check without an error', () => {
  test('only 00100 is valid among mixed values', () => {
    const values: unknown[] = ['00100', '100', 100, null, undefined, ' 00100', {}];
    assert.deepEqual(values.filter(isPostalCode), ['00100']);
  });
});

describe('sort order', () => {
  test('string sort equals numeric order', () => {
    const codes = ['33100', '00100', '02100'].map(parsePostalCode);
    assert.deepEqual([...codes].sort(), ['00100', '02100', '33100']);
    const byNumber = [...codes].sort((a, b) => Number(a) - Number(b));
    assert.deepEqual([...codes].sort(), byNumber);
  });
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
