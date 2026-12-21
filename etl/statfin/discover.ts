// Finds the current file of each registered table from the PxWeb API v1 folder listings.
//
// Listings: GET https://pxdata.stat.fi/PxWeb/api/v1/fi/<database>/<folder> returns
// [{ id, type, text, updated }], where type "t" is a table (id = file name, text usually starts
// with "<table id> -- ") and type "l" is a folder. Files are then served by the file interface
// https://pxdata.stat.fi/database/<database>/<folder>/<file>.

import { request, type RequestOptions } from '../http.ts';
import { ARCHIVE_DATABASE, type TableEntry } from './tables.ts';

export const HOST = 'pxdata.stat.fi';
const API = `https://${HOST}/PxWeb/api/v1/fi`;
const FILES = `https://${HOST}/database`;

export interface ListingEntry {
  id: string;
  type: string;
  text: string;
  updated?: string;
}

export interface Discovered {
  table: TableEntry;
  /** The folder the file is in: the subject folder, or the year folder. */
  folder: string;
  file: string;
  url: string;
  /** The listing's `updated` time. */
  updated: string;
  /** The Paavo publication year. */
  publicationYear?: number;
}

/** Returns the listing of `<database>/<folder>` (folder may be empty for the database root). */
export type GetListing = (database: string, folder: string) => Promise<ListingEntry[]>;

export function listingUrl(database: string, folder: string): string {
  return [API, database, folder].filter((s) => s !== '').join('/');
}

export function fileUrl(database: string, folder: string, file: string): string {
  return `${FILES}/${database}/${folder}/${file}`;
}

/** Check the shape of a listing response. A format change fails here, loudly. */
export function parseListing(json: unknown, where: string): ListingEntry[] {
  if (!Array.isArray(json)) throw new Error(`listing ${where}: not a JSON array`);
  const entries: ListingEntry[] = [];
  for (const item of json as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { id, type, text, updated } = item as Record<string, unknown>;
    if (typeof id !== 'string' || typeof type !== 'string' || typeof text !== 'string') continue;
    const entry: ListingEntry = { id, type, text };
    if (typeof updated === 'string') entry.updated = updated;
    entries.push(entry);
  }
  if (!entries.some((e) => e.type === 't' || e.type === 'l')) {
    throw new Error(`listing ${where}: no table or folder entries in listing`);
  }
  return entries;
}

/**
 * The table entry whose title starts with `<id> -- `, or undefined. Matching on the title
 * finds files whose name is not `<id>.px` (Paavo, archived and renamed files). Two matches
 * are an error.
 */
export function findTable(listing: ListingEntry[], id: string): ListingEntry | undefined {
  const matches = listing.filter((e) => e.type === 't' && e.text.startsWith(`${id} -- `));
  if (matches.length > 1) {
    throw new Error(
      `${id}: ${matches.length} entries in one listing: ${matches.map((m) => m.id).join(', ')}`,
    );
  }
  return matches[0];
}

/** The latest publication year folder (a four-digit folder id), or undefined. */
export function latestYear(listing: ListingEntry[]): number | undefined {
  const years = listing
    .filter((e) => e.type === 'l' && /^\d{4}$/.test(e.id))
    .map((e) => Number(e.id));
  return years.length > 0 ? Math.max(...years) : undefined;
}

/** The table's entry in a listing: by file name when the table names one, else by title. */
function findEntry(
  listing: ListingEntry[],
  table: TableEntry,
  folder: string,
): ListingEntry | undefined {
  if (table.file === undefined) return findTable(listing, table.id);
  const file = table.file.replace('{year}', folder);
  return listing.find((e) => e.type === 't' && e.id === file);
}

/**
 * Find the current file of one registered table. `vintage` is the geometry vintage, which an
 * area-division year folder must equal. Throws an error that names the table.
 */
export async function discoverTable(
  table: TableEntry,
  getListing: GetListing,
  vintage: number,
): Promise<Discovered> {
  let folder = table.folder;
  let publicationYear: number | undefined;
  if (table.yearFolder !== undefined) {
    const year = latestYear(await getListing(table.database, ''));
    if (year === undefined) {
      const kind = table.yearFolder === 'publication' ? 'publication' : 'area-division';
      throw new Error(`${table.id}: no ${kind} year folder in ${table.database}`);
    }
    if (table.yearFolder === 'areaDivision' && year !== vintage) {
      throw new Error(
        `${table.id}: the latest area-division year in ${table.database} is ${year}, not the geometry vintage ${vintage}`,
      );
    }
    folder = String(year);
    if (table.yearFolder === 'publication') publicationYear = year;
  }

  const entry = findEntry(await getListing(table.database, folder), table, folder);
  if (!entry) {
    const where = `${table.database}/${folder}`;
    const name = table.file === undefined ? '' : ` as ${table.file.replace('{year}', folder)}`;
    if (table.yearFolder === 'publication') {
      throw new Error(`${table.id}: not in the latest Paavo publication ${where}`);
    }
    if (table.yearFolder === 'areaDivision') {
      throw new Error(`${table.id}: not in the latest area-division year ${where}${name}`);
    }
    const archived = findTable(await getListing(ARCHIVE_DATABASE, folder), table.id);
    if (archived) {
      throw new Error(
        `${table.id}: archived – no longer in ${where}, but in ${ARCHIVE_DATABASE}/${folder} as ${archived.id}`,
      );
    }
    throw new Error(`${table.id}: not found in ${where} or ${ARCHIVE_DATABASE}/${folder}`);
  }
  if (entry.updated === undefined)
    throw new Error(`${table.id}: listing entry has no updated time`);

  const found: Discovered = {
    table,
    folder,
    file: entry.id,
    url: fileUrl(table.database, folder, entry.id),
    updated: entry.updated,
  };
  if (publicationYear !== undefined) found.publicationYear = publicationYear;
  return found;
}

/**
 * A listing fetcher for one run: each listing is requested at most once, with the project user
 * agent, the shared timeout and one retry.
 */
export function listingFetcher(options: RequestOptions): GetListing {
  const cache = new Map<string, Promise<ListingEntry[]>>();
  return (database, folder) => {
    const url = listingUrl(database, folder);
    let listing = cache.get(url);
    if (!listing) {
      const where = [database, folder].filter((s) => s !== '').join('/');
      listing = request(url, (res): Promise<unknown> => res.json(), options).then((json) =>
        parseListing(json, where),
      );
      cache.set(url, listing);
    }
    return listing;
  };
}
