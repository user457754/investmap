// data/areas.csv: one row per postal code area, in postal code order.
// RFC 4180 CSV with a header row, UTF-8, LF line endings. Fields are quoted only when needed.

import { parsePostalCode } from '../../src/core/postal-code.ts';
import type { AreaRecord } from './validate.ts';

export const AREAS_CSV_HEADER = [
  'postal_code',
  'name_fi',
  'name_sv',
  'municipality_code',
  'municipality_fi',
] as const;

export function formatAreasCsv(records: readonly AreaRecord[]): string {
  const sorted = [...records].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const lines = [AREAS_CSV_HEADER.join(',')];
  for (const r of sorted) {
    lines.push(
      [r.code, r.nameFi, r.nameSv, r.municipalityCode, r.municipalityFi].map(field).join(','),
    );
  }
  return lines.join('\n') + '\n';
}

/** Parses data/areas.csv. Fails on a wrong header, a bad row, an invalid or repeated code, or wrong order. */
export function parseAreasCsv(text: string): AreaRecord[] {
  const rows = parseCsv(text);
  const header = rows.shift();
  if (header?.join(',') !== AREAS_CSV_HEADER.join(',')) {
    throw new Error(`areas.csv: header must be ${AREAS_CSV_HEADER.join(',')}`);
  }
  const records: AreaRecord[] = [];
  rows.forEach((row, i) => {
    const line = i + 2;
    if (row.length !== AREAS_CSV_HEADER.length) {
      throw new Error(
        `areas.csv line ${line}: expected ${AREAS_CSV_HEADER.length} fields, got ${row.length}`,
      );
    }
    const [code, nameFi, nameSv, municipalityCode, municipalityFi] = row as [
      string,
      string,
      string,
      string,
      string,
    ];
    const record: AreaRecord = {
      code: parsePostalCode(code),
      nameFi,
      nameSv,
      municipalityCode,
      municipalityFi,
    };
    const prev = records.at(-1);
    if (prev && prev.code >= record.code) {
      throw new Error(`areas.csv line ${line}: ${record.code} is not after ${prev.code}`);
    }
    records.push(record);
  });
  return records;
}

function field(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cur += '"';
        i += 2;
        continue;
      }
      if (ch === '"') quoted = false;
      else cur += ch;
      i++;
      continue;
    }
    if (ch === '"' && cur === '') quoted = true;
    else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = '';
    } else cur += ch;
    i++;
  }
  if (quoted) throw new Error('areas.csv: unterminated quoted field');
  if (cur !== '' || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}
