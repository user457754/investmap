// Assigns each postal code area to the finest area a zone table publishes, from Statistics
// Finland's classification lists:
//
// 1. the city price area whose postal code list contains the area (the updated list of an item
//    when it has one, else the original list);
// 2. otherwise its municipality, if the table publishes that municipality as a city without
//    price areas;
// 3. otherwise no area.
//
// Each area also gets its region, through the municipality -> region correspondence, as context.
// Pure: the caller passes the parsed classification responses.

import type { AcknowledgedCode, ZoneTableSpec } from './catalogue.ts';
import type { Zone } from './select.ts';

export interface AreaMunicipality {
  code: string;
  municipality: string;
}

export interface AssignInput {
  table: ZoneTableSpec;
  /** The table's area codes and labels, in table order. */
  codes: readonly string[];
  labels: readonly string[];
  /** The classification's items, as downloaded. */
  items: unknown;
  /** The municipality -> region correspondence maps, as downloaded. */
  correspondence: unknown;
  /** The current areas in `data/areas.csv` order, with their municipality. */
  areas: readonly AreaMunicipality[];
  acknowledged: readonly AcknowledgedCode[];
}

export interface AssignmentReport {
  table: string;
  priceAreas: number;
  cities: number;
  none: number;
  /** Areas without a region in the table (Åland). */
  noRegion: number;
  acknowledged: { code: string; reason: string; finding: string }[];
  /** Acknowledged codes that no longer need to be. */
  removable: AcknowledgedCode[];
  /** Listed codes that lie in another municipality than their price area's city. */
  otherMunicipality: { code: string; zone: string; municipality: string }[];
}

export interface Assignment {
  table: string;
  /** Price areas and cities without price areas, in table order. */
  zones: Zone[];
  /** Per zone: its index in the table's codes. */
  zoneSource: number[];
  /** Per area: index in `zones`, or -1. */
  z: Int32Array;
  regions: Zone[];
  regionSource: number[];
  /** Per area: index in `regions`, or -1. */
  regionOf: Int32Array;
  report: AssignmentReport;
  problems: string[];
}

const ORIGINAL = 'alkuperäinen';
const UPDATED = 'päivitettävä';
const POSTAL = /^\d{5}$/;
const CITY = /^\d{3}$/;
const REGION = /^MK\d{2}$/;
const MAP_URL = /\/maps\/(\d{3})\/(\d{2})$/;
const LISTED = 20;

export function assignAreas(input: AssignInput): Assignment {
  const { table, codes, labels, areas } = input;
  const id = table.id;
  const problems: string[] = [];
  const problem = (message: string): void => {
    problems.push(`${id}: ${message}`);
  };
  const acknowledged = input.acknowledged.filter((a) => a.table === id);
  const usedAcks = new Set<string>();
  const report: AssignmentReport = {
    table: id,
    priceAreas: 0,
    cities: 0,
    none: 0,
    noRegion: 0,
    acknowledged: [],
    removable: [],
    otherMunicipality: [],
  };
  const acknowledge = (code: string, finding: string): boolean => {
    const ack = acknowledged.find((a) => a.code === code);
    if (!ack) return false;
    usedAcks.add(code);
    report.acknowledged.push({ code, reason: ack.reason, finding });
    return true;
  };

  // --- Price areas and their postal code lists ---
  const tablePriceAreas = codes.filter((c) => table.zoneCode.test(c));
  const lists = new Map<string, string[]>();
  const items = Array.isArray(input.items) ? (input.items as unknown[]) : [];
  if (!Array.isArray(input.items)) problem(`${table.classification}: the items are not a list`);
  for (const raw of items) {
    const item = raw as { code?: unknown; explanatoryNotes?: unknown };
    if (typeof item?.code !== 'string' || !table.zoneCode.test(item.code)) continue;
    const list = postalList(item.code, item.explanatoryNotes, problem);
    if (list) lists.set(item.code, list);
  }
  const listed = [...lists.keys()];
  const notListed = tablePriceAreas.filter((c) => !lists.has(c));
  const notPublished = listed.filter((c) => !tablePriceAreas.includes(c));
  if (notListed.length) {
    problem(`price areas without a list in ${table.classification}: ${notListed.join(', ')}`);
  }
  if (notPublished.length) {
    problem(
      `price areas of ${table.classification} missing from the table: ${notPublished.join(', ')}`,
    );
  }

  const priceCities = new Set(tablePriceAreas.map((c) => c.slice(0, 3)));
  const zones: Zone[] = [];
  const zoneSource: number[] = [];
  const cityZone = new Map<string, number>();
  const priceZone = new Map<string, number>();
  codes.forEach((code, i) => {
    const isPrice = tablePriceAreas.includes(code);
    const isCity = CITY.test(code) && !priceCities.has(code);
    if (!isPrice && !isCity) return;
    (isPrice ? priceZone : cityZone).set(code, zones.length);
    zones.push({ id: code, name: labels[i] ?? code });
    zoneSource.push(i);
  });

  // Postal code -> price area, from the lists.
  const zoneOfCode = new Map<string, number>();
  for (const [zoneId, list] of lists) {
    const zi = priceZone.get(zoneId);
    if (zi === undefined) continue;
    for (const code of list) {
      const other = zoneOfCode.get(code);
      if (other !== undefined && other !== zi) {
        problem(
          `postal code ${code} is in both ${zoneLabel(zones[other])} and ${zoneLabel(zones[zi])}`,
        );
      } else {
        zoneOfCode.set(code, zi);
      }
    }
  }

  const areaIndex = new Map(areas.map((a, i) => [a.code, i]));
  const outside = [...zoneOfCode.keys()].filter((c) => !areaIndex.has(c)).sort();
  const unacknowledged = outside.filter((c) => !acknowledge(c, 'listed but not in the geometry'));
  if (unacknowledged.length) {
    problem(`listed postal codes not in the geometry: ${list(unacknowledged)}`);
  }

  const z = new Int32Array(areas.length).fill(-1);
  const unlisted: string[] = [];
  areas.forEach((area, a) => {
    const listedIn = zoneOfCode.get(area.code);
    if (listedIn !== undefined) {
      z[a] = listedIn;
      report.priceAreas++;
      const city = zones[listedIn]?.id.slice(0, 3);
      if (city !== area.municipality) {
        report.otherMunicipality.push({
          code: area.code,
          zone: zones[listedIn]?.id ?? '',
          municipality: area.municipality,
        });
      }
      return;
    }
    if (priceCities.has(area.municipality)) {
      if (!acknowledge(area.code, `in ${area.municipality} but in none of its lists`)) {
        unlisted.push(area.code);
      }
      report.none++;
      return;
    }
    const city = cityZone.get(area.municipality);
    if (city !== undefined) {
      z[a] = city;
      report.cities++;
    } else {
      report.none++;
    }
  });
  if (unlisted.length) {
    problem(`areas of price-area cities in none of their lists: ${list(unlisted)}`);
  }
  report.removable = acknowledged.filter((a) => !usedAcks.has(a.code));

  // --- Regions, as context ---
  const regions: Zone[] = [];
  const regionSource: number[] = [];
  const regionIndex = new Map<string, number>();
  codes.forEach((code, i) => {
    if (!REGION.test(code)) return;
    regionIndex.set(code, regions.length);
    regions.push({ id: code, name: (labels[i] ?? code).replace(/^MK\d{2}\s+/, '') });
    regionSource.push(i);
  });
  const regionOfMunicipality = parseCorrespondence(input.correspondence, problem);
  const regionOf = new Int32Array(areas.length).fill(-1);
  const noMunicipality = new Set<string>();
  areas.forEach((area, a) => {
    const region = regionOfMunicipality.get(area.municipality);
    if (region === undefined) {
      noMunicipality.add(area.municipality);
      return;
    }
    const ri = regionIndex.get(`MK${region}`);
    if (ri === undefined) report.noRegion++;
    else regionOf[a] = ri;
  });
  if (noMunicipality.size && regionOfMunicipality.size) {
    problem(`municipalities missing from the region correspondence: ${list([...noMunicipality])}`);
  }

  return { table: id, zones, zoneSource, z, regions, regionSource, regionOf, report, problems };
}

/** The postal codes of a price area item: its updated list if it has one, else the original. */
function postalList(
  code: string,
  notes: unknown,
  problem: (message: string) => void,
): string[] | undefined {
  if (!Array.isArray(notes) || notes.length !== 1) {
    problem(`${code}: expected one explanatory note with the postal code lists`);
    return undefined;
  }
  const note = notes[0] as { type?: unknown; includes?: unknown };
  const types = note.type;
  const includes = note.includes;
  if (
    !Array.isArray(types) ||
    !Array.isArray(includes) ||
    types.length !== includes.length ||
    !types.every((t) => t === ORIGINAL || t === UPDATED) ||
    !includes.every((s) => typeof s === 'string')
  ) {
    problem(`${code}: the explanatory note is not parallel lists of known types`);
    return undefined;
  }
  const at = types.includes(UPDATED) ? types.indexOf(UPDATED) : types.indexOf(ORIGINAL);
  if (at < 0) {
    problem(`${code}: no postal code list`);
    return undefined;
  }
  const codes = (includes[at] as string).split(',').map((c) => c.trim());
  const bad = codes.filter((c) => !POSTAL.test(c));
  if (bad.length) {
    problem(
      `${code}: not five-digit postal codes in its list: ${bad.map((b) => `"${b}"`).join(', ')}`,
    );
    return undefined;
  }
  return codes;
}

/** Municipality -> two-digit region code. */
function parseCorrespondence(
  json: unknown,
  problem: (message: string) => void,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(json)) {
    problem('the region correspondence is not a list');
    return map;
  }
  for (const entry of json) {
    const m = typeof entry === 'string' ? MAP_URL.exec(entry) : null;
    if (!m) {
      problem(`the region correspondence has an unexpected map: ${JSON.stringify(entry)}`);
      continue;
    }
    map.set(m[1]!, m[2]!);
  }
  return map;
}

function zoneLabel(zone: Zone | undefined): string {
  return zone ? `${zone.id} ${zone.name}` : '?';
}

function list(codes: readonly string[]): string {
  const shown = codes.slice(0, LISTED).join(', ');
  return codes.length > LISTED ? `${shown} … (${codes.length - LISTED} more)` : shown;
}
