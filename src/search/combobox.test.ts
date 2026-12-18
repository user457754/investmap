import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { enterChoice, escapeAction, moveActive, searchable } from './combobox.ts';

describe('search box keys', () => {
  it('arrow keys move through the suggestions and wrap around', () => {
    assert.equal(moveActive(-1, 3, 1), 0);
    assert.equal(moveActive(0, 3, 1), 1);
    assert.equal(moveActive(2, 3, 1), 0);
    assert.equal(moveActive(-1, 3, -1), 2);
    assert.equal(moveActive(0, 3, -1), 2);
    assert.equal(moveActive(0, 0, 1), -1);
  });

  it('Enter chooses the active suggestion, or the first', () => {
    assert.equal(enterChoice(1, 3), 1);
    assert.equal(enterChoice(-1, 3), 0);
    assert.equal(enterChoice(-1, 0), -1);
  });

  it('Escape closes the list first, then clears the text', () => {
    assert.equal(escapeAction(true, '401'), 'close');
    assert.equal(escapeAction(false, '401'), 'clear');
    assert.equal(escapeAction(false, ''), 'none');
  });

  it('a code digit or two letters are enough to search', () => {
    assert.equal(searchable('4'), true);
    assert.equal(searchable('h'), false);
    assert.equal(searchable(' he '), true);
    assert.equal(searchable(''), false);
  });
});
