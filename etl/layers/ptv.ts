// Reads service locations from the Finnish Service Catalogue (Suomi.fi-palvelutietovaranto, PTV),
// open API v11. The national listing of service locations gives their ids, 1,000 a page; the
// channels themselves are then read 100 at a time by id. Only published `ServiceLocation` channels
// are kept, each once, trimmed to the fields that decide whether it is a daycare and where it is.
//
// The API is shared by every PTV user, so the reader is polite: at most 4 requests a second, and
// a busy or failing answer (429 or 5xx) or a network error waits 30 s before each of up to 4
// retries.
import { parseAreasCsv } from '../geometry/areas-csv.ts';
import { USER_AGENT } from '../http.ts';
import { municipalityList } from '../normalise/municipalities.ts';

export const PTV_API = 'https://api.palvelutietovaranto.suomi.fi/api/v11';

/** At most 4 requests a second. */
const MIN_INTERVAL_MS = 250;
const RETRIES = 4;
const RETRY_DELAY_MS = 30_000;
/** One page can be a few megabytes when its channels list many areas. */
const TIMEOUT_MS = 120_000;

export interface PtvText {
  language: string;
  value: string;
  type?: string;
}

/** A channel's address, trimmed to what places it. */
export interface PtvAddress {
  /** `Location` for a visiting address, `Postal` for a postal one. */
  type: string;
  /** EPSG:3067, as text: PTV's `latitude` holds the northing and `longitude` the easting. */
  latitude: string | null;
  longitude: string | null;
  coordinateState: string | null;
  postalCode: string | null;
  municipality: string | null;
}

export interface PtvChannel {
  id: string;
  organizationId: string | null;
  names: PtvText[];
  /** The type of name PTV shows in each language: `Name` or `AlternativeName`. */
  displayTypes: Record<string, string>;
  /** The Finnish descriptions; they can say that a place has not opened yet. */
  descriptions: string[];
  /** The ids of the services the channel is linked to, in PTV's order. */
  serviceIds: string[];
  addresses: PtvAddress[];
  /**
   * The municipality code of the first visiting (`Location`) address, else of the first address,
   * else empty.
   */
  municipality: string;
}

export interface PtvRead {
  channels: PtvChannel[];
  /** Distinct ids in the national listing. */
  listed: number;
  listingPages: number;
  /** Batch reads of channels by id, retries of missing ids included. */
  batches: number;
  /** Listed ids that no batch returned, even after one retry. */
  missing: string[];
  /** Channels read but left out: not published, or not a service location. */
  unpublished: number;
  otherType: number;
  /** Published service locations per municipality code; `''` for those without one. */
  byMunicipality: Record<string, number>;
  requests: number;
}

export interface PtvOptions {
  /** Injected so that tests never touch the network. */
  fetch: typeof fetch;
  /** Injected so that tests do not wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Milliseconds, for pacing; injected so that tests control time. */
  now?: () => number;
  base?: string;
  /** The share of listed ids that may stay unread; default 1 %. */
  maxMissingShare?: number;
  /** Called after each batch, for progress lines. */
  onBatch?: (done: number, total: number) => void;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

class RetryableError extends Error {}

/**
 * GETs JSON with pacing and retries. 429, 5xx, timeouts and network errors are retried; any other
 * failing status fails at once, naming the URL.
 */
export function pacedJson(options: PtvOptions): {
  get: (url: string) => Promise<unknown>;
  count: () => number;
} {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  let last = -Infinity;
  let requests = 0;

  const attempt = async (url: string): Promise<unknown> => {
    const wait = last + MIN_INTERVAL_MS - now();
    if (wait > 0) await sleep(wait);
    last = now();
    requests += 1;
    let res: Response;
    try {
      res = await options.fetch(url, {
        headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new RetryableError(`network error for ${url}: ${(error as Error).message}`, {
        cause: error,
      });
    }
    if (res.status === 429 || res.status >= 500) {
      throw new RetryableError(`HTTP ${res.status} for ${url}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    try {
      const body: unknown = await res.json();
      return body;
    } catch (error) {
      throw new RetryableError(`unreadable JSON for ${url}: ${(error as Error).message}`, {
        cause: error,
      });
    }
  };

  const get = async (url: string): Promise<unknown> => {
    for (let retry = 0; ; retry++) {
      try {
        return await attempt(url);
      } catch (error) {
        if (!(error instanceof RetryableError)) throw error;
        if (retry === RETRIES)
          throw new Error(`${error.message} (after ${RETRIES} retries)`, { cause: error });
        await sleep(RETRY_DELAY_MS);
      }
    }
  };
  return { get, count: () => requests };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function texts(value: unknown): PtvText[] {
  if (!Array.isArray(value)) return [];
  const out: PtvText[] = [];
  for (const item of value as unknown[]) {
    if (!isRecord(item) || typeof item.language !== 'string' || typeof item.value !== 'string') {
      continue;
    }
    const t: PtvText = { language: item.language, value: item.value };
    if (typeof item.type === 'string') t.type = item.type;
    out.push(t);
  }
  return out;
}

function address(value: unknown): PtvAddress | undefined {
  if (!isRecord(value) || typeof value.type !== 'string') return undefined;
  const street = isRecord(value.streetAddress) ? value.streetAddress : {};
  const municipality = isRecord(street.municipality) ? street.municipality : {};
  return {
    type: value.type,
    latitude: text(street.latitude),
    longitude: text(street.longitude),
    coordinateState: text(street.coordinateState),
    postalCode: text(street.postalCode),
    municipality: text(municipality.code),
  };
}

/** The type of name to show, by language. */
function displayTypes(value: unknown): Record<string, string> {
  const types: Record<string, string> = {};
  for (const item of Array.isArray(value) ? (value as unknown[]) : []) {
    if (!isRecord(item) || typeof item.language !== 'string' || typeof item.type !== 'string') {
      continue;
    }
    types[item.language] = item.type;
  }
  return types;
}

/** The municipality of a channel's first visiting address, else of its first address. */
function municipalityOf(addresses: readonly PtvAddress[]): string {
  const visiting = addresses.find((a) => a.type === 'Location');
  return (visiting ?? addresses[0])?.municipality ?? '';
}

/** Trims one channel, or returns undefined when it is not a published service location. */
export function trimChannel(item: unknown): PtvChannel | undefined {
  if (!isRecord(item)) throw new Error('PTV: a channel is not an object');
  if (item.serviceChannelType !== 'ServiceLocation' || item.publishingStatus !== 'Published') {
    return undefined;
  }
  if (typeof item.id !== 'string' || item.id === '') {
    throw new Error('PTV: a service location without an id');
  }
  const serviceIds: string[] = [];
  for (const link of Array.isArray(item.services) ? (item.services as unknown[]) : []) {
    const id = isRecord(link) && isRecord(link.service) ? link.service.id : undefined;
    if (typeof id === 'string') serviceIds.push(id);
  }
  const addresses: PtvAddress[] = [];
  for (const a of Array.isArray(item.addresses) ? (item.addresses as unknown[]) : []) {
    const trimmed = address(a);
    if (trimmed !== undefined) addresses.push(trimmed);
  }
  return {
    id: item.id,
    organizationId: text(item.organizationId),
    names: texts(item.serviceChannelNames),
    displayTypes: displayTypes(item.displayNameType),
    descriptions: texts(item.serviceChannelDescriptions)
      .filter((d) => d.language === 'fi')
      .map((d) => d.value),
    serviceIds,
    addresses,
    municipality: municipalityOf(addresses),
  };
}

/**
 * The municipalities of the current geometry, from `data/areas.csv`, in code order, so the summary
 * can name those without a PTV daycare. The geometry snapshot took them from Statistics Finland's
 * municipality classification of its year, the classification the statistics already use.
 */
export function municipalityCodes(areasCsv: string): string[] {
  return municipalityList(parseAreasCsv(areasCsv)).map((m) => m.code);
}

/** Channels read per request; the API takes at most 100 ids. */
export const BATCH_SIZE = 100;
/** The run fails when more than this share of the listed ids cannot be read. */
export const MAX_MISSING_SHARE = 0.01;

/** The URL of one page (from 1) of the national listing of service locations. */
export function listingUrl(page: number, base = PTV_API): string {
  return `${base}/ServiceChannel/type/ServiceLocation?page=${page}`;
}

/** The URL that reads the channels of up to 100 ids. */
export function batchUrl(ids: readonly string[], base = PTV_API): string {
  return `${base}/ServiceChannel/list?guids=${ids.map(encodeURIComponent).join(',')}`;
}

/** The ids of one listing page; fails on a page that is not a listing. */
function listingIds(body: unknown, page: number): { ids: string[]; pageCount: number } {
  if (!isRecord(body) || typeof body.pageCount !== 'number') {
    throw new Error(`PTV listing page ${page}: not a channel listing`);
  }
  const items = body.itemList === null || body.itemList === undefined ? [] : body.itemList;
  if (!Array.isArray(items)) throw new Error(`PTV listing page ${page}: itemList is not a list`);
  const ids: string[] = [];
  for (const item of items as unknown[]) {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id === '') {
      throw new Error(`PTV listing page ${page}: an entry without an id`);
    }
    ids.push(item.id);
  }
  return { ids, pageCount: body.pageCount };
}

/** The channels of a batch answer: a list, or a listing object with `itemList`. */
function batchItems(body: unknown, first: string): unknown[] {
  const items = isRecord(body) ? body.itemList : body;
  if (!Array.isArray(items)) throw new Error(`PTV batch from ${first}: not a list of channels`);
  return items as unknown[];
}

/**
 * Reads the national listing of service locations, then the channels in batches of 100, and keeps
 * each published service location once. Ids that a batch leaves out are asked once more; those
 * still missing are reported, and more than 1 % of the listed ids missing fails the run.
 */
export async function readServiceLocations(options: PtvOptions): Promise<PtvRead> {
  const http = pacedJson(options);
  const listed: string[] = [];
  const seen = new Set<string>();
  let listingPages: number;
  for (let page = 1; ; page++) {
    const { ids, pageCount } = listingIds(await http.get(listingUrl(page, options.base)), page);
    listingPages = page;
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      listed.push(id);
    }
    if (page >= pageCount) break;
  }

  const read: PtvRead = {
    channels: [],
    listed: listed.length,
    listingPages,
    batches: 0,
    missing: [],
    unpublished: 0,
    otherType: 0,
    byMunicipality: {},
    requests: 0,
  };
  const returned = new Set<string>();
  const readBatches = async (ids: readonly string[]): Promise<void> => {
    const total = Math.ceil(ids.length / BATCH_SIZE);
    for (let start = 0; start < ids.length; start += BATCH_SIZE) {
      const asked = ids.slice(start, start + BATCH_SIZE);
      const wanted = new Set(asked);
      read.batches += 1;
      for (const item of batchItems(
        await http.get(batchUrl(asked, options.base)),
        asked[0] ?? '',
      )) {
        const id = isRecord(item) && typeof item.id === 'string' ? item.id : undefined;
        if (id === undefined || !wanted.has(id) || returned.has(id)) continue;
        returned.add(id);
        if (!isRecord(item)) continue;
        if (item.serviceChannelType !== 'ServiceLocation') read.otherType += 1;
        else if (item.publishingStatus !== 'Published') read.unpublished += 1;
        const channel = trimChannel(item);
        if (channel === undefined) continue;
        read.channels.push(channel);
        read.byMunicipality[channel.municipality] =
          (read.byMunicipality[channel.municipality] ?? 0) + 1;
      }
      options.onBatch?.(start / BATCH_SIZE + 1, total);
    }
  };
  await readBatches(listed);
  const retry = listed.filter((id) => !returned.has(id));
  if (retry.length > 0) await readBatches(retry);
  read.missing = listed.filter((id) => !returned.has(id));
  const maxMissing = options.maxMissingShare ?? MAX_MISSING_SHARE;
  if (read.missing.length > read.listed * maxMissing) {
    throw new Error(
      `PTV: ${read.missing.length} of ${read.listed} listed service locations could not be read ` +
        `(more than ${maxMissing * 100} %), e.g. ${read.missing.slice(0, 3).join(', ')}`,
    );
  }
  read.requests = http.count();
  return read;
}
