import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { parseAreasCsv } from '../../etl/geometry/areas-csv.ts';
import type { AreaIndex } from '../core/area-index.ts';
import { fold, laterWordStarts } from './fold.ts';
import { createSearchIndex, MatchKind, search, SUGGESTION_LIMIT } from './search.ts';

// The real area list, as the app gets it from the area index and the search file.
const areas = parseAreasCsv(
  readFileSync(join(import.meta.dirname, '..', '..', 'data', 'areas.csv'), 'utf8'),
);
const index: AreaIndex = {
  vintage: 2026,
  codes: areas.map((a) => a.code),
  names: areas.map((a) => a.nameFi),
  municipalities: areas.map((a) => a.municipalityFi),
};
const sv = areas.map((a) => (a.nameSv === a.nameFi ? '' : a.nameSv));
const full = createSearchIndex(index, sv);
const withoutSv = createSearchIndex(index);
const codes = (query: string, idx = full) => search(idx, query).map((m) => m.code);

describe('fold', () => {
  test('ignores case, Nordic letters and extra spaces', () => {
    assert.equal(fold('  JYVÄSKYLÄ   Keskus '), 'jyvaskyla keskus');
    assert.equal(fold('Åland Öö Éé'), 'aland oo ee');
  });

  test('finds the words after the first at spaces and hyphens', () => {
    const name = fold('Helsinki keskusta - Etu-Töölö');
    assert.deepEqual(
      laterWordStarts(name).map((i) => name.slice(i).split(/[ -]/)[0]),
      ['keskusta', 'etu', 'toolo'],
    );
  });
});

describe('Areas can be found by code, area name or municipality', () => {
  test('Postal code: 40100 suggests Jyväskylä Keskus first', () => {
    const [first] = search(full, '40100');
    assert.equal(first?.code, '40100');
    assert.equal(first?.kind, MatchKind.exactCode);
    assert.equal(index.names[first?.i ?? -1], 'Jyväskylä Keskus');
    assert.equal(index.municipalities[first?.i ?? -1], 'Jyväskylä');
  });

  test('Swedish area name: helsingfors centrum finds 00100', () => {
    const matches = search(full, 'helsingfors centrum');
    assert.ok(matches.some((m) => m.code === '00100' && m.sv));
  });

  test('without the search file, Swedish names do not match', () => {
    assert.deepEqual(codes('helsingfors centrum', withoutSv), []);
  });

  test('Municipality name: Jyväskylä areas after areas whose own name starts with the text', () => {
    const matches = search(full, 'jyväskylä');
    const kinds = matches.map((m) => m.kind);
    assert.deepEqual(
      kinds,
      [...kinds].sort((a, b) => a - b),
    );
    const names = matches.filter((m) => m.kind === MatchKind.namePrefix);
    assert.ok(names.length > 0);
    for (const m of names) assert.match(fold(index.names[m.i] ?? ''), /^jyvaskyla/);
    const byMunicipality = matches.filter((m) => m.kind === MatchKind.municipality);
    for (const m of byMunicipality) assert.equal(index.municipalities[m.i], 'Jyväskylä');
    const municipalityCodes = byMunicipality.map((m) => m.code);
    assert.deepEqual(municipalityCodes, [...municipalityCodes].sort());
  });
});

describe('Matching ignores case and Nordic letters', () => {
  test('Without ä: JYVASKYLA keskus suggests 40100 first', () => {
    assert.equal(codes('JYVASKYLA keskus')[0], '40100');
  });
});

describe('Suggestions are ranked and limited', () => {
  test('Code prefix: 401 gives at most 8 codes starting 401, in code order', () => {
    const found = codes('401');
    assert.ok(found.length > 0 && found.length <= SUGGESTION_LIMIT);
    assert.ok(found.every((c) => c.startsWith('401')));
    assert.deepEqual(found, [...found].sort());
  });

  test('an exact code comes before the codes it is a prefix of', () => {
    assert.equal(codes('40100')[0], '40100');
    assert.deepEqual(codes('4010').slice(0, 1), ['40100']);
  });

  test('Name prefix before a later word: kirkon gives 01510 before 02570', () => {
    const found = codes('kirkon');
    const a = found.indexOf('01510');
    const b = found.indexOf('02570');
    assert.ok(a >= 0 && b >= 0 && a < b, found.join(','));
    assert.equal(search(full, 'kirkon').find((m) => m.code === '02570')?.kind, MatchKind.laterWord);
  });

  test('Word after a hyphen: töölö finds 00100 and 00250', () => {
    const found = codes('töölö');
    assert.ok(found.includes('00100') && found.includes('00250'), found.join(','));
  });

  test('each area once, under its best match kind', () => {
    const found = codes('helsinki');
    assert.equal(new Set(found).size, found.length);
    assert.equal(search(full, 'helsinki')[0]?.kind, MatchKind.namePrefix);
  });

  test('at most 8 suggestions', () => {
    assert.equal(search(full, 'helsinki').length, SUGGESTION_LIMIT);
  });

  test('one letter is not enough; a digit starts code matching', () => {
    assert.deepEqual(codes('h'), []);
    assert.deepEqual(
      codes('0'),
      codes('0').filter((c) => c.startsWith('0')),
    );
    assert.ok(codes('0').length > 0);
  });

  test('text with a digit matches postal codes only', () => {
    assert.deepEqual(codes('helsinki 1'), []);
  });

  test('No match: qqq gives no suggestion', () => {
    assert.deepEqual(codes('qqq'), []);
  });

  test('empty or blank text gives no suggestion', () => {
    assert.deepEqual(codes('   '), []);
  });
});
