// The car road network as an undirected graph in compressed sparse row form, over a node table
// held in sorted typed arrays (OPL lists nodes sorted by id, so no Map of millions of entries).
// Coordinates are kept both as longitude and latitude and in ETRS-TM35FIN metres.

import { toTm35 } from './tm35fin.ts';

/** Road types a car may use: from motorways down to service roads. */
export const ROAD_TYPES: ReadonlySet<string> = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
  'living_street',
  'service',
  'road',
]);

const CLOSED = new Set(['private', 'no']);

export type WayRole = 'road' | 'ferry' | 'excluded road' | 'foot ferry' | undefined;

/** What a way is in the network: a car road, a car ferry, a road or ferry left out, or nothing. */
export function wayRole(tags: Readonly<Record<string, string>>): WayRole {
  if (tags.highway !== undefined && ROAD_TYPES.has(tags.highway)) {
    if (
      CLOSED.has(tags.access ?? '') ||
      CLOSED.has(tags.motor_vehicle ?? '') ||
      CLOSED.has(tags.motorcar ?? '')
    ) {
      return 'excluded road';
    }
    return 'road';
  }
  if (tags.route === 'ferry') {
    return tags.motor_vehicle === 'yes' || tags.motorcar === 'yes' ? 'ferry' : 'foot ferry';
  }
  return undefined;
}

function grow<T extends Float64Array | Uint32Array | Float32Array>(array: T, size: number): T {
  const next = new (array.constructor as new (n: number) => T)(size);
  next.set(array);
  return next;
}

export class NodeTable {
  ids = new Float64Array(1 << 16);
  lon = new Float64Array(1 << 16);
  lat = new Float64Array(1 << 16);
  x = new Float64Array(1 << 16);
  y = new Float64Array(1 << 16);
  count = 0;

  /** Adds a node; ids must arrive in increasing order. */
  add(id: number, lon: number, lat: number): number {
    if (this.count > 0 && id <= this.ids[this.count - 1]!) {
      throw new Error(`node ${id} is out of order: the OPL file must be sorted by id`);
    }
    if (this.count === this.ids.length) {
      const size = this.ids.length * 2;
      this.ids = grow(this.ids, size);
      this.lon = grow(this.lon, size);
      this.lat = grow(this.lat, size);
      this.x = grow(this.x, size);
      this.y = grow(this.y, size);
    }
    const [x, y] = toTm35(lon, lat);
    const i = this.count++;
    this.ids[i] = id;
    this.lon[i] = lon;
    this.lat[i] = lat;
    this.x[i] = x;
    this.y[i] = y;
    return i;
  }

  /** The index of node `id`, or -1. */
  index(id: number): number {
    let lo = 0;
    let hi = this.count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const v = this.ids[mid]!;
      if (v < id) lo = mid + 1;
      else if (v > id) hi = mid - 1;
      else return mid;
    }
    return -1;
  }

  distance(a: number, b: number): number {
    return Math.hypot(this.x[a]! - this.x[b]!, this.y[a]! - this.y[b]!);
  }
}

export interface Graph {
  nodes: NodeTable;
  /** Segments: both end node indices and the length in metres. */
  segA: Uint32Array;
  segB: Uint32Array;
  segLength: Float32Array;
  segCount: number;
  /** CSR adjacency: neighbours of node i are `neighbour[offset[i] .. offset[i + 1])`. */
  offset: Uint32Array;
  neighbour: Uint32Array;
  length: Float32Array;
}

export interface NetworkCounts {
  roads: number;
  excludedRoads: number;
  ferries: number;
  footFerries: number;
  roadKm: number;
  ferryKm: number;
  missingRefs: number;
}

export class GraphBuilder {
  private segA = new Uint32Array(1 << 16);
  private segB = new Uint32Array(1 << 16);
  private segLength = new Float32Array(1 << 16);
  private segCount = 0;
  readonly counts: NetworkCounts = {
    roads: 0,
    excludedRoads: 0,
    ferries: 0,
    footFerries: 0,
    roadKm: 0,
    ferryKm: 0,
    missingRefs: 0,
  };

  readonly nodes: NodeTable;

  constructor(nodes: NodeTable) {
    this.nodes = nodes;
  }

  /** Adds a way by its node ids and tags; ignores ways that are not part of the network. */
  addWay(tags: Readonly<Record<string, string>>, refs: readonly number[]): void {
    const role = wayRole(tags);
    if (role === undefined) return;
    if (role === 'excluded road') {
      this.counts.excludedRoads++;
      return;
    }
    if (role === 'foot ferry') {
      this.counts.footFerries++;
      return;
    }
    if (role === 'ferry') this.counts.ferries++;
    else this.counts.roads++;
    let previous = -1;
    for (const ref of refs) {
      const i = this.nodes.index(ref);
      if (i < 0) {
        this.counts.missingRefs++;
        previous = -1;
        continue;
      }
      if (previous >= 0 && previous !== i) {
        const metres = this.nodes.distance(previous, i);
        this.addSegment(previous, i, metres);
        if (role === 'ferry') this.counts.ferryKm += metres / 1000;
        else this.counts.roadKm += metres / 1000;
      }
      previous = i;
    }
  }

  private addSegment(a: number, b: number, metres: number): void {
    if (this.segCount === this.segA.length) {
      const size = this.segA.length * 2;
      this.segA = grow(this.segA, size);
      this.segB = grow(this.segB, size);
      this.segLength = grow(this.segLength, size);
    }
    this.segA[this.segCount] = a;
    this.segB[this.segCount] = b;
    this.segLength[this.segCount] = metres;
    this.segCount++;
  }

  build(): Graph {
    const n = this.nodes.count;
    const m = this.segCount;
    const offset = new Uint32Array(n + 1);
    for (let s = 0; s < m; s++) {
      offset[this.segA[s]! + 1]!++;
      offset[this.segB[s]! + 1]!++;
    }
    for (let i = 0; i < n; i++) offset[i + 1]! += offset[i]!;
    const fill = offset.slice(0, n);
    const neighbour = new Uint32Array(2 * m);
    const length = new Float32Array(2 * m);
    for (let s = 0; s < m; s++) {
      const a = this.segA[s]!;
      const b = this.segB[s]!;
      const w = this.segLength[s]!;
      neighbour[fill[a]!] = b;
      length[fill[a]!++] = w;
      neighbour[fill[b]!] = a;
      length[fill[b]!++] = w;
    }
    return {
      nodes: this.nodes,
      segA: this.segA.subarray(0, m),
      segB: this.segB.subarray(0, m),
      segLength: this.segLength.subarray(0, m),
      segCount: m,
      offset,
      neighbour,
      length,
    };
  }
}
