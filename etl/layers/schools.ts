// The school layers: comprehensive schools ("Peruskoulut") and upper secondary schools ("Lukiot")
// from Statistics Finland's register of educational institutions, read with one WFS GetFeature
// as GeoJSON in ETRS-TM35FIN (EPSG:3067).
//
// The register's `oltyp` is the institution type: 11 comprehensive school, 12 comprehensive
// level special school, 15 upper secondary school, 19 comprehensive and upper secondary school.
// Any other type fails the run, so a register change is noticed. `olo` is the validity code, and
// only 0 means in operation (1 closed, 2 merged, 3 removed, 6 no activity, 7 technical removal).
// Special schools (12) are in neither layer.

import { request, type RequestOptions } from '../http.ts';
import { checkCount } from './check.ts';
import type { Layer, LayerPoint } from './layer.ts';
import { type Asset, writePoints } from './polygons.ts';
import { fromTm35 } from './tm35fin.ts';

export const SCHOOL_REGISTER_URL =
  'https://geo.stat.fi/geoserver/oppilaitokset/wfs?service=WFS&version=2.0.0&request=GetFeature' +
  '&typeNames=oppilaitokset:oppilaitokset&outputFormat=application/json';

export const SCHOOL_SOURCE = 'Tilastokeskus';

/** The register's institution types and the kind each is shown as. */
export const SCHOOL_KINDS: Readonly<Record<string, string>> = {
  '11': 'peruskoulu',
  '12': 'peruskouluasteen erityiskoulu',
  '15': 'lukio',
  '19': 'perus- ja lukioasteen koulu',
};

/** `olo` of an institution in operation. */
export const IN_OPERATION = '0';

/** One institution of the register, operating or not. */
export interface RegisterSchool extends LayerPoint {
  /** The register code `tunn`, e.g. "08888". */
  code: string;
  name: string;
  /** `oltyp`: "11", "12", "15" or "19". */
  type: string;
  /** `olo`: "0" for an institution in operation. */
  status: string;
  /** ETRS-TM35FIN metres, as the register gives them. */
  easting: number;
  northing: number;
}

/** A school as a layer place. */
export interface School extends LayerPoint {
  code: string;
  name: string;
  kind: string;
  /** The register's statistics year. */
  year: number;
  source: typeof SCHOOL_SOURCE;
}

export interface SchoolRegister {
  /** The statistics year `til_vuosi`, the same for every institution. */
  year: number;
  /** Every institution, sorted by code. */
  schools: RegisterSchool[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const EPSG_3067 = /^urn:ogc:def:crs:EPSG::3067$|^EPSG:3067$/;

/** Reads the register from a WFS GeoJSON response. Fails on the first problem, naming it. */
export function parseSchoolRegister(body: unknown): SchoolRegister {
  if (!isRecord(body) || body.type !== 'FeatureCollection' || !Array.isArray(body.features)) {
    throw new Error('school register: not a GeoJSON FeatureCollection');
  }
  const crs = isRecord(body.crs) && isRecord(body.crs.properties) ? body.crs.properties.name : null;
  if (typeof crs !== 'string' || !EPSG_3067.test(crs)) {
    throw new Error(`school register: coordinates are in ${JSON.stringify(crs)}, not EPSG:3067`);
  }
  const years = new Set<number>();
  const schools: RegisterSchool[] = [];
  const codes = new Set<string>();
  for (const feature of body.features) {
    const props = isRecord(feature) && isRecord(feature.properties) ? feature.properties : {};
    const where = `school register, institution ${JSON.stringify(props.tunn ?? '?')}`;
    const { tunn, onimi, oltyp, olo, til_vuosi: year } = props;
    if (typeof tunn !== 'string' || tunn === '') throw new Error(`${where}: no code`);
    if (codes.has(tunn)) throw new Error(`${where}: code appears twice`);
    codes.add(tunn);
    if (typeof oltyp !== 'string' || SCHOOL_KINDS[oltyp] === undefined) {
      throw new Error(`${where}: unknown institution type ${JSON.stringify(oltyp)}`);
    }
    if (typeof olo !== 'string' || !/^\d$/.test(olo)) {
      throw new Error(`${where}: bad validity code ${JSON.stringify(olo)}`);
    }
    if (typeof onimi !== 'string' || onimi.trim() === '') throw new Error(`${where}: no name`);
    if (typeof year !== 'number' || !Number.isInteger(year)) {
      throw new Error(`${where}: bad statistics year ${JSON.stringify(year)}`);
    }
    years.add(year);
    const geometry = isRecord(feature) && isRecord(feature.geometry) ? feature.geometry : {};
    const coordinates: unknown[] =
      geometry.type === 'Point' && Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    const [easting, northing] = coordinates;
    if (typeof easting !== 'number' || typeof northing !== 'number') {
      throw new Error(`${where}: no point location`);
    }
    const [lon, lat] = fromTm35(easting, northing);
    schools.push({
      code: tunn,
      name: onimi.trim(),
      type: oltyp,
      status: olo,
      easting,
      northing,
      lon,
      lat,
    });
  }
  if (years.size !== 1) {
    throw new Error(`school register: ${years.size} statistics years (${[...years].join(', ')})`);
  }
  schools.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { year: [...years][0] ?? 0, schools };
}

/** Fetches the register with one GetFeature, retried once on a network error or 5xx. */
export async function fetchSchoolRegister(
  options: RequestOptions & { url?: string },
): Promise<SchoolRegister> {
  const body = await request(
    options.url ?? SCHOOL_REGISTER_URL,
    (res): Promise<unknown> => res.json(),
    { timeoutMs: 120_000, ...options },
  );
  return parseSchoolRegister(body);
}

/** The operating schools of the given types, as layer places sorted by code. */
export function selectSchools(register: SchoolRegister, types: ReadonlySet<string>): School[] {
  return register.schools
    .filter((s) => s.status === IN_OPERATION && types.has(s.type))
    .map((s) => ({
      code: s.code,
      name: s.name,
      kind: SCHOOL_KINDS[s.type] ?? s.type,
      year: register.year,
      source: SCHOOL_SOURCE,
      lon: s.lon,
      lat: s.lat,
    }));
}

/** Institutions left out of both layers, by `olo` code: closed, merged and the like. */
export function leftOutByStatus(register: SchoolRegister): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const s of register.schools) {
    if (s.status === IN_OPERATION || s.type === '12') continue;
    counts[s.status] = (counts[s.status] ?? 0) + 1;
  }
  return counts;
}

/** Comprehensive schools (11) and comprehensive and upper secondary schools (19). */
export const COMPREHENSIVE_TYPES: ReadonlySet<string> = new Set(['11', '19']);
/** Upper secondary schools (15) and comprehensive and upper secondary schools (19). */
export const UPPER_SECONDARY_TYPES: ReadonlySet<string> = new Set(['15', '19']);

/** Bounds of the two layers' counts; the 2025 register has 1,965 and 373. */
export const SCHOOL_RANGE: readonly [number, number] = [1700, 2600];
export const UPPER_RANGE: readonly [number, number] = [280, 480];

/** Writes the schools gzipped as GeoJSON points with code, name, kind, year and source. */
export function writeSchools(dir: string, name: string, schools: readonly School[]): Asset {
  return writePoints(dir, name, schools, (s) => ({
    code: s.code,
    name: s.name,
    kind: s.kind,
    year: s.year,
    source: s.source,
  }));
}

/**
 * The two school layers over a fetched register. Their places come from the register, not from
 * the OpenStreetMap extract. Each checks its count against its bounds and its drop from the
 * locked release.
 */
export function schoolLayers(register: SchoolRegister): {
  school: Layer<School>;
  upper: Layer<School>;
} {
  const layer = (
    id: string,
    label: string,
    types: ReadonlySet<string>,
    noun: string,
    range: readonly [number, number],
  ): Layer<School> => ({
    id,
    label,
    points: () => selectSchools(register, types),
    check: (points, previous) => checkCount(noun, points.length, previous, range),
    nameOf: (s) => s.name,
    write: writeSchools,
  });
  return {
    school: layer(
      'school',
      'Peruskoulut',
      COMPREHENSIVE_TYPES,
      'comprehensive schools',
      SCHOOL_RANGE,
    ),
    upper: layer('upper', 'Lukiot', UPPER_SECONDARY_TYPES, 'upper secondary schools', UPPER_RANGE),
  };
}
