// Streaming reader for large CSV files: the gzipped building package and the files of a GTFS
// timetable. The format is RFC 4180 with one record per line: fields separated by `,`, a field
// either bare or wrapped in `"` with `""` for a quote inside it. Quoted newlines are not expected
// in these files, so a line whose quotes do not balance fails the run instead of being joined with
// the next one.
//
// The reader checks the header for the columns the caller needs and yields, for each record, only
// those values in the order asked for. Values stay strings; the caller parses what it uses.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';

/** Splits one CSV line into its fields. `lineNumber` (from 1) only goes into error messages. */
export function parseCsvLine(line: string, lineNumber: number): string[] {
  if (!line.includes('"')) return line.split(',');
  const fields: string[] = [];
  let i = 0;
  for (;;) {
    if (line[i] === '"') {
      let value = '';
      let j = i + 1;
      for (;;) {
        const close = line.indexOf('"', j);
        if (close < 0) throw new Error(`CSV line ${lineNumber}: unbalanced quote`);
        value += line.slice(j, close);
        if (line[close + 1] === '"') {
          value += '"';
          j = close + 2;
          continue;
        }
        i = close + 1;
        break;
      }
      fields.push(value);
      if (i === line.length) return fields;
      if (line[i] !== ',') {
        throw new Error(`CSV line ${lineNumber}: text after a closing quote at column ${i + 1}`);
      }
      i += 1;
    } else {
      const comma = line.indexOf(',', i);
      const end = comma < 0 ? line.length : comma;
      const value = line.slice(i, end);
      if (value.includes('"')) {
        throw new Error(`CSV line ${lineNumber}: quote inside an unquoted field`);
      }
      fields.push(value);
      if (comma < 0) return fields;
      i = comma + 1;
    }
  }
}

/** Reads a gzipped CSV stream like `readCsv`. */
export function readCsvColumns(
  gzipped: Readable,
  columns: readonly string[],
): AsyncGenerator<string[]> {
  return readCsv(gzipped.pipe(createGunzip()), columns);
}

/**
 * Reads a CSV stream and yields, per record, the values of `columns` in that order, then those of
 * `optional`, empty for an optional column the file lacks. Fails on a missing column (naming every
 * missing one), a record with the wrong number of fields, or a malformed line.
 */
export async function* readCsv(
  input: Readable,
  columns: readonly string[],
  optional: readonly string[] = [],
): AsyncGenerator<string[]> {
  const lines = createInterface({ input, crlfDelay: Infinity });
  let lineNumber = 0;
  let indexes: number[] | undefined;
  let width = 0;
  for await (const raw of lines) {
    lineNumber += 1;
    if (indexes === undefined) {
      const header = parseCsvLine(raw.replace(/^\uFEFF/, ''), lineNumber);
      const missing = columns.filter((name) => !header.includes(name));
      if (missing.length > 0) {
        throw new Error(`CSV header lacks column(s): ${missing.join(', ')}`);
      }
      indexes = [...columns, ...optional].map((name) => header.indexOf(name));
      width = header.length;
      continue;
    }
    if (raw === '') continue;
    const fields = parseCsvLine(raw, lineNumber);
    if (fields.length !== width) {
      throw new Error(`CSV line ${lineNumber}: ${fields.length} fields, the header has ${width}`);
    }
    // The width check above guarantees that only an absent optional column has no value.
    yield indexes.map((index) => fields[index] ?? '');
  }
  if (indexes === undefined) throw new Error('CSV stream is empty: no header');
}
