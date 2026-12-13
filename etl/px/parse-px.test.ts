import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { CellState, cells, parsePx, type PxTable } from './parse-px.ts';

const here = import.meta.dirname;
const fixture = (name: string): Uint8Array => readFileSync(join(here, 'fixtures', name));
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A minimal UTF-8 table with dimensions A and B and the given DATA section. */
function table(data: string, a = ['a1', 'a2'], b = ['b1', 'b2', 'b3']): Uint8Array {
  const list = (xs: string[]): string => xs.map((x) => `"${x}"`).join(',');
  return utf8(
    [
      'CODEPAGE="utf-8";',
      'STUB="A";',
      'HEADING="B";',
      `VALUES("A")=${list(a)};`,
      `VALUES("B")=${list(b)};`,
      `DATA=\n${data};\n`,
    ].join('\n'),
  );
}

function stateNames(t: PxTable): string[] {
  const names = Object.fromEntries(Object.entries(CellState).map(([k, v]) => [v, k]));
  return [...t.states].map((s) => names[s] ?? `?${s}`);
}

describe('decoding', () => {
  test('Archived table in ISO-8859-15: the label is decoded by the declared code page', () => {
    // Built from a latin1 string so no file in the repository depends on an editor's encoding.
    // ISO-8859-15 differs from ISO-8859-1 at 0xA4 (€ instead of ¤).
    const text = [
      'CODEPAGE="iso-8859-15";',
      'STUB="Kunta";',
      'HEADING="Yksikkö";',
      'VALUES("Kunta")="Hämeenlinna";',
      'VALUES("Yksikkö")="\xa4/m2";',
      'DATA=\n1;\n',
    ].join('\n');
    const t = parsePx(Buffer.from(text, 'latin1'));
    assert.equal(t.codepage, 'iso-8859-15');
    assert.deepEqual(t.dims[0]?.labels, ['Hämeenlinna']);
    assert.equal(t.dims[1]?.name, 'Yksikkö');
    assert.deepEqual(t.dims[1]?.labels, ['€/m2']);
  });

  test('No code page: the PC-Axis default iso-8859-1 is used', () => {
    const text = [
      'STUB="Kunta";',
      'HEADING="Tiedot";',
      'VALUES("Kunta")="Hämeenlinna";',
      'VALUES("Tiedot")="Määrä";',
      'DATA=\n1;\n',
    ].join('\n');
    const t = parsePx(Buffer.from(text, 'latin1'));
    assert.equal(t.codepage, 'iso-8859-1');
    assert.deepEqual(t.dims[0]?.labels, ['Hämeenlinna']);
    assert.deepEqual(t.dims[1]?.labels, ['Määrä']);
  });

  test('Byte order mark: parsing succeeds and the first keyword is read', () => {
    const bytes = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...utf8('CHARSET="ANSI";\n'),
      ...table('1 2 3 4 5 6'),
    ]);
    const t = parsePx(bytes);
    assert.deepEqual(t.meta.get('CHARSET'), ['ANSI']);
    assert.deepEqual([...t.meta.keys()][0], 'CHARSET');
    assert.equal(t.states.length, 6);
  });

  test('an unknown code page is rejected and named', () => {
    const bytes = utf8('CODEPAGE="ibm-437";\nSTUB="A";\nVALUES("A")="x";\nDATA=\n1;\n');
    assert.throws(() => parsePx(bytes), /CODEPAGE: unsupported code page "ibm-437"/);
  });

  test('invalid UTF-8 in a utf-8 file is rejected', () => {
    const bytes = new Uint8Array([
      ...utf8('CODEPAGE="utf-8";\nSTUB="A";\nVALUES("A")="'),
      0xe4,
      ...utf8('";\nDATA=\n1;\n'),
    ]);
    assert.throws(() => parsePx(bytes));
  });
});

describe('header and dimensions', () => {
  const t = parsePx(fixture('13mu-sample.px'));

  test('Postal code dimension: 13mu-shaped dimensions in data order with variable codes', () => {
    assert.deepEqual(
      t.dims.map((d) => d.name),
      ['Vuosi', 'Postinumero', 'Talotyyppi', 'Tiedot'],
    );
    const postal = t.dims[1];
    assert.equal(postal?.variableCode, 'postinumeroalue_4_20220101');
    assert.deepEqual(postal?.codes, ['00100', '00120']);
    assert.equal(postal?.labels[0], '00100  Helsinki keskusta - Etu-Töölö (Helsinki)');
    assert.deepEqual(
      t.dims.map((d) => d.isTime),
      [true, false, false, false],
    );
    assert.equal(t.dims[3]?.variableCode, 'contentscode');
  });

  test('Swedish and English variants: only the default language is kept', () => {
    const type = t.dims[2];
    assert.equal(type?.name, 'Talotyyppi');
    assert.deepEqual(type?.labels, ['Kerrostalo yksiöt', 'Kerrostalo kaksiot']);
    assert.ok(t.meta.has('DESCRIPTION'));
    assert.match(t.meta.get('DESCRIPTION')?.[0] ?? '', /^13mu -- Vanhojen/);
    assert.ok(![...t.sub.keys()].some((k) => k.includes('Hustyp') || k.includes('År')));
  });

  test('multi-line quoted lists and continued strings are joined', () => {
    assert.deepEqual(t.dims[0]?.labels, ['2024', '2025']);
    assert.equal(
      t.dims[3]?.labels[1],
      'Kauppojen lukumäärä, varainsiirtoverotiedot vuodesta 2020 alkaen',
    );
    assert.match(
      t.sub.get('VALUENOTE("Tiedot","Neliöhinta (EUR/m2)")')?.[0] ?? '',
      /tasoitettu laskemiseen\.$/,
    );
  });

  test('a ";" inside a quoted string does not end the statement', () => {
    assert.match(t.meta.get('NOTE')?.[0] ?? '', /esittää; ei julkaista$/);
  });

  test('bare tokens and TLIST are read', () => {
    assert.deepEqual(t.meta.get('DECIMALS'), ['0']);
    assert.deepEqual(t.sub.get('TIMEVAL("Vuosi")'), ['TLIST(A1)', '2024', '2025']);
  });

  test('Code with trailing spaces: codes are trimmed, labels are kept', () => {
    const a = parsePx(fixture('archived-sample.px'));
    assert.deepEqual(a.dims[0]?.codes, ['Sodankylä', 'Utsjoki']);
    assert.deepEqual(a.dims[0]?.labels, ['Sodankylä', 'Utsjoki']);
  });

  test('Table without variable codes: parsing succeeds and no dimension has one', () => {
    const a = parsePx(fixture('archived-sample.px'));
    assert.equal(a.dims.length, 2);
    for (const d of a.dims) assert.equal(d.variableCode, undefined);
    assert.equal(a.dims[1]?.isTime, true);
  });

  test('without CODES the labels are the codes', () => {
    const d = parsePx(table('1 2 3 4 5 6', [' a1 ', 'a2'])).dims[0];
    assert.deepEqual(d?.codes, ['a1', 'a2']);
  });

  test('CODES and VALUES of different length are rejected', () => {
    const bytes = utf8('STUB="A";\nVALUES("A")="x","y";\nCODES("A")="1";\nDATA=\n1 2;\n');
    assert.throws(() => parsePx(bytes), /CODES\("A"\): 1 codes for 2 values/);
  });

  test('a dimension without VALUES is rejected and named', () => {
    assert.throws(() => parsePx(utf8('STUB="A";\nDATA=\n1;\n')), /VALUES\("A"\): missing/);
  });

  test('a file without DATA is rejected', () => {
    assert.throws(() => parsePx(utf8('STUB="A";\nVALUES("A")="x";\n')), /no DATA keyword/);
  });
});

describe('data', () => {
  test('Cell coordinates: the last dimension changes fastest', () => {
    const t = parsePx(table('1 2 3\n4 5 6'));
    const all = [...cells(t)];
    assert.equal(all.length, 6);
    const cell = all.find((c) => c.index[0] === 1 && c.index[1] === 0);
    assert.equal(cell?.value, 4);
    assert.deepEqual(all[5], { index: [1, 2], value: 6, state: CellState.ok });
  });

  test('Truncated file: the error states both cell counts', () => {
    assert.throws(() => parsePx(table('1 2 3 4 5')), /DATA: 5 cells, .* multiply to 6/);
  });

  test('too many cells are rejected', () => {
    assert.throws(() => parsePx(table('1 2 3 4 5 6 7')), /more cells than .* \(6\)/);
  });

  test('a DATA section without the closing ";" is rejected', () => {
    const bytes = utf8('STUB="A";\nVALUES("A")="x","y";\nDATA=\n1 2\n');
    assert.throws(() => parsePx(bytes), /missing the closing ";"/);
  });

  test('Suppressed and missing cells: markers become states without values', () => {
    const t = parsePx(table('2140 "..." "." ".." 7 8'));
    assert.deepEqual(stateNames(t).slice(0, 4), ['ok', 'suppressed', 'missing', 'missing']);
    assert.equal(t.values[0], 2140);
    for (const i of [1, 2, 3]) assert.ok(Number.isNaN(t.values[i]));
  });

  test('Unknown marker: parsing fails and names the marker and the cell', () => {
    assert.throws(() => parsePx(table('1 2 "-" 4 5 6')), /unknown marker "-" at cell 3/);
  });

  test('Negative change: a negative number stays an ok value', () => {
    const t = parsePx(table('-1 -0.5 1e3 0 +2 .5'));
    assert.deepEqual([...t.values], [-1, -0.5, 1000, 0, 2, 0.5]);
    assert.ok(stateNames(t).every((s) => s === 'ok'));
  });

  test('an unquoted non-number is rejected and named', () => {
    assert.throws(() => parsePx(table('1 2 ... 4 5 6')), /"\.\.\." at cell 3 is not a number/);
    assert.throws(() => parsePx(table('1 2 0x10 4 5 6')), /"0x10" at cell 3 is not a number/);
  });

  test('the 13mu-shaped fixture has all cells with their states', () => {
    const t = parsePx(fixture('13mu-sample.px'));
    assert.equal(t.states.length, 16);
    const counts = { ok: 0, coarse: 0, suppressed: 0, missing: 0 } as Record<string, number>;
    for (const s of stateNames(t)) counts[s] = (counts[s] ?? 0) + 1;
    assert.deepEqual(counts, { ok: 11, coarse: 0, suppressed: 1, missing: 4 });
    // 2025, 00100, Kerrostalo yksiöt, Neliöhinta
    const c = [...cells(t)].find((x) => x.index.join() === '1,0,0,0');
    assert.equal(c?.value, 6905);
  });
});
