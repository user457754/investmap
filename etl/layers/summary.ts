// summary.json of a shop release: where the data came from, what was counted and left out, and
// the network and zones it produced. Everything in it follows from the extract and the tool
// versions, so the same extract gives the same summary.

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

export interface ShopSummary {
  source: SourceInfo;
  licence: 'ODbL-1.0';
  attribution: string;
  tools: { osmium: string; gdal: string };
  shops: {
    total: number;
    byKind: Record<ShopKind, number>;
    /** Shops per chain, and `(none)` for those without one; sorted by name. */
    byChain: Record<string, number>;
    excluded: Record<Exclusion, number>;
    duplicatesRemoved: number;
    /** Shops with no road within 500 m: shown as shops, without a zone. */
    unsnapped: { type: string; id: number; name: string | null }[];
  };
  network: {
    roads: number;
    excludedRoads: number;
    roadKm: number;
    ferries: number;
    footFerries: number;
    ferryKm: number;
    missingRefs: number;
  };
  zones: { cellMetres: number; bufferMetres: number; bands: number[]; features: number };
}

export interface SummaryInput {
  source: SourceInfo;
  tools: { osmium: string; gdal: string };
  shops: readonly Shop[];
  excluded: Record<Exclusion, number>;
  duplicatesRemoved: number;
  unsnapped: readonly Shop[];
  network: NetworkCounts;
  zones: { cellMetres: number; bufferMetres: number; bands: number[]; features: number };
}

const km = (v: number): number => Math.round(v * 10) / 10;

export function buildSummary(input: SummaryInput): ShopSummary {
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
  const n = input.network;
  return {
    source: input.source,
    licence: 'ODbL-1.0',
    attribution: '© OpenStreetMap contributors',
    tools: input.tools,
    shops: {
      total: input.shops.length,
      byKind,
      byChain,
      excluded: input.excluded,
      duplicatesRemoved: input.duplicatesRemoved,
      unsnapped: input.unsnapped.map((s) => ({ type: s.type, id: s.id, name: s.name ?? null })),
    },
    network: {
      roads: n.roads,
      excludedRoads: n.excludedRoads,
      roadKm: km(n.roadKm),
      ferries: n.ferries,
      footFerries: n.footFerries,
      ferryKm: km(n.ferryKm),
      missingRefs: n.missingRefs,
    },
    zones: input.zones,
  };
}
