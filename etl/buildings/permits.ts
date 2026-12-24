// Reads the new residential buildings in the permit phase from Ryhti's OGC API Features service.
// The service filters them (CQL2 text); the reader follows the `next` links page by page, keeps
// only the fields the figures use, and fails when the count read differs from `numberMatched`.
import { request, type RequestOptions } from '../http.ts';
import {
  type CodeList,
  codeUri,
  NEW_BUILDING,
  parseCode,
  PLANNED,
  RESIDENTIAL_PURPOSES,
  STARTED,
} from './codes.ts';

export const PERMIT_ITEMS_URL =
  'https://paikkatiedot.ymparisto.fi/geoserver/ryhti_permit/ogc/features/v1/collections/open_permit_building/items';

/** Features per page. The service documents a cap of 3,000; it allows more, but stay below. */
export const PERMIT_PAGE_SIZE = 1000;

const quoted = (list: CodeList, codes: Iterable<string>): string =>
  [...codes].map((code) => `'${codeUri(list, code)}'`).join(',');

/** New buildings (action 01), small or block houses (05, 06), planned or started (1, 2). */
export const PERMIT_FILTER = [
  `construction_action_type = ${quoted('constructionAction', [NEW_BUILDING])}`,
  `main_purpose IN (${quoted('mainPurpose', RESIDENTIAL_PURPOSES)})`,
  `status_of_construction_action IN (${quoted('constructionStatus', [PLANNED, STARTED])})`,
].join(' AND ');

/** One permit-phase building, trimmed to the fields the figures use. */
export interface PermitBuilding {
  buildingKey: string;
  /** The permanent permit identifier, for tracing a figure back. */
  permit: string | null;
  /** The three-digit municipality code, for the summary. */
  municipality: string | null;
  /** WGS84. */
  lon: number;
  lat: number;
  /** The construction status: planned (`1`) or started (`2`). */
  status: typeof PLANNED | typeof STARTED;
  /** `YYYY-MM-DD`, or null when not given. */
  decisionDate: string | null;
  startDate: string | null;
  expiryDate: string | null;
  /** Null when not given. */
  apartments: number | null;
}

export interface PermitRead {
  permits: PermitBuilding[];
  /** `numberMatched` of the first page. */
  matched: number;
  pages: number;
}

export interface PermitOptions extends RequestOptions {
  /** Defaults to the Ryhti service. */
  url?: string;
  pageSize?: number;
}

/** The first page's URL: JSON, the page size and the filter. */
export function firstPageUrl(url = PERMIT_ITEMS_URL, pageSize = PERMIT_PAGE_SIZE): string {
  const params = new URLSearchParams({
    f: 'application/json',
    limit: String(pageSize),
    'filter-lang': 'cql2-text',
    filter: PERMIT_FILTER,
  });
  return `${url}?${params.toString()}`;
}

export async function fetchPermits(options: PermitOptions): Promise<PermitRead> {
  const pageSize = options.pageSize ?? PERMIT_PAGE_SIZE;
  const permits: PermitBuilding[] = [];
  let next: string | undefined = firstPageUrl(options.url, pageSize);
  let matched: number | undefined;
  let pages = 0;
  const seen = new Set<string>();
  while (next !== undefined) {
    if (seen.has(next)) throw new Error(`permit paging loops back to ${next}`);
    seen.add(next);
    const page = await request(next, (res): Promise<unknown> => res.json(), options);
    pages += 1;
    const parsed = parsePage(page, pages);
    if (matched === undefined) matched = parsed.matched;
    for (const feature of parsed.features) permits.push(trimFeature(feature, pages));
    if (matched !== undefined && pages > Math.ceil(matched / pageSize) + 1) {
      throw new Error(`permit paging goes on past ${pages} pages for ${matched} features`);
    }
    next = parsed.next;
  }
  if (matched === undefined) throw new Error('permit service sent no page');
  if (permits.length !== matched) {
    throw new Error(
      `read ${permits.length} permit buildings, but the service reports ${matched} (numberMatched)`,
    );
  }
  return { permits, matched, pages };
}

interface Page {
  matched: number;
  features: unknown[];
  next: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePage(page: unknown, n: number): Page {
  if (!isRecord(page) || page.type !== 'FeatureCollection' || !Array.isArray(page.features)) {
    throw new Error(`permit page ${n} is not a GeoJSON FeatureCollection`);
  }
  const matched = page.numberMatched;
  if (typeof matched !== 'number' || !Number.isSafeInteger(matched) || matched < 0) {
    throw new Error(`permit page ${n} has no numberMatched`);
  }
  const links: unknown[] = Array.isArray(page.links) ? page.links : [];
  const nextLink = links.find((link) => isRecord(link) && link.rel === 'next');
  const next = isRecord(nextLink) && typeof nextLink.href === 'string' ? nextLink.href : undefined;
  return { matched, features: page.features, next };
}

function dateOf(value: unknown, field: string, where: string): string | null {
  if (value === null || value === undefined) return null;
  const match = typeof value === 'string' ? /^(\d{4}-\d{2}-\d{2})Z?$/.exec(value) : null;
  if (match?.[1] === undefined) throw new Error(`${where}: bad ${field} ${JSON.stringify(value)}`);
  return match[1];
}

function trimFeature(feature: unknown, page: number): PermitBuilding {
  const props = isRecord(feature) && isRecord(feature.properties) ? feature.properties : undefined;
  const key = props?.building_key;
  const where = `permit page ${page}, building ${typeof key === 'string' ? key : '?'}`;
  if (props === undefined || typeof key !== 'string' || key === '') {
    throw new Error(`${where}: no building_key`);
  }
  const geometry = isRecord(feature) && isRecord(feature.geometry) ? feature.geometry : undefined;
  const coordinates = geometry?.type === 'Point' ? geometry.coordinates : undefined;
  const point: unknown[] = Array.isArray(coordinates) ? coordinates : [];
  const [lon, lat] = point;
  if (typeof lon !== 'number' || typeof lat !== 'number') {
    throw new Error(`${where}: no point location`);
  }
  const rawStatus = props.status_of_construction_action;
  const status = parseCode(
    'constructionStatus',
    typeof rawStatus === 'string' ? rawStatus : null,
    where,
  );
  if (status !== PLANNED && status !== STARTED) {
    throw new Error(
      `${where}: construction status ${JSON.stringify(rawStatus)} is neither planned nor started`,
    );
  }
  const apartments = props.apartment_count;
  if (apartments !== null && apartments !== undefined && !Number.isSafeInteger(apartments)) {
    throw new Error(`${where}: bad apartment_count ${JSON.stringify(apartments)}`);
  }
  const permit = props.permanent_permit_identifier;
  const municipality = props.municipality_number;
  return {
    buildingKey: key,
    permit: typeof permit === 'string' ? permit : null,
    municipality: typeof municipality === 'string' ? municipality : null,
    lon,
    lat,
    status,
    decisionDate: dateOf(props.decision_date, 'decision_date', where),
    startDate: dateOf(props.start_date, 'start_date', where),
    expiryDate: dateOf(props.expiry_date, 'expiry_date', where),
    apartments: typeof apartments === 'number' ? apartments : null,
  };
}
