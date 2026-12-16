// Downloads a discovered table as one complete .px file into the local cache and records its
// source entry. The file is written to `<file>.part` and renamed only after it has been checked,
// so the cache never holds a partial file under the final name.

import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { request, type RequestOptions } from '../http.ts';
import type { Discovered } from './discover.ts';

export interface SourceEntry {
  /** Table id, or the classification id for a classification. */
  table: string;
  /** Absent for tables. */
  kind?: 'table' | 'classification';
  url: string;
  /** The listing's `updated` time; classifications have none. */
  updated?: string;
  bytes: number;
  sha256: string;
  /** ISO 8601 time the download finished. */
  fetchedAt: string;
  /** The Paavo publication year. */
  publicationYear?: number;
}

export interface DownloadOptions extends RequestOptions {
  /** Injected clock for `fetchedAt`. */
  now: () => Date;
  /** Root of the table cache, e.g. `.cache/statfin`. */
  cacheDir: string;
}

export interface Downloaded {
  source: SourceEntry;
  /** Path of the cached file. */
  path: string;
  body: Uint8Array;
}

/** The cache path of a table file: `<cacheDir>/<database>/<folder>/<file>`. */
export function cachePath(cacheDir: string, found: Discovered): string {
  return join(cacheDir, found.table.database, found.folder, found.file);
}

export async function download(found: Discovered, options: DownloadOptions): Promise<Downloaded> {
  const id = found.table.id;
  let body: Uint8Array;
  try {
    body = await request(
      found.url,
      async (res) => new Uint8Array(await res.arrayBuffer()),
      options,
    );
  } catch (error) {
    throw new Error(`${id}: download failed: ${(error as Error).message}`, { cause: error });
  }

  const path = cachePath(options.cacheDir, found);
  const part = `${path}.part`;
  try {
    if (body.length === 0) throw new Error('empty response');
    if (Buffer.from(body.buffer, body.byteOffset, body.byteLength).indexOf('DATA=') < 0) {
      throw new Error('the response is not a PC-Axis file (no DATA=)');
    }
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(part, body);
    renameSync(part, path);
  } catch (error) {
    rmSync(part, { force: true });
    throw new Error(`${id}: ${(error as Error).message} (${found.url})`, { cause: error });
  }

  const source: SourceEntry = {
    table: id,
    url: found.url,
    updated: found.updated,
    bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
    fetchedAt: options.now().toISOString(),
  };
  if (found.publicationYear !== undefined) source.publicationYear = found.publicationYear;
  return { source, path, body };
}
