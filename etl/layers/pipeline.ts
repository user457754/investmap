// The whole distance layer pipeline on one OpenStreetMap extract. Done once for every layer:
// osmium filters the extract to roads, ferries and the layers' places and writes it as OPL, and
// Node loads it into the road graph. Then, one layer at a time so peak memory stays around one
// layer's: the layer's places are joined to the roads, the road distances and the zone raster
// are computed, and GDAL turns the raster into polygons. The layers are the grocery shops, the
// comprehensive and upper secondary schools from the school register, and the daycares from PTV
// filled with OpenStreetMap kindergartens, the railway and metro stations and the tram and bus
// stops from the timetables. The register, the timetables and PTV are read first, through the sources the
// caller gives, so a failing source fails the run before the long extract work. The release
// assets, the summary and the checks follow.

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

import { distanceLayer } from '../../src/core/distance-layers.ts';
import {
  checkNetwork,
  checkPlaces,
  checkReferences,
  checkZones,
  referenceLayer,
  type ReferencePoint,
  type ReferenceResult,
} from './check.ts';
import { busLayer, cityStops, type BusRead } from './bus.ts';
import type { Daycare } from './daycare-fill.ts';
import { daycareLayer, type PtvDaycares } from './daycare-layer.ts';
import { distanceAt, SegmentIndex, shopDistances } from './distance.ts';
import type { Graph } from './graph.ts';
import type { Layer, LayerContext, LayerPoint } from './layer.ts';
import { loadOpl, type Kindergarten } from './load.ts';
import { pointsAssetName, zonesAssetName } from './lock.ts';
import {
  contentSha256,
  polygonize,
  runTool,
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
  FINLAND_POLY,
  insideMask,
  parsePoly,
} from './raster.ts';
import type { TransitPlace } from './places-merge.ts';
import { railLayer, type RailRead } from './rail.ts';
import type { Shop } from './select.ts';
import {
  leftOutByStatus,
  SCHOOL_REGISTER_URL,
  schoolLayers,
  type School,
  type SchoolRegister,
} from './schools.ts';
import { shopLayer } from './shops.ts';
import { PTV_API } from './ptv.ts';
import {
  buildSummary,
  busLayerSummary,
  daycareLayerSummary,
  schoolLayerSummary,
  transitLayerSummary,
  type LayersSummary,
  type LayerSummary,
  type UnsnappedPlace,
} from './summary.ts';
import { toTm35 } from './tm35fin.ts';
import { metroLayer, splitTramRead, tramLayer, type TramRead } from './tram.ts';

/**
 * The road types, ferries, shop kinds and kindergartens osmium keeps; everything else is dropped.
 * Kindergartens are kept as nodes, ways and multipolygons, like shops.
 */
export const OSMIUM_FILTER = [
  'w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified,residential,living_street,service,road',
  'w/route=ferry',
  'nwr/shop=supermarket,grocery,convenience',
  'nwr/amenity=kindergarten',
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
  /** Every layer's reference points; each is checked on its own layer. */
  references: readonly ReferencePoint[];
  /** Places per layer id in the locked release, for the drop checks. */
  previous: Readonly<Record<string, number>> | undefined;
  sources: LayerSources;
  /** Progress lines. */
  log?: (line: string) => void;
}

/**
 * Where the layers other than the shops come from. Injected, so that the tests and the smoke test
 * read recorded answers and never the network.
 */
export interface LayerSources {
  schoolRegister: () => Promise<SchoolRegister>;
  ptvDaycares: () => Promise<PtvDaycares>;
  /** The timetables, downloaded through `dir`, for service from `runDate` (`YYYY-MM-DD`) on. */
  rail: (dir: string, runDate: string) => Promise<RailRead>;
  tram: (dir: string, runDate: string) => Promise<TramRead>;
  bus: (dir: string, runDate: string) => Promise<BusRead>;
  /** The municipality codes of data/areas.csv, in code order. */
  municipalities: readonly string[];
  /** The municipality of a point, for the OpenStreetMap kindergartens and the bus stops. */
  municipalityOf: (lon: number, lat: number) => string | null;
  /** When the timetables and PTV were read; defaults to now. */
  now?: () => Date;
}

export interface PipelineResult {
  assets: Asset[];
  contentSha256: string;
  summary: LayersSummary;
  shops: Shop[];
  /** Places per layer id, in the release's layer order. */
  layers: {
    shops: Shop[];
    school: School[];
    upper: School[];
    daycare: Daycare[];
    rail: TransitPlace[];
    metro: TransitPlace[];
    tram: TransitPlace[];
    bus: TransitPlace[];
  };
  /** Kindergartens in the filtered extract, for the daycare layer. */
  kindergartens: Kindergarten[];
  /** Every layer's reference results, in the order of the reference points. */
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

/** The work every layer shares: the road graph, its segment index and the raster grid. */
interface Shared {
  graph: Graph;
  index: SegmentIndex;
  grid: Grid;
  /** Which grid cells lie inside the Finland boundary. */
  inside: Uint8Array;
}

interface LayerOptions {
  /** The layer's own reference points. */
  references: readonly ReferencePoint[];
  previousCount: number | undefined;
  work: string;
  out: string;
  step: (text: string) => void;
}

export interface LayerRun<P extends LayerPoint> {
  points: P[];
  /** The places with no road within 500 m: shown, but with no zone. */
  unsnapped: P[];
  references: ReferenceResult[];
  /** The bands the zones have. */
  bands: number[];
  pointsAsset: Asset;
  zones: Awaited<ReturnType<typeof writeZones>>;
  problems: string[];
}

/** One layer: its places joined to the roads, the search, the zone raster and its polygons. */
async function runLayer<P extends LayerPoint>(
  layer: Layer<P>,
  ctx: LayerContext,
  shared: Shared,
  options: LayerOptions,
): Promise<LayerRun<P>> {
  const { graph, index, grid } = shared;
  const { step } = options;
  const steps = distanceLayer(layer.id)?.steps;
  if (steps === undefined) throw new Error(`layer ${layer.id} has no distances`);
  const longest = Math.max(...steps);
  const points = layer.points(ctx);
  const projected = points.map((p) => {
    const [x, y] = toTm35(p.lon, p.lat);
    return { x, y };
  });
  const distances = shopDistances(graph, index, projected, longest * 1000);
  step(`road distances from ${points.length - distances.unsnapped.length} joined ${layer.id}`);

  const references: ReferenceResult[] = options.references.map((point) => {
    const [x, y] = toTm35(point.lon, point.lat);
    const found = distanceAt(graph, index, distances, x, y);
    const nearest = found && found.shop >= 0 ? points[found.shop] : undefined;
    return {
      point,
      km: found ? Math.round(found.metres / 100) / 10 : null,
      shop: nearest ? layer.nameOf(nearest) : undefined,
    };
  });

  const raster = distanceRaster(grid, graph, distances);
  const bandGrid = fillOutside(bandRaster(raster, steps), shared.inside);
  const bands = bandsPresent(bandGrid);
  const vrtPath = writeBands(grid, bandGrid, join(options.work, 'bands'));
  step(
    `zone raster ${grid.cols} x ${grid.rows} cells of ${grid.cell} m, bands ${bands.join(', ') || 'none'}`,
  );

  const geojsonl = polygonize(vrtPath, options.work);
  rmSync(join(options.work, 'bands.bin'), { force: true });
  const zones = await writeZones(options.out, zonesAssetName(layer.id), geojsonl, steps);
  rmSync(geojsonl, { force: true });
  step(`${zones.features} zone polygons, ${zones.bytes} bytes gzipped`);

  const pointsAsset = layer.write(options.out, pointsAssetName(layer.id), points);
  // Each problem names its layer, since every layer has the same zone and reference checks.
  const problems = [
    ...layer.check(points, options.previousCount),
    ...checkPlaces(points),
    ...checkZones({ zoneBounds: zones.bounds, bands }, steps),
    ...checkReferences(references, longest),
  ].map((problem) => `${layer.id}: ${problem}`);
  return {
    points,
    unsnapped: distances.unsnapped.map((i) => points[i]!),
    references,
    bands,
    pointsAsset,
    zones,
    problems,
  };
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

  // The sources other than the extract are read first, so that one that fails ends the run
  // before the long extract work.
  const register = await options.sources.schoolRegister();
  step(`school register ${register.year}: ${register.schools.length} institutions`);
  const today = (): string =>
    (options.sources.now ?? (() => new Date()))().toISOString().slice(0, 10);
  // The timetables come before PTV, whose read takes far longer.
  const transitDate = today();
  const railRead = await options.sources.rail(options.work, transitDate);
  step(`railway timetable: ${railRead.places.length} stations`);
  const tramRead = await options.sources.tram(options.work, transitDate);
  step(`metro and tram timetables: ${tramRead.places.length} stations and stops`);
  const busRead = await options.sources.bus(options.work, transitDate);
  step(`national timetable: ${busRead.places.length} bus stops`);
  const ptv = await options.sources.ptvDaycares();
  const ptvDate = today();
  step(
    `PTV: ${ptv.read.channels.length} service locations, ${ptv.selection.points.length} daycares`,
  );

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
  step('filtered to roads, ferries, shops and kindergartens, clipped to the Finland boundary');

  const loaded = await loadOpl(
    createInterface({ input: createReadStream(opl), crlfDelay: Infinity }),
  );
  rmSync(opl, { force: true });
  const { graph } = loaded;
  step(
    `loaded ${graph.nodes.count} nodes, ${graph.segCount} segments, ${loaded.shops.length} shops, ${loaded.kindergartens.length} kindergartens`,
  );

  // Shared by every layer: the segment index for joining places to roads, the raster grid and
  // which of its cells lie inside the Finland boundary.
  const index = new SegmentIndex(graph);
  const grid = gridAround(graph.nodes.x, graph.nodes.y, graph.nodes.count);
  const boundary = parsePoly(readFileSync(FINLAND_POLY, 'utf8')).map((ring) =>
    ring.map(([lon, lat]) => toTm35(lon, lat)),
  );
  const shared: Shared = { graph, index, grid, inside: insideMask(grid, boundary) };

  const runOne = <P extends LayerPoint>(layer: Layer<P>): Promise<LayerRun<P>> =>
    runLayer(layer, { loaded }, shared, {
      references: options.references.filter((r) => referenceLayer(r) === layer.id),
      previousCount: options.previous?.[layer.id],
      work: options.work,
      out: options.out,
      step,
    });
  const shop = await runOne(shopLayer);
  const schools = schoolLayers(register);
  const school = await runOne(schools.school);
  const upper = await runOne(schools.upper);
  const daycares = daycareLayer(ptv);
  const daycare = await runOne(daycares.layer);
  const fill = daycares.fill();
  if (fill === undefined) throw new Error('the daycare layer was not filled');
  const split = splitTramRead(tramRead);
  const transit = {
    rail: { layer: railLayer(railRead), rare: railRead.rare, abroad: railRead.abroad },
    metro: { layer: metroLayer(split.metro), rare: split.metro.rare, abroad: [] },
    tram: { layer: tramLayer(split.tram), rare: split.tram.rare, abroad: [] },
  };
  const rail = await runOne(transit.rail.layer);
  const metro = await runOne(transit.metro.layer);
  const tram = await runOne(transit.tram.layer);
  const cities = cityStops(busRead.places, options.sources.municipalityOf);
  const buses = busLayer(busRead, cities);
  const bus = await runOne(buses);
  const { points: shops, zones } = shop;

  const zonesOf = (run: LayerRun<LayerPoint>) => ({
    bands: run.bands,
    features: run.zones.features,
  });
  const schoolPlace = (s: School): UnsnappedPlace => ({ type: 'school', id: s.code, name: s.name });
  const stopPlace = ({ kind, id, name }: TransitPlace): UnsnappedPlace => ({
    type: kind,
    id,
    name,
  });
  const others: Record<string, LayerSummary> = {};
  for (const [layer, run] of [
    [schools.school, school],
    [schools.upper, upper],
  ] as const) {
    others[layer.id] = schoolLayerSummary({
      label: layer.label,
      year: register.year,
      schools: run.points,
      unsnapped: run.unsnapped.map(schoolPlace),
      zones: zonesOf(run),
      leftOutByStatus: leftOutByStatus(register),
    });
  }
  others[daycares.layer.id] = daycareLayerSummary({
    label: daycares.layer.label,
    fill,
    ptv,
    municipalities: options.sources.municipalities,
    municipalityOf: options.sources.municipalityOf,
    unsnapped: daycare.unsnapped.map((d) => ({
      type: d.source,
      id: d.sourceId,
      name: d.name === '' ? null : d.name,
    })),
    zones: zonesOf(daycare),
  });
  for (const [{ layer, rare, abroad }, run] of [
    [transit.rail, rail],
    [transit.metro, metro],
    [transit.tram, tram],
  ] as const) {
    others[layer.id] = transitLayerSummary({
      label: layer.label,
      places: run.points,
      rare,
      abroad,
      unsnapped: run.unsnapped.map(stopPlace),
      zones: zonesOf(run),
    });
  }
  others[buses.id] = busLayerSummary({
    label: buses.label,
    places: bus.points,
    rare: busRead.rare,
    abroad: busRead.abroad,
    cities,
    unsnapped: bus.unsnapped.map(stopPlace),
    zones: zonesOf(bus),
  });

  const summary = buildSummary({
    source: {
      url: options.sourceUrl,
      bytes: hashes.bytes,
      sha256: hashes.sha256,
      md5: hashes.md5,
      osm,
    },
    tools,
    network: loaded.network,
    grid: { cellMetres: grid.cell, bufferMetres: BUFFER_METRES },
    shops: {
      label: shopLayer.label,
      shops,
      excluded: loaded.excluded,
      duplicatesRemoved: loaded.shops.length - shops.length,
      unsnapped: shop.unsnapped,
      zones: { bands: shop.bands, features: zones.features },
    },
    sources: {
      schools: {
        name: 'Tilastokeskus, oppilaitosrekisteri',
        url: SCHOOL_REGISTER_URL,
        year: register.year,
        read: register.schools.length,
        licence: 'CC-BY-4.0',
      },
      ptv: {
        name: 'Suomi.fi-palvelutietovaranto',
        api: PTV_API,
        readDate: ptvDate,
        licence: 'CC0-1.0',
      },
      transit: {
        readDate: transitDate,
        timetables: [railRead.source, ...tramRead.sources, busRead.source],
        licence: 'CC-BY-4.0',
      },
    },
    others,
  });
  const summaryAsset = writeSummary(options.out, summary);
  const runs = [shop, school, upper, daycare, rail, metro, tram, bus] as const;
  const assets: Asset[] = [...runs.flatMap((r) => [r.pointsAsset, r.zones]), summaryAsset];

  const problems = [
    ...runs.flatMap((r) => r.problems),
    ...checkNetwork({ ferries: loaded.network.ferries }),
  ];
  step(`checked: ${problems.length === 0 ? 'all passed' : `${problems.length} problems`}`);
  return {
    assets,
    contentSha256: contentSha256(assets),
    summary,
    shops,
    layers: {
      shops,
      school: school.points,
      upper: upper.points,
      daycare: daycare.points,
      rail: rail.points,
      metro: metro.points,
      tram: tram.points,
      bus: bus.points,
    },
    kindergartens: loaded.kindergartens,
    references: runs.flatMap((r) => r.references),
    problems,
  };
}
