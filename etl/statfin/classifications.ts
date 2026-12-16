// The Statistics Finland classifications the ETL uses, and their download from the open
// classification service. Each one is stored whole, as one JSON response, and recorded with a
// source entry like a table.
//
// - area classifications (`items`): their items with the postal code lists in explanatory notes;
// - correspondences: their maps, e.g. municipality -> region of the geometry vintage.

import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { request, type RequestOptions } from '../http.ts';
import type { SourceEntry } from './download.ts';

export interface ClassificationEntry {
  /** Classification service id, e.g. `alue_43_20260625`, or `a#b` for a correspondence. */
  id: string;
  kind: 'items' | 'correspondence';
}

export const CLASSIFICATION_HOST = 'api.stat.fi';
const API = `https://${CLASSIFICATION_HOST}/classificationservice/open/api/classifications/v2`;

/** The quarterly price areas of 15is. */
export const PRICE_AREAS = 'alue_43_20260625';
/** The rent areas of 15fa. */
export const RENT_AREAS = 'alue_44_20260101';

/** Municipality -> region correspondence of a geometry vintage. */
export function regionCorrespondence(vintage: number): string {
  return `kunta_1_${vintage}0101#maakunta_1_${vintage}0101`;
}

/** Every classification the ETL downloads for a geometry vintage. */
export function classificationsFor(vintage: number): ClassificationEntry[] {
  return [
    { id: PRICE_AREAS, kind: 'items' },
    { id: RENT_AREAS, kind: 'items' },
    { id: regionCorrespondence(vintage), kind: 'correspondence' },
  ];
}

export function classificationUrl(entry: ClassificationEntry): string {
  if (entry.kind === 'items') {
    return `${API}/classifications/${encodeURIComponent(entry.id)}/classificationItems?content=data&meta=max&lang=fi&format=json`;
  }
  return `${API}/correspondenceTables/${encodeURIComponent(entry.id)}/maps?format=json`;
}

/** The file name in the cache and in a release, e.g. `kunta_1_20260101-maakunta_1_20260101.json`. */
export function classificationFile(id: string): string {
  return `${id.replaceAll('#', '-')}.json`;
}

export interface DownloadedClassification {
  source: SourceEntry;
  path: string;
  /** Number of items or maps in the response. */
  items: number;
}

/**
 * A correspondence response lists its map URLs in a different order on every request. It is
 * stored sorted, so that an unchanged correspondence keeps its SHA-256 between runs.
 */
export function canonicalMaps(json: unknown[]): Uint8Array {
  if (!json.every((x) => typeof x === 'string')) {
    throw new Error('the correspondence is not a list of map URLs');
  }
  return Buffer.from(JSON.stringify([...json].sort()), 'utf8');
}

/**
 * Download one classification into `<cacheDir>/classifications/`. The response must be a
 * non-empty JSON list; it is written to `<file>.part` and renamed only after that check.
 * Item lists are stored as downloaded, correspondences sorted (see `canonicalMaps`).
 */
export async function downloadClassification(
  entry: ClassificationEntry,
  options: RequestOptions & { now: () => Date; cacheDir: string },
): Promise<DownloadedClassification> {
  const url = classificationUrl(entry);
  if (new URL(url).host !== CLASSIFICATION_HOST) throw new Error(`${entry.id}: unexpected host`);
  let body: Uint8Array;
  try {
    body = await request(url, async (res) => new Uint8Array(await res.arrayBuffer()), options);
  } catch (error) {
    throw new Error(`${entry.id}: download failed: ${(error as Error).message}`, { cause: error });
  }

  const path = join(options.cacheDir, 'classifications', classificationFile(entry.id));
  const part = `${path}.part`;
  let items: number;
  try {
    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(body).toString('utf8'));
    } catch {
      throw new Error('the response is not JSON');
    }
    if (!Array.isArray(json) || json.length === 0) {
      throw new Error('the response is not a non-empty JSON list');
    }
    items = json.length;
    if (entry.kind === 'correspondence') body = canonicalMaps(json);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(part, body);
    renameSync(part, path);
  } catch (error) {
    rmSync(part, { force: true });
    throw new Error(`${entry.id}: ${(error as Error).message} (${url})`, { cause: error });
  }

  const source: SourceEntry = {
    table: entry.id,
    kind: 'classification',
    url,
    bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
    fetchedAt: options.now().toISOString(),
  };
  return { source, path, items };
}
