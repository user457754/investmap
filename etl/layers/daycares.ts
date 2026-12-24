// Which PTV service locations are daycares, and where they are. A channel is a daycare when one of
// its linked services carries the ontology term "päiväkotihoito". The service class P3.4
// (Varhaiskasvatus) alone is not enough: the meal service shared by daycares and schools carries
// it too. Some municipalities, Espoo among them, never use the term, so a location that is named
// a daycare (päiväkoti, daghem) also counts with a service of that class; the name alone does not,
// and a kitchen, a playground or an open daycare, where parents stay with the child, is not one.
// Pre-school services carry the term and the class as well, so a location counts only when one of its
// daycare services is not a pre-school service: a school that teaches the pre-school year is not a
// daycare for younger children. Early childhood education offices are linked to the daycare
// service for their contact details; they are left out by name. The point is the first visiting
// address with coordinates, found from the address (`Ok`) or placed by its keeper
// (`EnteredByUser`), that lies in Finland.
import { inFinland } from './check.ts';
import { pacedJson, PTV_API, type PtvChannel, type PtvOptions, type PtvText } from './ptv.ts';
import { fromTm35 } from './tm35fin.ts';

/** The KOKO ontology concept "päiväkotihoito" (daycare), as PTV links it. */
export const DAYCARE_TERM = 'http://www.yso.fi/onto/koko/p69116';
/** Its Finnish label, for a term that PTV gives without a URI. */
export const DAYCARE_TERM_LABEL = 'päiväkotihoito';

/** The service class of early childhood education (Varhaiskasvatus). */
export const DAYCARE_CLASS = 'P3.4';

const SERVICE_BATCH = 100;

/** A service for the pre-school year only, by its name in Finnish or Swedish. */
export const PRESCHOOL_SERVICE = /esiopetu|esikoulu|förskol/i;
/** An office rather than a daycare, by the location's name, unless it also names a daycare. */
export const OFFICE_NAME = /toimisto|virasto|kaupungintalo|kunnantalo|kontor|stadshus|kommunhus/i;
const DAYCARE_NAME = /päiväkoti|daghem/i;
/** Named after a daycare, but a kitchen, a playground or an open daycare for families. */
const NOT_CARE_NAME = /keittiö|ravintola|leikkikenttä|avoin päiväkoti|öpp(et|en|na) daghem/i;
/** Coordinate states with a usable point: found from the address, or placed by hand. */
const USABLE_COORDINATES = new Set(['ok', 'enteredbyuser']);

export interface PtvTerm {
  uri: string | null;
  /** The Finnish label. */
  label: string | null;
}

export interface PtvService {
  id: string;
  names: PtvText[];
  terms: PtvTerm[];
  /** Service class codes such as `P3.4`. */
  classes: string[];
}

export interface DaycarePoint {
  /** The PTV channel id. */
  id: string;
  name: string;
  /** WGS84. */
  lon: number;
  lat: number;
  municipality: string;
  source: 'ptv';
}

export interface DaycareSelection {
  points: DaycarePoint[];
  /** How many of the points no service with the daycare term backs, only their name and class. */
  byName: number;
  /** Daycare channels without a visiting address with valid coordinates in Finland. */
  noAddress: { id: string; name: string }[];
  /** Service locations whose services include no daycare. */
  notDaycares: number;
  /** Locations whose only daycare services are pre-school services. */
  preschoolOnly: number;
  /** Locations left out as offices by their name. */
  offices: { id: string; name: string }[];
  /** Linked service ids that the service read did not return. */
  unknownServices: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finnish(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  for (const item of value as unknown[]) {
    if (isRecord(item) && item.language === 'fi' && typeof item.value === 'string')
      return item.value;
  }
  return null;
}

function texts(value: unknown): PtvText[] {
  if (!Array.isArray(value)) return [];
  const out: PtvText[] = [];
  for (const item of value as unknown[]) {
    if (isRecord(item) && typeof item.language === 'string' && typeof item.value === 'string') {
      out.push({ language: item.language, value: item.value });
    }
  }
  return out;
}

/** Trims one service of a `Service/list` answer. */
export function trimService(item: unknown): PtvService {
  if (!isRecord(item) || typeof item.id !== 'string' || item.id === '') {
    throw new Error('PTV: a service without an id');
  }
  const terms: PtvTerm[] = [];
  for (const term of Array.isArray(item.ontologyTerms) ? (item.ontologyTerms as unknown[]) : []) {
    if (!isRecord(term)) continue;
    terms.push({ uri: typeof term.uri === 'string' ? term.uri : null, label: finnish(term.name) });
  }
  const classes: string[] = [];
  for (const c of Array.isArray(item.serviceClasses) ? (item.serviceClasses as unknown[]) : []) {
    if (isRecord(c) && typeof c.code === 'string') classes.push(c.code);
  }
  return { id: item.id, names: texts(item.serviceNames), terms, classes };
}

/** Whether a service is daycare: by the term's URI, or by its label when PTV gives no URI. */
export function isDaycareService(service: PtvService): boolean {
  return service.terms.some((t) =>
    t.uri === null ? t.label === DAYCARE_TERM_LABEL : t.uri === DAYCARE_TERM,
  );
}

/** The URL that reads up to 100 services by id. */
export function serviceBatchUrl(ids: readonly string[], base = PTV_API): string {
  return `${base}/Service/list?guids=${ids.map(encodeURIComponent).join(',')}`;
}

/**
 * Reads the distinct services linked to `channels`, 100 at a time, with the same pacing and
 * retries as the channel read. Pass the channel read's `http` to keep one pace for both.
 */
export async function readServices(
  channels: readonly PtvChannel[],
  options: PtvOptions & { http?: ReturnType<typeof pacedJson> },
): Promise<Map<string, PtvService>> {
  const http = options.http ?? pacedJson(options);
  const ids = [...new Set(channels.flatMap((c) => c.serviceIds))].sort();
  const services = new Map<string, PtvService>();
  for (let start = 0; start < ids.length; start += SERVICE_BATCH) {
    const asked = ids.slice(start, start + SERVICE_BATCH);
    const body = await http.get(serviceBatchUrl(asked, options.base));
    const items = isRecord(body) ? body.itemList : body;
    if (!Array.isArray(items)) throw new Error(`PTV service batch from ${asked[0]}: not a list`);
    for (const item of items as unknown[]) {
      const service = trimService(item);
      services.set(service.id, service);
    }
  }
  return services;
}

/** Finnish, then Swedish, then English, then any name. */
export function channelName(names: readonly PtvText[]): string {
  for (const language of ['fi', 'sv', 'en']) {
    const name = names.find((n) => n.language === language && n.value !== '');
    if (name !== undefined) return name.value;
  }
  return names[0]?.value ?? '';
}

/** Whether a daycare service is for the pre-school year only, by any of its names. */
export function isPreschoolService(service: PtvService): boolean {
  return service.names.some((n) => PRESCHOOL_SERVICE.test(n.value));
}

/** Whether a location is named a daycare in any of its languages, and not one of its side places. */
export function isDaycareName(names: readonly PtvText[]): boolean {
  return (
    names.some((n) => DAYCARE_NAME.test(n.value)) && !names.some((n) => NOT_CARE_NAME.test(n.value))
  );
}

/** Whether a location's name is an office's, and not also a daycare's. */
export function isOfficeName(name: string): boolean {
  return OFFICE_NAME.test(name) && !DAYCARE_NAME.test(name);
}

/**
 * The point of a channel: its first visiting (`Location`) address whose coordinate state is
 * `Ok` or `EnteredByUser` and whose point is in Finland: a few in PTV are mistyped and lie
 * abroad. PTV writes EPSG:3067 with the northing in `latitude` and the easting
 * in `longitude`.
 */
export function channelPoint(channel: PtvChannel): { lon: number; lat: number } | undefined {
  for (const a of channel.addresses) {
    if (a.type !== 'Location') continue;
    if (!USABLE_COORDINATES.has(a.coordinateState?.toLowerCase() ?? '')) continue;
    const easting = Number(a.longitude);
    const northing = Number(a.latitude);
    if (a.longitude === null || a.latitude === null || !Number.isFinite(easting)) continue;
    if (!Number.isFinite(northing)) continue;
    const [lon, lat] = fromTm35(easting, northing);
    if (inFinland({ lon, lat })) return { lon, lat };
  }
  return undefined;
}

/** The daycares among the service locations, sorted by channel id. */
export function selectDaycares(
  channels: readonly PtvChannel[],
  services: ReadonlyMap<string, PtvService>,
): DaycareSelection {
  const selection: DaycareSelection = {
    points: [],
    byName: 0,
    noAddress: [],
    notDaycares: 0,
    preschoolOnly: 0,
    offices: [],
    unknownServices: 0,
  };
  const unknown = new Set<string>();
  for (const channel of [...channels].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const named = isDaycareName(channel.names);
    let daycare = false;
    let beyondPreschool = false;
    let byTerm = false;
    for (const id of channel.serviceIds) {
      const service = services.get(id);
      if (service === undefined) unknown.add(id);
      else {
        const term = isDaycareService(service);
        if (!term && !(named && service.classes.includes(DAYCARE_CLASS))) continue;
        daycare = true;
        if (isPreschoolService(service)) continue;
        beyondPreschool = true;
        if (term) byTerm = true;
      }
    }
    if (!daycare) {
      selection.notDaycares += 1;
      continue;
    }
    if (!beyondPreschool) {
      selection.preschoolOnly += 1;
      continue;
    }
    const name = channelName(channel.names);
    if (isOfficeName(name)) {
      selection.offices.push({ id: channel.id, name });
      continue;
    }
    const point = channelPoint(channel);
    if (point === undefined) {
      selection.noAddress.push({ id: channel.id, name });
      continue;
    }
    if (!byTerm) selection.byName += 1;
    selection.points.push({
      id: channel.id,
      name,
      ...point,
      municipality: channel.municipality,
      source: 'ptv',
    });
  }
  selection.unknownServices = unknown.size;
  return selection;
}
