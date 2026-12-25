// Road distance from every network node to the nearest shop: shops are joined to the nearest road
// segment within 500 m, of a connected road network when there is one, then one Dijkstra search runs from all of them at once and stops at
// the layer's longest distance. Distances stay Float64 throughout: a Float32 distance compared with the Float64 value
// just pushed to the heap would make the search skip most nodes.

import type { Graph } from './graph.ts';

export const SNAP_METRES = 500;
/**
 * Pieces of network shorter than this in all, with no connection to the rest, are used only when
 * no longer one is within reach: yards and roads behind a private road, unlike a small island.
 */
export const CONNECTED_METRES = 10000;

/** For each node, 1 when the piece of network it is connected to is at least `CONNECTED_METRES`. */
function connectedNodes({ nodes, segA, segB, segLength, segCount }: Graph): Uint8Array {
  const parent = Uint32Array.from({ length: nodes.count }, (_, i) => i);
  const root = (node: number): number => {
    let i = node;
    while (parent[i]! !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let s = 0; s < segCount; s++) {
    const a = root(segA[s]!);
    const b = root(segB[s]!);
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  }
  const metres = new Float64Array(nodes.count);
  for (let s = 0; s < segCount; s++) metres[root(segA[s]!)]! += segLength[s]!;
  const connected = new Uint8Array(nodes.count);
  for (let i = 0; i < nodes.count; i++) {
    if (metres[root(i)]! >= CONNECTED_METRES) connected[i] = 1;
  }
  return connected;
}

/** Uniform grid over the segments, in compressed sparse row form. */
export class SegmentIndex {
  readonly cell = SNAP_METRES;
  private readonly x0: number;
  private readonly y0: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly start: Uint32Array;
  private readonly items: Uint32Array;

  private readonly graph: Graph;
  private readonly connected: Uint8Array;

  constructor(graph: Graph) {
    this.graph = graph;
    this.connected = connectedNodes(graph);
    const { nodes, segA, segB, segCount } = graph;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < nodes.count; i++) {
      x0 = Math.min(x0, nodes.x[i]!);
      y0 = Math.min(y0, nodes.y[i]!);
      x1 = Math.max(x1, nodes.x[i]!);
      y1 = Math.max(y1, nodes.y[i]!);
    }
    if (nodes.count === 0) [x0, y0, x1, y1] = [0, 0, 0, 0];
    this.x0 = x0;
    this.y0 = y0;
    this.cols = Math.floor((x1 - x0) / this.cell) + 1;
    this.rows = Math.floor((y1 - y0) / this.cell) + 1;
    const counts = new Uint32Array(this.cols * this.rows + 1);
    const visit = (s: number, f: (c: number) => void): void => {
      const a = segA[s]!;
      const b = segB[s]!;
      const cx0 = this.col(Math.min(nodes.x[a]!, nodes.x[b]!));
      const cx1 = this.col(Math.max(nodes.x[a]!, nodes.x[b]!));
      const cy0 = this.row(Math.min(nodes.y[a]!, nodes.y[b]!));
      const cy1 = this.row(Math.max(nodes.y[a]!, nodes.y[b]!));
      for (let cy = cy0; cy <= cy1; cy++)
        for (let cx = cx0; cx <= cx1; cx++) f(cy * this.cols + cx);
    };
    for (let s = 0; s < segCount; s++) visit(s, (c) => counts[c + 1]!++);
    for (let c = 0; c < this.cols * this.rows; c++) counts[c + 1]! += counts[c]!;
    this.start = counts;
    this.items = new Uint32Array(counts[this.cols * this.rows]!);
    const fill = counts.slice(0, this.cols * this.rows);
    for (let s = 0; s < segCount; s++) visit(s, (c) => (this.items[fill[c]!++] = s));
  }

  private col(x: number): number {
    return Math.min(this.cols - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
  }

  private row(y: number): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor((y - this.y0) / this.cell)));
  }

  /**
   * The nearest segment to (x, y) within `SNAP_METRES`, of a connected network when one is within
   * reach, else of any piece: its index, the straight-line offset, and
   * the position along it from end A (0..1). Undefined when no segment is that close.
   */
  nearest(x: number, y: number): { segment: number; offset: number; t: number } | undefined {
    const { nodes, segA, segB } = this.graph;
    const cx = Math.floor((x - this.x0) / this.cell);
    const cy = Math.floor((y - this.y0) / this.cell);
    let best: { segment: number; offset: number; t: number; connected: number } | undefined;
    for (let dy = -1; dy <= 1; dy++) {
      const r = cy + dy;
      if (r < 0 || r >= this.rows) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const c = cx + dx;
        if (c < 0 || c >= this.cols) continue;
        const cell = r * this.cols + c;
        for (let k = this.start[cell]!; k < this.start[cell + 1]!; k++) {
          const s = this.items[k]!;
          const ax = nodes.x[segA[s]!]!;
          const ay = nodes.y[segA[s]!]!;
          const vx = nodes.x[segB[s]!]! - ax;
          const vy = nodes.y[segB[s]!]! - ay;
          const len2 = vx * vx + vy * vy;
          const t =
            len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len2));
          const offset = Math.hypot(ax + t * vx - x, ay + t * vy - y);
          if (offset > SNAP_METRES) continue;
          const connected = this.connected[segA[s]!]!;
          if (
            !best ||
            connected > best.connected ||
            (connected === best.connected &&
              (offset < best.offset || (offset === best.offset && s < best.segment)))
          ) {
            best = { segment: s, offset, t, connected };
          }
        }
      }
    }
    return best;
  }
}

/** A binary min-heap of (distance, node) on growable typed arrays. */
class Heap {
  private keys = new Float64Array(1 << 16);
  private values = new Uint32Array(1 << 16);
  size = 0;

  push(key: number, value: number): void {
    if (this.size === this.keys.length) {
      const keys = new Float64Array(this.size * 2);
      keys.set(this.keys);
      this.keys = keys;
      const values = new Uint32Array(this.size * 2);
      values.set(this.values);
      this.values = values;
    }
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= key) break;
      this.keys[i] = this.keys[p]!;
      this.values[i] = this.values[p]!;
      i = p;
    }
    this.keys[i] = key;
    this.values[i] = value;
  }

  /** Removes the smallest entry; returns its node, with its key in `lastKey`. */
  pop(): number {
    const top = this.values[0]!;
    this.lastKey = this.keys[0]!;
    const key = this.keys[--this.size]!;
    const value = this.values[this.size]!;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= this.size) break;
      const r = l + 1;
      const c = r < this.size && this.keys[r]! < this.keys[l]! ? r : l;
      if (this.keys[c]! >= key) break;
      this.keys[i] = this.keys[c]!;
      this.values[i] = this.values[c]!;
      i = c;
    }
    this.keys[i] = key;
    this.values[i] = value;
    return top;
  }

  lastKey = 0;
}

export interface Distances {
  /** Where the search stopped, in metres. */
  limit: number;
  /** Metres to the nearest shop per node; Infinity when farther than `limit` or unreachable. */
  metres: Float64Array;
  /** The index (into the shop list) of that nearest shop per node, or -1. */
  shop: Int32Array;
  /** Indices of shops with no road within 500 m. */
  unsnapped: number[];
}

/**
 * The multi-source search. Each shop at (x, y) seeds both ends of its nearest segment with the
 * straight-line offset plus the distance along the segment to that end. The search stops at
 * `limit` metres.
 */
export function shopDistances(
  graph: Graph,
  index: SegmentIndex,
  shops: readonly { x: number; y: number }[],
  limit: number,
): Distances {
  const n = graph.nodes.count;
  const metres = new Float64Array(n).fill(Infinity);
  const shop = new Int32Array(n).fill(-1);
  const heap = new Heap();
  const unsnapped: number[] = [];
  const seed = (node: number, d: number, s: number): void => {
    if (d > limit) return;
    if (d < metres[node]! || (d === metres[node]! && s < shop[node]!)) {
      metres[node] = d;
      shop[node] = s;
      heap.push(d, node);
    }
  };
  shops.forEach(({ x, y }, s) => {
    const hit = index.nearest(x, y);
    if (!hit) {
      unsnapped.push(s);
      return;
    }
    const length = graph.segLength[hit.segment]!;
    seed(graph.segA[hit.segment]!, hit.offset + hit.t * length, s);
    seed(graph.segB[hit.segment]!, hit.offset + (1 - hit.t) * length, s);
  });
  const { offset, neighbour, length } = graph;
  while (heap.size > 0) {
    const v = heap.pop();
    const d = heap.lastKey;
    if (d > metres[v]!) continue;
    for (let k = offset[v]!; k < offset[v + 1]!; k++) {
      const u = neighbour[k]!;
      const nd = d + length[k]!;
      if (nd <= limit && nd < metres[u]!) {
        metres[u] = nd;
        shop[u] = shop[v]!;
        heap.push(nd, u);
      }
    }
  }
  return { limit, metres, shop, unsnapped };
}

/**
 * The road distance at a point: joined to a segment within 500 m like a shop, then the
 * shorter way to a shop through either end. Undefined when no road is near or no shop reachable.
 */
export function distanceAt(
  graph: Graph,
  index: SegmentIndex,
  distances: Distances,
  x: number,
  y: number,
): { metres: number; shop: number } | undefined {
  const hit = index.nearest(x, y);
  if (!hit) return undefined;
  const length = graph.segLength[hit.segment]!;
  const a = graph.segA[hit.segment]!;
  const b = graph.segB[hit.segment]!;
  const viaA = distances.metres[a]! + hit.t * length;
  const viaB = distances.metres[b]! + (1 - hit.t) * length;
  const metres = Math.min(viaA, viaB);
  if (!Number.isFinite(metres)) return undefined;
  return {
    metres: hit.offset + metres,
    shop: viaA <= viaB ? distances.shop[a]! : distances.shop[b]!,
  };
}
