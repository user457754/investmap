import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';

import { parseCsvLine, readCsv, readCsvColumns } from './csv.ts';

const HEADER = 'X,Y,building_key,completion_date,main_purpose,apartment_count';

function gzipped(text: string): Readable {
  return Readable.from([gzipSync(Buffer.from(text, 'utf8'))]);
}

async function readAll(text: string, columns: readonly string[]): Promise<string[][]> {
  const rows: string[][] = [];
  for await (const row of readCsvColumns(gzipped(text), columns)) rows.push(row);
  return rows;
}

test('yields only the asked columns, in the asked order, with quoted and empty fields', async () => {
  const text = [
    HEADER,
    '339605,6830033,a1,1904/02/29,http://uri.suomi.fi/codelist/rytj/avoin_rakennusluokitus/code/05,"3"',
    '238600,6790783,"b,2",,"06","say ""hi"""',
    '',
  ].join('\r\n');
  const rows = await readAll(text, ['apartment_count', 'X', 'completion_date', 'building_key']);
  assert.deepEqual(rows, [
    ['3', '339605', '1904/02/29', 'a1'],
    ['say "hi"', '238600', '', 'b,2'],
  ]);
});

test('a header starting with a byte order mark is read', async () => {
  const rows = await readAll(`\uFEFF${HEADER}\n1,2,k,,05,0\n`, ['X']);
  assert.deepEqual(rows, [['1']]);
});

test('a missing column fails naming it', async () => {
  await assert.rejects(
    readAll(`${HEADER}\n1,2,k,,05,0\n`, ['X', 'heating_energy_source', 'life_cycle_state']),
    /lacks column\(s\): heating_energy_source, life_cycle_state/,
  );
});

test('an optional column is read when present and empty when the file lacks it', async () => {
  const rows: string[][] = [];
  const input = Readable.from([Buffer.from('a,b\n1,2\n')]);
  for await (const row of readCsv(input, ['a'], ['c', 'b'])) rows.push(row);
  assert.deepEqual(rows, [['1', '', '2']]);
});

test('an unbalanced quote fails naming the line', async () => {
  await assert.rejects(
    readAll(`${HEADER}\n1,2,k,,05,0\n3,4,"open,,05,0\n`, ['X']),
    /CSV line 3: unbalanced quote/,
  );
});

test('a record with the wrong number of fields fails', async () => {
  await assert.rejects(
    readAll(`${HEADER}\n1,2,k\n`, ['X']),
    /CSV line 2: 3 fields, the header has 6/,
  );
});

test('an empty stream fails', async () => {
  await assert.rejects(readAll('', ['X']), /no header/);
});

test('parseCsvLine: an empty last field and text after a closing quote', () => {
  assert.deepEqual(parseCsvLine('a,,"",', 1), ['a', '', '', '']);
  assert.throws(() => parseCsvLine('"a"b,c', 7), /CSV line 7: text after a closing quote/);
  assert.throws(() => parseCsvLine('a"b,c', 8), /CSV line 8: quote inside an unquoted field/);
});
