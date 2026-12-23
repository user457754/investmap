// Reads service locations from the Finnish Service Catalogue (Suomi.fi-palvelutietovaranto, PTV),
// open API v11, municipality by municipality. Only published `ServiceLocation` channels are kept,
// each once (a channel can serve several municipalities), trimmed to the fields that decide
// whether it is a daycare and where it is.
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
  /** The ids of the services the channel is linked to, in PTV's order. */
  serviceIds: string[];
  addresses: PtvAddress[];
  /** The municipality whose listing gave the channel first. */
  listedIn: string;
}

export interface MunicipalityRead {
  code: string;
  pages: number;
  /** Published service locations in the listing, repeats from other municipalities included. */
  locations: number;
}

export interface PtvRead {
  channels: PtvChannel[];
  municipalities: MunicipalityRead[];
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
  /** Called after each municipality, for progress lines. */
  onMunicipality?: (read: MunicipalityRead, done: number, total: number) => void;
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

/** Trims one listed channel, or returns undefined when it is not a published service location. */
export function trimChannel(item: unknown, listedIn: string): PtvChannel | undefined {
  if (!isRecord(item)) throw new Error(`municipality ${listedIn}: a channel is not an object`);
  if (item.serviceChannelType !== 'ServiceLocation' || item.publishingStatus !== 'Published') {
    return undefined;
  }
  if (typeof item.id !== 'string' || item.id === '') {
    throw new Error(`municipality ${listedIn}: a service location without an id`);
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
    serviceIds,
    addresses,
    listedIn,
  };
}

/**
 * The municipalities to read: those of the current geometry, from `data/areas.csv`, in code order.
 * The geometry snapshot took them from Statistics Finland's municipality classification of its
 * year, so this is the classification the statistics already use, without a download.
 */
export function municipalityCodes(areasCsv: string): string[] {
  return municipalityList(parseAreasCsv(areasCsv)).map((m) => m.code);
}

/** The URL of one page (from 1) of a municipality's channel listing. */
export function listingUrl(code: string, page: number, base = PTV_API): string {
  return `${base}/ServiceChannel/list/area/Municipality/code/${encodeURIComponent(code)}?page=${page}`;
}

/**
 * Reads every page of every municipality's channel listing, in the given order, and keeps each
 * published service location once. Fails on a page that is not a listing, naming the municipality.
 */
export async function readServiceLocations(
  municipalities: readonly string[],
  options: PtvOptions,
): Promise<PtvRead> {
  const http = pacedJson(options);
  const byId = new Map<string, PtvChannel>();
  const reads: MunicipalityRead[] = [];
  for (const code of municipalities) {
    const read: MunicipalityRead = { code, pages: 0, locations: 0 };
    for (let page = 1; ; page++) {
      const body = await http.get(listingUrl(code, page, options.base));
      if (!isRecord(body) || typeof body.pageCount !== 'number') {
        throw new Error(`municipality ${code}, page ${page}: not a channel listing`);
      }
      const items = body.itemList === null || body.itemList === undefined ? [] : body.itemList;
      if (!Array.isArray(items)) {
        throw new Error(`municipality ${code}, page ${page}: itemList is not a list`);
      }
      read.pages = page;
      for (const item of items as unknown[]) {
        const channel = trimChannel(item, code);
        if (channel === undefined) continue;
        read.locations += 1;
        if (!byId.has(channel.id)) byId.set(channel.id, channel);
      }
      if (page >= body.pageCount) break;
    }
    reads.push(read);
    options.onMunicipality?.(read, reads.length, municipalities.length);
  }
  return { channels: [...byId.values()], municipalities: reads, requests: http.count() };
}
