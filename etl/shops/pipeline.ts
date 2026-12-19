// The whole shop pipeline on one OpenStreetMap extract: osmium filters it to roads, ferries and
// shops and writes it as OPL; Node loads it, picks the grocery shops, joins them to the roads and
// computes the road distances and the zone raster; GDAL turns the raster into polygons; the
// release assets, the summary and the checks follow.

import { createHash } from 'node:crypto';
import {
  closeSync,
  createReadStream,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
} from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';

import { checkShopData, type ReferencePoint, type ReferenceResult } from './check.ts';
import { distanceAt, SegmentIndex, shopDistances } from './distance.ts';
import { loadOpl } from './load.ts';
import {
  contentSha256,
  polygonize,
  runTool,
  writeShops,
  writeSummary,
  writeZones,
  type Asset,
} from './polygons.ts';
import {
  bandRaster,
  bandsPresent,
  BUFFER_METRES,
  distanceRaster,
  writeBands,
  type Grid,
  fillOutside,
  insideMask,
  parsePoly,
} from './raster.ts';
import { removeDuplicates, type Shop } from './select.ts';
import { buildSummary, type ShopSummary } from './summary.ts';
import { toTm35 } from './tm35fin.ts';

/** The road types, ferries and shop kinds osmium keeps; everything else is dropped. */
/** Finland's boundary polygon in osmium's poly format, from Geofabrik's extract definitions. */
export const FINLAND_POLY = join(import.meta.dirname, 'finland.poly');

export const OSMIUM_FILTER = [
  'w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified,residential,living_street,service,road',
  'w/route=ferry',
  'nwr/shop=supermarket,grocery,convenience',
];

const OSMIUM = 'osmium-tool (the osmium-tool package)';
const GDAL = 'GDAL (the gdal-bin package)';
export const CELL_METRES = 100;

export interface PipelineOptions {
  /** The OpenStreetMap extract (.osm.pbf). */
  pbf: string;
  /** Its download URL, for the summary. */
  sourceUrl: string;
  /** Working directory for the large intermediate files; emptied first. */
  work: string;
  /** Where the release assets are written. */
  out: string;
  references: readonly ReferencePoint[];
  /** The shop count of the locked release, for the drop check. */
  previousCount: number | undefined;
  /** Progress lines. */
  log?: (line: string) => void;
}

export interface PipelineResult {
  assets: Asset[];
  contentSha256: string;
  summary: ShopSummary;
  shops: Shop[];
  references: ReferenceResult[];
  problems: string[];
}

/** SHA-256, MD5 and size of a file, read in 8 MiB blocks so a large extract is never held whole. */
function fileHashes(path: string): { sha256: string; md5: string; bytes: number } {
  const sha = createHash('sha256');
  const md5 = createHash('md5');
  const block = Buffer.alloc(8 * 1024 * 1024);
  const fd = openSync(path, 'r');
  let total = 0;
  try {
    for (;;) {
      const n = readSync(fd, block, 0, block.length, null);
      if (n === 0) break;
      sha.update(block.subarray(0, n));
      md5.update(block.subarray(0, n));
      total += n;
    }
  } finally {
    closeSync(fd);
  }
  return { sha256: sha.digest('hex'), md5: md5.digest('hex'), bytes: total };
}

/** The extract's replication timestamp, or the newest object's timestamp when there is none. */
function osmTimestamp(pbf: string): string {
  const header = runTool(
    'osmium',
    ['fileinfo', '-g', 'header.option.osmosis_replication_timestamp', pbf],
    OSMIUM,
  ).trim();
  if (header !== '') return header;
  const last = runTool(
    'osmium',
    ['fileinfo', '-e', '-g', 'data.timestamp.last', pbf],
    OSMIUM,
  ).trim();
  if (last === '') throw new Error(`${pbf}: no replication or object timestamp`);
  return last;
}

/** Reads the version numbers from `osmium --version` and `ogr2ogr --version`. GDAL prints
 * `GDAL 3.10.3, released …` and, from 3.12, `GDAL 3.12.2 "Chicoutimi", released …`. */
export function parseToolVersions(
  osmiumOut: string,
  gdalOut: string,
): { osmium: string; gdal: string } {
  const osmium = /osmium version (\d+(?:\.\d+)+)/.exec(osmiumOut)?.[1];
  const gdal = /GDAL (\d+(?:\.\d+)+)/.exec(gdalOut)?.[1];
  if (!osmium || !gdal) throw new Error('could not read the osmium or GDAL version');
  return { osmium, gdal };
}

function toolVersions(): { osmium: string; gdal: string } {
  return parseToolVersions(
    runTool('osmium', ['--version'], OSMIUM),
    runTool('ogr2ogr', ['--version'], GDAL),
  );
}

/** The grid of 100 m cells covering the network with a 1 km margin, aligned to whole cells. */
export function gridAround(
  x: Float64Array,
  y: Float64Array,
  count: number,
  cell = CELL_METRES,
): Grid {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < count; i++) {
    x0 = Math.min(x0, x[i]!);
    y0 = Math.min(y0, y[i]!);
    x1 = Math.max(x1, x[i]!);
    y1 = Math.max(y1, y[i]!);
  }
  if (count === 0) throw new Error('the extract has no nodes');
  const margin = 1000;
  const west = Math.floor((x0 - margin) / cell) * cell;
  const north = Math.ceil((y1 + margin) / cell) * cell;
  const east = Math.ceil((x1 + margin) / cell) * cell;
  const south = Math.floor((y0 - margin) / cell) * cell;
  return { x0: west, y1: north, cell, cols: (east - west) / cell, rows: (north - south) / cell };
}

function shopBounds(shops: readonly Shop[]): [number, number, number, number] | undefined {
  if (shops.length === 0) return undefined;
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of shops) {
    box[0] = Math.min(box[0], s.lon);
    box[1] = Math.min(box[1], s.lat);
    box[2] = Math.max(box[2], s.lon);
    box[3] = Math.max(box[3], s.lat);
  }
  return box;
}

export async function runPipeline(options: PipelineOptions): Promise<PipelineResult> {
  const log = options.log ?? (() => {});
  const started = performance.now();
  const step = (text: string): void =>
    log(`${((performance.now() - started) / 1000).toFixed(1).padStart(6)} s  ${text}`);

  rmSync(options.work, { recursive: true, force: true });
  mkdirSync(options.work, { recursive: true });
  mkdirSync(options.out, { recursive: true });

  const tools = toolVersions();
  const hashes = fileHashes(options.pbf);
  const osm = osmTimestamp(options.pbf);
  step(`extract ${options.pbf}: ${hashes.bytes} bytes, OpenStreetMap data of ${osm}`);

  const filtered = join(options.work, 'filtered.osm.pbf');
  const clipped = join(options.work, 'clipped.osm.pbf');
  const opl = join(options.work, 'filtered.opl');
  runTool(
    'osmium',
    ['tags-filter', '--overwrite', '-o', filtered, options.pbf, ...OSMIUM_FILTER],
    OSMIUM,
  );
  // Clipping to one committed boundary makes the result independent of which extract (the main
  // download or its mirror, which cuts Finland out with a wider boundary) was read.
  runTool(
    'osmium',
    [
      'extract',
      '--overwrite',
      '--polygon',
      FINLAND_POLY,
      '--strategy',
      'complete_ways',
      '-o',
      clipped,
      filtered,
    ],
    OSMIUM,
  );
  rmSync(filtered, { force: true });
  runTool('osmium', ['cat', '--overwrite', '-f', 'opl', '-o', opl, clipped], OSMIUM);
  rmSync(clipped, { force: true });
  step('filtered to roads, ferries and shops, clipped to the Finland boundary');

  const loaded = await loadOpl(
    createInterface({ input: createReadStream(opl), crlfDelay: Infinity }),
  );
  rmSync(opl, { force: true });
  const { graph } = loaded;
  step(
    `loaded ${graph.nodes.count} nodes, ${graph.segCount} segments, ${loaded.shops.length} shops`,
  );

  const deduplicated = removeDuplicates(loaded.shops);
  const shops = deduplicated.shops;
  const index = new SegmentIndex(graph);
  const projected = shops.map((s) => {
    const [x, y] = toTm35(s.lon, s.lat);
    return { x, y };
  });
  const distances = shopDistances(graph, index, projected);
  step(`road distances from ${shops.length - distances.unsnapped.length} joined shops`);

  const references: ReferenceResult[] = options.references.map((point) => {
    const [x, y] = toTm35(point.lon, point.lat);
    const found = distanceAt(graph, index, distances, x, y);
    return {
      point,
      km: found ? Math.round(found.metres / 100) / 10 : null,
      shop:
        found && found.shop >= 0
          ? (shops[found.shop]?.name ?? shops[found.shop]?.chain)
          : undefined,
    };
  });

  const grid = gridAround(graph.nodes.x, graph.nodes.y, graph.nodes.count);
  const boundary = parsePoly(readFileSync(FINLAND_POLY, 'utf8')).map((ring) =>
    ring.map(([lon, lat]) => toTm35(lon, lat)),
  );
  const bands = fillOutside(
    bandRaster(distanceRaster(grid, graph, distances)),
    insideMask(grid, boundary),
  );
  const present = bandsPresent(bands);
  const vrtPath = writeBands(grid, bands, join(options.work, 'bands'));
  step(
    `zone raster ${grid.cols} x ${grid.rows} cells of ${grid.cell} m, bands ${present.join(', ') || 'none'}`,
  );

  const geojsonl = polygonize(vrtPath, options.work);
  rmSync(join(options.work, 'bands.bin'), { force: true });
  const zones = await writeZones(options.out, geojsonl);
  rmSync(geojsonl, { force: true });
  step(`${zones.features} zone polygons, ${zones.bytes} bytes gzipped`);

  const shopsAsset = writeShops(options.out, shops);
  const summary = buildSummary({
    source: {
      url: options.sourceUrl,
      bytes: hashes.bytes,
      sha256: hashes.sha256,
      md5: hashes.md5,
      osm,
    },
    tools,
    shops,
    excluded: loaded.excluded,
    duplicatesRemoved: deduplicated.removed,
    unsnapped: distances.unsnapped.map((i) => shops[i]!),
    network: loaded.network,
    zones: {
      cellMetres: grid.cell,
      bufferMetres: BUFFER_METRES,
      bands: present,
      features: zones.features,
    },
  });
  const summaryAsset = writeSummary(options.out, summary);
  const assets: Asset[] = [shopsAsset, zones, summaryAsset];

  const problems = checkShopData({
    shopCount: shops.length,
    previousCount: options.previousCount,
    shopBounds: shopBounds(shops),
    zoneBounds: zones.bounds,
    bands: present,
    ferries: loaded.network.ferries,
    references,
  });
  step(`checked: ${problems.length === 0 ? 'all passed' : `${problems.length} problems`}`);
  return { assets, contentSha256: contentSha256(assets), summary, shops, references, problems };
}
