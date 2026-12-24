// Reads the filtered extract as OPL lines (nodes, then ways, then relations, each sorted by id, as
// `osmium cat` writes them) into the node table, the road graph, the list of grocery shops and the
// list of kindergartens. A kindergarten is never a shop: the two lists are read independently.

import { GraphBuilder, NodeTable, wayRole, type Graph, type NetworkCounts } from './graph.ts';
import { parseOplLine } from './opl.ts';
import { classifyShop, ringCentre, type Exclusion, type OsmType, type Shop } from './select.ts';

export interface Loaded {
  graph: Graph;
  network: NetworkCounts;
  /** Every counted shop, before duplicate removal, in file order. */
  shops: Shop[];
  excluded: Record<Exclusion, number>;
  /** Shops whose way or relation had none of its nodes or member ways in the file. */
  withoutGeometry: number;
  /**
   * Every object tagged `amenity=kindergarten` with a location, in file order, with its tags so
   * that the daycare rules can be applied later. Ways and relations are placed at their centre.
   */
  kindergartens: Kindergarten[];
}

export interface Kindergarten {
  type: OsmType;
  id: number;
  tags: Record<string, string>;
  lon: number;
  lat: number;
}

const isKindergarten = (tags: Record<string, string>): boolean => tags.amenity === 'kindergarten';

interface Sum {
  lon: number;
  lat: number;
  n: number;
}

export async function loadOpl(lines: AsyncIterable<string> | Iterable<string>): Promise<Loaded> {
  const nodes = new NodeTable();
  let builder: GraphBuilder | undefined;
  const shops: Shop[] = [];
  const kindergartens: Kindergarten[] = [];
  const excluded: Record<Exclusion, number> = { closed: 0, fuel: 0, brand: 0, kiosk: 0 };
  let withoutGeometry = 0;
  // Node sums of ways outside the network, for the centres of shop relations' member ways.
  const wayNodes = new Map<number, Sum>();
  let phase = 0;

  const placeKindergarten = (
    type: OsmType,
    id: number,
    tags: Record<string, string>,
    point: [number, number] | undefined,
  ): void => {
    if (point) kindergartens.push({ type, id, tags, lon: point[0], lat: point[1] });
  };

  const consider = (
    type: OsmType,
    id: number,
    tags: Record<string, string>,
    point: [number, number] | undefined,
  ): void => {
    const verdict = classifyShop(tags);
    if (!verdict.counts) {
      if (verdict.reason !== 'not a shop') excluded[verdict.reason]++;
      return;
    }
    if (!point) {
      withoutGeometry++;
      return;
    }
    shops.push({
      type,
      id,
      kind: verdict.kind,
      name: tags.name,
      chain: verdict.chain,
      lon: point[0],
      lat: point[1],
    });
  };

  for await (const line of lines) {
    if (line === '') continue;
    const object = parseOplLine(line);
    const order = object.type === 'n' ? 0 : object.type === 'w' ? 1 : 2;
    if (order < phase) throw new Error(`OPL objects out of order at ${line.slice(0, 40)}`);
    phase = order;
    if (object.type === 'n') {
      nodes.add(object.id, object.lon!, object.lat!);
      if (object.tags.shop !== undefined)
        consider('node', object.id, object.tags, [object.lon!, object.lat!]);
      if (isKindergarten(object.tags))
        placeKindergarten('node', object.id, object.tags, [object.lon!, object.lat!]);
      continue;
    }
    builder ??= new GraphBuilder(nodes);
    if (object.type === 'w') {
      const refs = object.refs ?? [];
      builder.addWay(object.tags, refs);
      const kindergarten = isKindergarten(object.tags);
      if (wayRole(object.tags) !== undefined && object.tags.shop === undefined && !kindergarten)
        continue;
      const points: [number, number][] = [];
      for (const ref of refs) {
        const i = nodes.index(ref);
        if (i >= 0) points.push([nodes.lon[i]!, nodes.lat[i]!]);
      }
      if (object.tags.shop !== undefined) {
        consider('way', object.id, object.tags, points.length > 0 ? ringCentre(points) : undefined);
      }
      if (kindergarten) {
        placeKindergarten(
          'way',
          object.id,
          object.tags,
          points.length > 0 ? ringCentre(points) : undefined,
        );
      }
      if (points.length > 0) {
        const sum: Sum = { lon: 0, lat: 0, n: points.length };
        for (const [lon, lat] of points) {
          sum.lon += lon;
          sum.lat += lat;
        }
        wayNodes.set(object.id, sum);
      }
      continue;
    }
    const kindergarten = isKindergarten(object.tags);
    if (object.tags.shop === undefined && !kindergarten) continue;
    let lon = 0;
    let lat = 0;
    let n = 0;
    for (const member of object.members ?? []) {
      if (member.type !== 'w' || (member.role !== 'outer' && member.role !== '')) continue;
      const sum = wayNodes.get(member.id);
      if (!sum) continue;
      lon += sum.lon;
      lat += sum.lat;
      n += sum.n;
    }
    const centre: [number, number] | undefined = n > 0 ? [lon / n, lat / n] : undefined;
    if (object.tags.shop !== undefined) consider('relation', object.id, object.tags, centre);
    if (kindergarten) placeKindergarten('relation', object.id, object.tags, centre);
  }
  builder ??= new GraphBuilder(nodes);
  return {
    graph: builder.build(),
    network: builder.counts,
    shops,
    excluded,
    withoutGeometry,
    kindergartens,
  };
}
