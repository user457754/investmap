// Which PTV service locations are daycares, and where they are. A channel is a daycare when one of
// its linked services carries the ontology term "päiväkotihoito". The service class P3.4
// (Varhaiskasvatus) alone is not enough: the meal service shared by daycares and schools carries
// it too. Some municipalities, Espoo among them, never use the term, so a location that is named
// a daycare (päiväkoti, daghem) also counts with a service of that class. A kitchen, a playground or
// an open daycare, where parents stay with the child, is not one.
// Others link their daycares to no daycare service at all: Helsinki links nearly all of them to
// pre-school or to nothing. So the name alone counts too, but not when it names something else at
// the daycare (student welfare, a gym, an ice rink, a mobile library stop, pre-school groups), when
// the description says that the place opens later, or within 75 m of a daycare already found.
// Pre-school services carry the term and the class as well, so a location counts only when one of its
// daycare services is not a pre-school service: a school that teaches the pre-school year is not a
// daycare for younger children. Early childhood education offices and service desks are linked to
// the daycare service for their contact details; they are left out by name. The point is the first visiting
// address with coordinates, found from the address (`Ok`) or placed by its keeper
// (`EnteredByUser`), that lies in Finland.
import { inFinland } from './check.ts';
import { pacedJson, PTV_API, type PtvChannel, type PtvOptions, type PtvText } from './ptv.ts';
import { fromTm35, toTm35 } from './tm35fin.ts';

/** The KOKO ontology concept "päiväkotihoito" (daycare), as PTV links it. */
export const DAYCARE_TERM = 'http://www.yso.fi/onto/koko/p69116';
/** Its Finnish label, for a term that PTV gives without a URI. */
export const DAYCARE_TERM_LABEL = 'päiväkotihoito';

/** The service class of early childhood education (Varhaiskasvatus). */
export const DAYCARE_CLASS = 'P3.4';

const SERVICE_BATCH = 100;

/** A service for the pre-school year only, by its name in Finnish or Swedish. */
export const PRESCHOOL_SERVICE = /esiopetu|esikoulu|förskol/i;
/**
 * An office, a service desk or an administration rather than a daycare, by the location's name,
 * unless it also names a daycare. "Varhaiskasvatuspalvelut" is the municipality's unit;
 * "palvelut" counts only at the end of a name.
 */
export const OFFICE_NAME =
  /toimisto|virasto|kaupungintalo|kunnantalo|kontor|stadshus|kommunhus|palveluohjaus|asiakaspalvelu|asiointi|palvelupiste|hallinto|palvelupäällik|palvelut$|sivistyskeskus|sivistysosasto/i;
const DAYCARE_NAME = /päiväkoti|daghem/i;
/** Named after a daycare, but a kitchen, a playground or an open daycare for families. */
const NOT_CARE_NAME = /keittiö|ravintola|leikkikenttä|avoin päiväkoti|öpp(et|en|na) daghem/i;
/**
 * Something else at a daycare, or a unit for the pre-school year only, when no daycare service
 * says otherwise. "Päiväkoti ja esiopetus" is a daycare that also has pre-school, and a
 * "päiväkotikoulu" a school with a pre-school.
 */
const OTHER_NAME =
  /(opiskelu|oppilas)huolto|kirjastoauto|liikuntasali|liikuntapaikka|kenttä|kaukalo|heittopaikka|päiväkoti-?koulu|(?<!päiväkoti ja )esiopetu/i;
/** A place found by its name alone within this many metres of a daycare is the same place. */
const SAME_PLACE_METRES = 75;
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
  /** How many of the points only their name backs: no daycare service of either kind. */
  byNameOnly: number;
  /** Named daycares left out because their description says they open later. */
  notOpen: { id: string; name: string; opens: string }[];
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

/**
 * The name to show: Finnish, then Swedish, then English, then any other. A location can have a
 * `Name` and an `AlternativeName` in one language, and PTV returns them in no fixed order. So the
 * type that PTV itself shows is taken, else the `Name`, else the first by value: the same names
 * always give the same result.
 */
export function channelName(
  names: readonly PtvText[],
  displayTypes: Readonly<Record<string, string>> = {},
): string {
  const languages = ['fi', 'sv', 'en'];
  const languageRank = (n: PtvText): number =>
    languages.includes(n.language) ? languages.indexOf(n.language) : languages.length;
  const typeRank = (n: PtvText): number => {
    if (n.type !== undefined && n.type === displayTypes[n.language]) return 0;
    return n.type === 'Name' ? 1 : 2;
  };
  const [first] = names
    .filter((n) => n.value !== '')
    .sort(
      (a, b) =>
        languageRank(a) - languageRank(b) ||
        typeRank(a) - typeRank(b) ||
        (a.value < b.value ? -1 : a.value > b.value ? 1 : 0),
    );
  return first?.value ?? '';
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
 * Whether a location is an office: by the name shown, or by another of its names when none of
 * them names a daycare. "Kiteen kaupungin asiointipiste" is one by its alternative name,
 * "Kiteen kaupungintalon asiointipiste".
 */
export function isOffice(shown: string, names: readonly PtvText[]): boolean {
  if (isOfficeName(shown)) return true;
  return (
    names.some((n) => OFFICE_NAME.test(n.value)) && !names.some((n) => DAYCARE_NAME.test(n.value))
  );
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

const MONTHS = 'tammi helmi maalis huhti touko kesä heinä elo syys loka marras joulu'.split(' ');
const DAY = String.raw`(\d{1,2})\.(\d{1,2})\.(20\d\d)`;
const MONTH = String.raw`(${MONTHS.join('|')})kuussa (20\d\d)`;
/** "1.1.2027 avautuva", "avataan elokuussa 2027", "avautuu 1.8.2027". */
const OPENING = new RegExp(
  String.raw`${DAY} (?:ava|auke)|(?:avataan|avautu|auke)\D{0,60}?(?:${DAY}|${MONTH})`,
  'i',
);

/** The day a description says the place opens, as `2027-08-01`, or undefined when it says none. */
export function openingDay(description: string): string | undefined {
  const m = OPENING.exec(description);
  if (m === null) return undefined;
  const month = m[7] === undefined ? (m[2] ?? m[5]) : MONTHS.indexOf(m[7].toLowerCase()) + 1;
  const day = m[1] ?? m[4] ?? '1';
  return [m[3] ?? m[6] ?? m[8], String(month).padStart(2, '0'), day.padStart(2, '0')].join('-');
}

/**
 * The daycares among the service locations, sorted by channel id. `today` (`2027-01-03`) tells
 * which of those found by their name alone have opened.
 */
export function selectDaycares(
  channels: readonly PtvChannel[],
  services: ReadonlyMap<string, PtvService>,
  today = new Date().toISOString().slice(0, 10),
): DaycareSelection {
  const selection: DaycareSelection = {
    points: [],
    byName: 0,
    byNameOnly: 0,
    notOpen: [],
    noAddress: [],
    notDaycares: 0,
    preschoolOnly: 0,
    offices: [],
    unknownServices: 0,
  };
  const unknown = new Set<string>();
  const nameOnly: DaycarePoint[] = [];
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
    const name = channelName(channel.names, channel.displayTypes);
    if (!beyondPreschool) {
      if (!named || channel.names.some((n) => OTHER_NAME.test(n.value))) {
        if (daycare) selection.preschoolOnly += 1;
        else selection.notDaycares += 1;
        continue;
      }
      const opens = channel.descriptions.map(openingDay).find((d) => d !== undefined && d > today);
      if (opens !== undefined) {
        selection.notOpen.push({ id: channel.id, name, opens });
        continue;
      }
    }
    if (isOffice(name, channel.names)) {
      selection.offices.push({ id: channel.id, name });
      continue;
    }
    const point = channelPoint(channel);
    if (point === undefined) {
      selection.noAddress.push({ id: channel.id, name });
      continue;
    }
    const found: DaycarePoint = {
      id: channel.id,
      name,
      ...point,
      municipality: channel.municipality,
      source: 'ptv',
    };
    if (!beyondPreschool) {
      nameOnly.push(found);
      continue;
    }
    if (!byTerm) selection.byName += 1;
    selection.points.push(found);
  }
  // PTV lists some daycares twice, once by the municipality and once by the company that runs them.
  const known = selection.points.map((p) => toTm35(p.lon, p.lat));
  for (const place of nameOnly) {
    const [x, y] = toTm35(place.lon, place.lat);
    if (known.some(([kx, ky]) => Math.hypot(kx - x, ky - y) <= SAME_PLACE_METRES)) continue;
    selection.points.push(place);
    selection.byNameOnly += 1;
  }
  selection.points.sort((a, b) => (a.id < b.id ? -1 : 1));
  selection.unknownServices = unknown.size;
  return selection;
}
