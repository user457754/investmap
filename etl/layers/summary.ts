// summary.json of a layer release: where the data came from, the road network every layer's
// zones were searched on, and per layer what was counted and left out and the zones it produced.
// Everything in it follows from the extract and the tool versions, so the same extract gives the
// same summary.

import type { NetworkCounts } from './graph.ts';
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
  /** One entry per layer id, in the release's layer order. */
  layers: { shops: ShopLayerSummary } & Record<string, LayerSummary>;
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
    layers: { shops: shopLayerSummary(input.shops) },
  };
}
