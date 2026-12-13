// Fetch command: discovers, downloads and parses every registered Statistics Finland table.
//
//   .cache/statfin/<database>/<folder>/<file>   the downloaded .px files
//   .cache/statfin/sources.json                 one source entry per table, written only when
//                                               every table succeeded
//
// Prints one line per table and exits non-zero if any table fails.
//
// Usage: npm run etl:fetch

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { RequestOptions } from './http.ts';
import { CellState, parsePx } from './px/parse-px.ts';
import { discoverTable, listingFetcher } from './statfin/discover.ts';
import { download, type SourceEntry } from './statfin/download.ts';
import { TABLES, type TableEntry } from './statfin/tables.ts';

export interface FetchTablesOptions extends RequestOptions {
  now: () => Date;
  /** Root of the table cache, e.g. `.cache/statfin`. */
  cacheDir: string;
  tables?: readonly TableEntry[];
  /** Receives each summary line as soon as its table is done. */
  log?: (line: string) => void;
}

export type TableResult =
  | {
      id: string;
      ok: true;
      file: string;
      source: SourceEntry;
      cells: number;
      states: Record<'ok' | 'suppressed' | 'missing', number>;
    }
  | { id: string; ok: false; error: string };

export interface FetchTablesResult {
  results: TableResult[];
  exitCode: 0 | 1;
}

export async function fetchTables(options: FetchTablesOptions): Promise<FetchTablesResult> {
  const sourcesPath = join(options.cacheDir, 'sources.json');
  // sources.json exists only after a run in which every table succeeded.
  rmSync(sourcesPath, { force: true });
  const getListing = listingFetcher(options);
  const results: TableResult[] = [];
  // One table at a time: polite to the source, and only one parsed table in memory.
  for (const table of options.tables ?? TABLES) {
    let result: TableResult;
    try {
      const found = await discoverTable(table, getListing);
      const { source, body } = await download(found, options);
      let parsed;
      try {
        parsed = parsePx(body);
      } catch (error) {
        throw new Error(`${table.id}: ${found.file}: ${(error as Error).message}`, {
          cause: error,
        });
      }
      const states = { ok: 0, suppressed: 0, missing: 0 };
      for (const s of parsed.states) {
        if (s === CellState.ok) states.ok++;
        else if (s === CellState.suppressed) states.suppressed++;
        else states.missing++;
      }
      result = {
        id: table.id,
        ok: true,
        file: found.file,
        source,
        cells: parsed.states.length,
        states,
      };
    } catch (error) {
      result = { id: table.id, ok: false, error: (error as Error).message };
    }
    results.push(result);
    options.log?.(summaryLine(result));
  }

  const ok = results.every((r) => r.ok);
  if (ok) {
    const sources = results.flatMap((r) => (r.ok ? [r.source] : []));
    mkdirSync(options.cacheDir, { recursive: true });
    writeFileSync(sourcesPath, `${JSON.stringify(sources, null, 2)}\n`);
  }
  return { results, exitCode: ok ? 0 : 1 };
}

export function summaryLine(r: TableResult): string {
  if (!r.ok) return `${r.id.padEnd(5)} FAILED  ${r.error}`;
  const mb = (r.source.bytes / 1e6).toFixed(2).padStart(6);
  const year = r.source.publicationYear !== undefined ? `  Paavo ${r.source.publicationYear}` : '';
  const n = (x: number): string => x.toLocaleString('en-US');
  return (
    `${r.id.padEnd(5)} ${r.file.padEnd(16)} ${mb} MB  ${n(r.cells).padStart(9)} cells: ` +
    `ok ${n(r.states.ok)}, suppressed ${n(r.states.suppressed)}, missing ${n(r.states.missing)}${year}`
  );
}

async function main(): Promise<void> {
  const root = join(dirname(new URL(import.meta.url).pathname), '..');
  const cacheDir = join(root, '.cache', 'statfin');
  const { exitCode, results } = await fetchTables({
    fetch: globalThis.fetch,
    now: () => new Date(),
    cacheDir,
    log: (line) => console.log(line),
  });
  const failed = results.filter((r) => !r.ok).length;
  console.log(
    failed === 0
      ? `\n${results.length} tables fetched; source entries in ${join('.cache', 'statfin', 'sources.json')}`
      : `\n${failed} of ${results.length} tables failed; no sources.json written`,
  );
  process.exitCode = exitCode;
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
