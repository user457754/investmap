// summary.json of a layer release: where the data came from, the road network every layer's
// zones were searched on, and per layer what was counted and left out and the zones it produced.
// Everything in it follows from the extract and the tool versions, so the same extract gives the
// same summary.

import type { CityStops } from './bus.ts';
import type { DaycareFill } from './daycare-fill.ts';
import type { PtvDaycares } from './daycare-layer.ts';
import type { NetworkCounts } from './graph.ts';
import type { TimetableSource, TransitKind, TransitPlace, TransitSource } from './places-merge.ts';
import type { Exclusion, Shop, ShopKind } from './select.ts';

export interface SourceInfo {
  url: string;
  bytes: number;
  sha256: string;
  md5: string;
  /** OpenStreetMap replication timestamp of the extract. */
  osm: string;
}

/** A place with no road within 500 m: shown, but with no zone. */
export interface UnsnappedPlace {
  type: string;
  id: number | string;
  name: string | null;
}

/** What every layer's entry holds. */
export interface LayerSummary {
  /** The layer's Finnish name. */
  label: string;
  /** Places in the release. */
  total: number;
  unsnapped: UnsnappedPlace[];
  zones: { bands: number[]; features: number };
}

/** The shop layer's entry: the common fields and how the shops were selected. */
export interface ShopLayerSummary extends LayerSummary {
  byKind: Record<ShopKind, number>;
  /** Shops per chain, and `(none)` for those without one; sorted by name. */
  byChain: Record<string, number>;
  excluded: Record<Exclusion, number>;
  duplicatesRemoved: number;
}

/** A school layer's entry: the common fields, the register year and what the register left out. */
export interface SchoolLayerSummary extends LayerSummary {
  /** The register's statistics year. */
  year: number;
  /** Places by kind label, sorted by kind. */
  byKind: Record<string, number>;
  /**
   * Institutions of the register left out of both school layers, by `olo` code (1 closed,
   * 2 merged, 3 removed, 6 no activity, 7 technical removal), sorted by code.
   */
  leftOutByStatus: Record<string, number>;
}

export interface SchoolLayerInput {
  label: string;
  year: number;
  schools: readonly { kind: string }[];
  unsnapped: readonly UnsnappedPlace[];
  zones: { bands: number[]; features: number };
  leftOutByStatus: Readonly<Record<string, number>>;
}

const sortedCounts = (counts: Readonly<Record<string, number>>): Record<string, number> => {
  const sorted: Record<string, number> = {};
  for (const key of Object.keys(counts).sort()) sorted[key] = counts[key] ?? 0;
  return sorted;
};

export function schoolLayerSummary(input: SchoolLayerInput): SchoolLayerSummary {
  const byKind: Record<string, number> = {};
  for (const school of input.schools) byKind[school.kind] = (byKind[school.kind] ?? 0) + 1;
  return {
    label: input.label,
    total: input.schools.length,
    unsnapped: [...input.unsnapped],
    zones: input.zones,
    year: input.year,
    byKind: sortedCounts(byKind),
    leftOutByStatus: sortedCounts(input.leftOutByStatus),
  };
}

/** A municipality's daycares by source. */
export interface MunicipalityDaycares {
  code: string;
  ptv: number;
  osm: number;
}

/** The daycare layer's entry: the common fields, the counts by source and what was left out. */
export interface DaycareLayerSummary extends LayerSummary {
  bySource: { ptv: number; osm: number };
  /**
   * Every municipality of the area list in code order, then any other code PTV gave; a list,
   * because object keys such as "091" and "445" would not keep their order.
   */
  byMunicipality: MunicipalityDaycares[];
  /** Municipalities of the area list with no PTV daycare. */
  noPtv: string[];
  /** OpenStreetMap kindergartens that no municipality could be found for. */
  osmUnplaced: number;
  ptv: {
    listed: number;
    missing: number;
    serviceLocations: number;
    services: number;
    /** Daycares found by their name and service class, with no service carrying the daycare term. */
    byName: number;
    /** Daycares that only their name shows, with no daycare service. */
    byNameOnly: number;
    /** Named daycares left out because they open later. */
    notOpen: { id: string; name: string; opens: string }[];
    notDaycares: number;
    preschoolOnly: number;
    offices: { id: string; name: string }[];
    noAddress: { id: string; name: string }[];
  };
  osm: { seen: number; closed: number; duplicates: number; added: number };
}

export interface DaycareLayerInput {
  label: string;
  fill: DaycareFill;
  ptv: PtvDaycares;
  /** The municipality codes of the area list, in code order. */
  municipalities: readonly string[];
  /** The municipality of an OpenStreetMap kindergarten; without it, all are unplaced. */
  municipalityOf?: (lon: number, lat: number) => string | null;
  unsnapped: readonly UnsnappedPlace[];
  zones: { bands: number[]; features: number };
}

export function daycareLayerSummary(input: DaycareLayerInput): DaycareLayerSummary {
  const counts = new Map<string, MunicipalityDaycares>(
    input.municipalities.map((code) => [code, { code, ptv: 0, osm: 0 }]),
  );
  const entry = (code: string): MunicipalityDaycares => {
    let found = counts.get(code);
    if (found === undefined) {
      found = { code, ptv: 0, osm: 0 };
      counts.set(code, found);
    }
    return found;
  };
  let osmUnplaced = 0;
  for (const d of input.fill.daycares) {
    const code = d.municipality ?? input.municipalityOf?.(d.lon, d.lat) ?? null;
    if (code === null) {
      osmUnplaced += 1;
      continue;
    }
    entry(code)[d.source] += 1;
  }
  const listed = new Set(input.municipalities);
  const extra = [...counts.values()]
    .filter((m) => !listed.has(m.code))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const byMunicipality = [...input.municipalities.map((code) => entry(code)), ...extra];
  const { read, selection } = input.ptv;
  const fromPtv = input.fill.daycares.length - input.fill.added;
  return {
    label: input.label,
    total: input.fill.daycares.length,
    unsnapped: [...input.unsnapped],
    zones: input.zones,
    bySource: { ptv: fromPtv, osm: input.fill.added },
    byMunicipality,
    noPtv: byMunicipality.filter((m) => listed.has(m.code) && m.ptv === 0).map((m) => m.code),
    osmUnplaced,
    ptv: {
      listed: read.listed,
      missing: read.missing.length,
      serviceLocations: read.channels.length,
      services: input.ptv.services,
      byName: selection.byName,
      byNameOnly: selection.byNameOnly,
      notOpen: [...selection.notOpen],
      notDaycares: selection.notDaycares,
      preschoolOnly: selection.preschoolOnly,
      offices: [...selection.offices],
      noAddress: [...selection.noAddress],
    },
    osm: {
      seen: input.fill.seen,
      closed: input.fill.closed,
      duplicates: input.fill.duplicates,
      added: input.fill.added,
    },
  };
}

/** A place left out of a public transport layer. */
export interface LeftOutPlace {
  id: string;
  name: string;
  /** Its days with service in the days counted. */
  days: number;
}

/** The entry of the railway stations, the metro stations or the tram stops. */
export interface TransitLayerSummary extends LayerSummary {
  /** Places by kind and source, in the order they first appear. */
  counts: { kind: TransitKind; source: TransitSource; count: number }[];
  /** Left out for having service on too few days. */
  rare: LeftOutPlace[];
  /** Served stations left out for being in another country. */
  abroad: LeftOutPlace[];
}

export interface TransitLayerInput {
  label: string;
  places: readonly TransitPlace[];
  rare: readonly TransitPlace[];
  abroad: readonly TransitPlace[];
  unsnapped: readonly UnsnappedPlace[];
  zones: { bands: number[]; features: number };
}

const leftOut = ({ id, name, days }: TransitPlace): LeftOutPlace => ({ id, name, days });

export function transitLayerSummary(input: TransitLayerInput): TransitLayerSummary {
  const counts: TransitLayerSummary['counts'] = [];
  for (const { kind, source } of input.places) {
    const entry = counts.find((c) => c.kind === kind && c.source === source);
    if (entry === undefined) counts.push({ kind, source, count: 1 });
    else entry.count += 1;
  }
  return {
    label: input.label,
    total: input.places.length,
    unsnapped: [...input.unsnapped],
    zones: input.zones,
    counts,
    rare: input.rare.map(leftOut),
    abroad: input.abroad.map(leftOut),
  };
}

/** The entry of the bus stops: too many are left out for naming each. */
export interface BusLayerSummary extends LayerSummary {
  /** The number left out for having service on too few days. */
  rare: number;
  /** Served stops left out for being in another country. */
  abroad: LeftOutPlace[];
  /** The stops of the cities that are counted apart, each with the fewest it may have. */
  cities: CityStops[];
}

export interface BusLayerInput {
  label: string;
  places: readonly TransitPlace[];
  rare: number;
  abroad: readonly TransitPlace[];
  cities: readonly CityStops[];
  unsnapped: readonly UnsnappedPlace[];
  zones: { bands: number[]; features: number };
}

export function busLayerSummary(input: BusLayerInput): BusLayerSummary {
  return {
    label: input.label,
    total: input.places.length,
    unsnapped: [...input.unsnapped],
    zones: input.zones,
    rare: input.rare,
    abroad: input.abroad.map(leftOut),
    cities: [...input.cities],
  };
}

export interface LayersSummary {
  source: SourceInfo;
  licence: 'ODbL-1.0';
  attribution: string;
  tools: { osmium: string; gdal: string };
  network: {
    roads: number;
    excludedRoads: number;
    roadKm: number;
    ferries: number;
    footFerries: number;
    ferryKm: number;
    missingRefs: number;
  };
  /** The zone raster shared by every layer. */
  grid: { cellMetres: number; bufferMetres: number };
  /** The sources other than OpenStreetMap, when the release has their layers. */
  sources?: OtherSources;
  /** One entry per layer id, in the release's layer order. */
  layers: { shops: ShopLayerSummary } & Record<string, LayerSummary>;
}

/** The school register, PTV and the timetables: what was read, when, and under which licence. */
export interface OtherSources {
  schools: {
    name: string;
    url: string;
    /** The register's statistics year. */
    year: number;
    /** Institutions read, operating or not. */
    read: number;
    licence: 'CC-BY-4.0';
  };
  ptv: {
    name: string;
    api: string;
    /** The UTC date the service locations were read. */
    readDate: string;
    licence: 'CC0-1.0';
  };
  transit: {
    /** The UTC date every timetable was read. */
    readDate: string;
    timetables: TimetableSource[];
    licence: 'CC-BY-4.0';
  };
}

export interface ShopLayerInput {
  label: string;
  shops: readonly Shop[];
  excluded: Record<Exclusion, number>;
  duplicatesRemoved: number;
  unsnapped: readonly Shop[];
  zones: { bands: number[]; features: number };
}

export interface SummaryInput {
  source: SourceInfo;
  tools: { osmium: string; gdal: string };
  network: NetworkCounts;
  grid: { cellMetres: number; bufferMetres: number };
  shops: ShopLayerInput;
  sources?: OtherSources;
  /** The other layers' entries, in the release's layer order after the shops. */
  others?: Readonly<Record<string, LayerSummary>>;
}

const km = (v: number): number => Math.round(v * 10) / 10;

export function shopLayerSummary(input: ShopLayerInput): ShopLayerSummary {
  const byKind: Record<ShopKind, number> = { supermarket: 0, grocery: 0, convenience: 0 };
  const chains = new Map<string, number>();
  for (const shop of input.shops) {
    byKind[shop.kind]++;
    const chain = shop.chain ?? '(none)';
    chains.set(chain, (chains.get(chain) ?? 0) + 1);
  }
  const byChain: Record<string, number> = {};
  for (const name of [...chains.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    byChain[name] = chains.get(name)!;
  }
  return {
    label: input.label,
    total: input.shops.length,
    unsnapped: input.unsnapped.map((s) => ({ type: s.type, id: s.id, name: s.name ?? null })),
    zones: input.zones,
    byKind,
    byChain,
    excluded: input.excluded,
    duplicatesRemoved: input.duplicatesRemoved,
  };
}

export function buildSummary(input: SummaryInput): LayersSummary {
  const n = input.network;
  return {
    source: input.source,
    licence: 'ODbL-1.0',
    attribution: '© OpenStreetMap contributors',
    tools: input.tools,
    network: {
      roads: n.roads,
      excludedRoads: n.excludedRoads,
      roadKm: km(n.roadKm),
      ferries: n.ferries,
      footFerries: n.footFerries,
      ferryKm: km(n.ferryKm),
      missingRefs: n.missingRefs,
    },
    grid: input.grid,
    ...(input.sources === undefined ? {} : { sources: input.sources }),
    layers: { shops: shopLayerSummary(input.shops), ...input.others },
  };
}
