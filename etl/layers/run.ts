// Builds a distance layer release from an OpenStreetMap extract of Finland.
//
// Usage: npm run etl:shops -- --pbf <finland-latest.osm.pbf> --repo <owner/name>
//          [--source-url <url>] [--work <dir>] [--result <file>]
//
// Reads the school register, the timetables and the PTV daycares, then runs the whole pipeline over every layer
// and its checks. When the assets differ from those in
// data/layers.lock.json, writes them to .cache/shops/<tag>/, rewrites that lock file and prints
// how to publish the release; otherwise writes nothing. With --result, the outcome is also written
// to <file> as JSON for the scheduled update workflow, in the same form as the statistics update.
// Needs osmium-tool, GDAL and unzip, and network access to the school register, the timetables,
// PTV and the locked postal code geometry.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

import { parseAreasCsv } from '../geometry/areas-csv.ts';
import { municipalityList } from '../normalise/municipalities.ts';
import { DISTANCE_STEPS } from '../../src/core/distance-layers.ts';
import { releaseAssetUrl } from '../normalise/release.ts';
import { fetchBus } from './bus.ts';
import type { ReferencePoint } from './check.ts';
import { readPtvDaycares } from './daycare-layer.ts';
import {
  comparableCounts,
  formatLayersLock,
  lockedSources,
  LAYERS_LOCK,
  layersReleaseTag,
  layersReleaseTitle,
  parseLayersLock,
  type LayersLock,
} from './lock.ts';
import { loadMunicipalityLookup } from './municipality-lookup.ts';
import { runPipeline, type LayerSources, type PipelineResult } from './pipeline.ts';
import { municipalityCodes } from './ptv.ts';
import { WINDOW_DAYS } from './gtfs.ts';
import { MIN_SERVICE_DAYS } from './places-merge.ts';
import { fetchRail } from './rail.ts';
import { OUTSIDE_BAND } from './raster.ts';
import { fetchSchoolRegister } from './schools.ts';
import type {
  BusLayerSummary,
  DaycareLayerSummary,
  LeftOutPlace,
  OtherSources,
  SchoolLayerSummary,
  TransitLayerSummary,
} from './summary.ts';
import { fetchTram } from './tram.ts';

export const GEOFABRIK_URL = 'https://download.geofabrik.de/europe/finland/finland-latest.osm.pbf';

export type LayersResultFile =
  | { status: 'unchanged'; tag: string | undefined; report: string }
  | {
      status: 'released';
      tag: string;
      releaseDir: string;
      files: string[];
      lockPath: string;
      title: string;
      notes: string;
      counts: LayerCounts;
      report: string;
    };

/** The daycares by source, and the municipalities where PTV has none. */
export interface DaycareCounts {
  ptv: number;
  osm: number;
  /** In code order, each with its OpenStreetMap daycares. */
  noPtv: { code: string; name: string; osm: number }[];
}

/** The figures the update pull request shows. */
export interface LayerCounts {
  /** The release the changes are counted from; null when nothing was locked. */
  since: string | null;
  /** The dates of the OpenStreetMap data, only when `since` has newer data than this release. */
  olderMap?: { osm: string; since: string };
  /** In the release's layer order; `change` is null for a layer `since` does not have. */
  layers: { id: string; label: string; total: number; change: number | null; unsnapped: number }[];
  daycares?: DaycareCounts;
  /** The tram stops by source. */
  tram?: TransitLayerSummary['counts'];
  /** The bus stops of the cities that are counted apart. */
  bus?: BusLayerSummary['cities'];
}

/** The counts and tag a run compares with: those of the locked layer release. */
export type Previous = Pick<LayersLock, 'tag' | 'layers'> & Partial<Pick<LayersLock, 'osm'>>;

/**
 * The dates of both releases' OpenStreetMap data when the new one's is older than the locked
 * one's, as when the mirror is used and lags behind; undefined otherwise.
 */
export function olderMap(
  osm: string,
  previous: Previous | undefined,
): { osm: string; since: string } | undefined {
  const since = previous?.osm;
  return since !== undefined && Date.parse(osm) < Date.parse(since) ? { osm, since } : undefined;
}

/** Whose Finland extract was read, by its address: the workflow falls back to a mirror. */
function extractName(url: string): string {
  const host = new URL(url).hostname;
  if (host === 'download.geofabrik.de') return "Geofabrik's Finland extract";
  if (host === 'download.openstreetmap.fr') return "OpenStreetMap France's Finland extract";
  return `the extract ${url}`;
}

/** The locked release, with the counts a new one can be compared with. */
export function readPrevious(root: string): LayersLock | undefined {
  const path = join(root, LAYERS_LOCK);
  if (!existsSync(path)) return undefined;
  const lock = parseLayersLock(JSON.parse(readFileSync(path, 'utf8')), LAYERS_LOCK);
  return { ...lock, layers: comparableCounts(lock.layers) };
}

/** The timetables' credit: each source, the date they were read and the licence. */
function transitCredit({ timetables, readDate }: OtherSources['transit']): string {
  return (
    `Railway and metro stations and tram and bus stops from the open timetables of ` +
    `${timetables.map((t) => `${t.name} (${t.url})`).join(', ')}, read on ${readDate}, licensed ` +
    `under CC BY 4.0. `
  );
}

export function releaseNotes(
  { osm, url }: { osm: string; url: string },
  files: readonly string[],
  sources?: OtherSources,
): string {
  const others =
    sources === undefined
      ? ''
      : `Comprehensive and upper secondary schools from Tilastokeskus' register of educational ` +
        `institutions (statistics year ${sources.schools.year}), licensed under CC BY 4.0: ` +
        `https://creativecommons.org/licenses/by/4.0/. Daycares from Suomi.fi-palvelutietovaranto ` +
        `(read on ${sources.ptv.readDate}), released there under CC0 1.0, filled with ` +
        `OpenStreetMap kindergartens. ${transitCredit(sources.transit)}`;
  return (
    `Distance layers: grocery shops, car roads and car ferries from OpenStreetMap ` +
    `(${extractName(url)}, OpenStreetMap data of ${osm}), with the zones by road distance ` +
    `around each layer's places derived from them, to 10 km. ${others}© OpenStreetMap contributors. This release is a derived database under the ` +
    `Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/. ` +
    `Files: ${files.join(', ')}.`
  );
}

export function readReferences(path: string): ReferencePoint[] {
  const json = JSON.parse(readFileSync(path, 'utf8')) as { points?: unknown };
  if (!Array.isArray(json.points)) throw new Error(`${path}: no "points" list`);
  return json.points as ReferencePoint[];
}

const changeOf = (total: number, id: string, previous: Previous | undefined): string => {
  const before = previous?.layers[id];
  return previous === undefined || before === undefined
    ? 'first release'
    : `${total - before >= 0 ? '+' : ''}${total - before} since ${previous.tag}`;
};

/** The other layers' lines of the report, when the release has them. */
function otherLayerLines(result: PipelineResult, previous: Previous | undefined): string[] {
  const { layers, sources } = result.summary;
  const lines: string[] = [];
  const unsnapped = (entry: {
    unsnapped: { type: string; id: number | string; name: string | null }[];
  }) => [
    `- without a road within 500 m (shown, no zone): ${entry.unsnapped.length}`,
    ...entry.unsnapped.map((u) => `  - ${u.type}/${u.id} ${u.name ?? '(no name)'}`),
  ];
  for (const [id, noun] of [
    ['school', 'Comprehensive schools'],
    ['upper', 'Upper secondary schools'],
  ] as const) {
    const entry = layers[id] as SchoolLayerSummary | undefined;
    if (entry === undefined) continue;
    lines.push(
      '',
      `${noun}: ${entry.total} (${changeOf(entry.total, id, previous)}), register year ${entry.year}.`,
      `- by kind: ${Object.entries(entry.byKind)
        .map(([kind, n]) => `${kind} ${n}`)
        .join(', ')}`,
      ...unsnapped(entry),
    );
  }
  const left = Object.entries(
    (layers.school as SchoolLayerSummary | undefined)?.leftOutByStatus ?? {},
  );
  if (left.length > 0) {
    lines.push(
      `- register institutions left out by status code: ${left.map(([code, n]) => `${code}: ${n}`).join(', ')}`,
    );
  }
  const daycare = layers.daycare as DaycareLayerSummary | undefined;
  if (daycare !== undefined) {
    lines.push(
      '',
      `Daycares: ${daycare.total} (${changeOf(daycare.total, 'daycare', previous)}): ` +
        `${daycare.bySource.ptv} from PTV${sources === undefined ? '' : ` (read on ${sources.ptv.readDate})`}, ` +
        `${daycare.bySource.osm} OpenStreetMap kindergartens added.`,
      `- PTV: ${daycare.ptv.listed} listed, ${daycare.ptv.serviceLocations} service locations read, ` +
        `${daycare.ptv.missing} unreadable; ${daycare.ptv.byName} found by name and service class, ${daycare.ptv.byNameOnly} by name alone; left out: not a daycare ${daycare.ptv.notDaycares}, ` +
        `pre-school only ${daycare.ptv.preschoolOnly}, office ${daycare.ptv.offices.length}, not open yet ${daycare.ptv.notOpen.length}, ` +
        `no usable address ${daycare.ptv.noAddress.length}`,
      `- OpenStreetMap kindergartens: ${daycare.osm.seen}, closed ${daycare.osm.closed}, ` +
        `within 75 m of a PTV daycare ${daycare.osm.duplicates}, without a municipality ${daycare.osmUnplaced}`,
      `- municipalities with no PTV daycare: ${daycare.noPtv.length}${daycare.noPtv.length === 0 ? '' : ` (${daycare.noPtv.join(', ')})`}`,
      ...unsnapped(daycare),
    );
  }
  const names = (places: readonly LeftOutPlace[]): string =>
    places.length === 0 ? 'none' : places.map((p) => `${p.name} (${p.days})`).join(', ');
  for (const [id, noun] of [
    ['rail', 'Railway stations'],
    ['metro', 'Metro stations'],
    ['tram', 'Tram stops'],
  ] as const) {
    const entry = layers[id] as TransitLayerSummary | undefined;
    if (entry === undefined) continue;
    lines.push(
      '',
      `${noun}: ${entry.total} (${changeOf(entry.total, id, previous)}).`,
      `- by kind and source: ${entry.counts.map((c) => `${c.kind} ${c.source} ${c.count}`).join(', ')}`,
      `- left out, with service on fewer than ${MIN_SERVICE_DAYS} of ${WINDOW_DAYS} days: ${names(entry.rare)}`,
      ...(entry.abroad.length === 0 ? [] : [`- left out, outside Finland: ${names(entry.abroad)}`]),
      ...unsnapped(entry),
    );
  }
  const bus = layers.bus as BusLayerSummary | undefined;
  if (bus !== undefined) {
    lines.push(
      '',
      `Bus stops: ${bus.total} (${changeOf(bus.total, 'bus', previous)}).`,
      `- by city (the fewest allowed): ${bus.cities.map((c) => `${c.name} ${c.count} (${c.minimum})`).join(', ')}`,
      `- left out, with service on fewer than ${MIN_SERVICE_DAYS} of ${WINDOW_DAYS} days: ${bus.rare}`,
      `- left out, outside Finland: ${names(bus.abroad)}`,
      ...unsnapped(bus),
    );
  }
  if (sources?.transit !== undefined) {
    lines.push(
      '',
      `Timetables read on ${sources.transit.readDate}: ` +
        `${sources.transit.timetables.map((t) => `${t.name} until ${t.lastDay}`).join(', ')}.`,
    );
  }
  return lines;
}

/** The counts of the result file; `names` gives each municipality code's name. */
export function layerCounts(
  { summary }: PipelineResult,
  previous: Previous | undefined,
  names: ReadonlyMap<string, string>,
): LayerCounts {
  const daycare = summary.layers.daycare as DaycareLayerSummary | undefined;
  const tram = summary.layers.tram as TransitLayerSummary | undefined;
  const bus = summary.layers.bus as BusLayerSummary | undefined;
  const osm = new Map(daycare?.byMunicipality.map((m) => [m.code, m.osm]));
  const older = olderMap(summary.source.osm, previous);
  return {
    since: previous?.tag ?? null,
    ...(older === undefined ? {} : { olderMap: older }),
    layers: Object.entries(summary.layers).map(([id, { label, total, unsnapped }]) => {
      const before = previous?.layers[id];
      const change = before === undefined ? null : total - before;
      return { id, label, total, change, unsnapped: unsnapped.length };
    }),
    ...(daycare === undefined
      ? {}
      : {
          daycares: {
            ...daycare.bySource,
            noPtv: daycare.noPtv.map((code) => ({
              code,
              name: names.get(code) ?? code,
              osm: osm.get(code) ?? 0,
            })),
          },
        }),
    ...(tram === undefined ? {} : { tram: tram.counts }),
    ...(bus === undefined ? {} : { bus: bus.cities }),
  };
}

/** The report shown in the update pull request and printed by the command. */
export function reportLines(result: PipelineResult, previous: Previous | undefined): string[] {
  const { summary } = result;
  const s = summary.layers.shops;
  const before = previous?.layers.shops;
  const change =
    previous === undefined || before === undefined
      ? 'first release'
      : `${s.total - before >= 0 ? '+' : ''}${s.total - before} since ${previous.tag}`;
  const older = olderMap(summary.source.osm, previous);
  const lines = [
    `OpenStreetMap data of ${summary.source.osm}, extract ${summary.source.bytes} bytes (SHA-256 ${summary.source.sha256}).`,
    ...(older === undefined
      ? []
      : [`WARNING: older than the data of ${previous?.tag}, which is of ${older.since}.`]),
    '',
    `Grocery shops: ${s.total} (${change}).`,
    `- by kind: supermarket ${s.byKind.supermarket}, grocery ${s.byKind.grocery}, convenience ${s.byKind.convenience}`,
    `- by chain: ${Object.entries(s.byChain)
      .map(([chain, n]) => `${chain} ${n}`)
      .join(', ')}`,
    `- left out: closed ${s.excluded.closed}, fuel station ${s.excluded.fuel}, brand not a grocery chain ${s.excluded.brand}, kiosk-like name ${s.excluded.kiosk}`,
    `- duplicates removed (a node and its building): ${s.duplicatesRemoved}`,
    `- without a road within 500 m (shown, no zone): ${s.unsnapped.length}`,
    ...s.unsnapped.map((u) => `  - ${u.type}/${u.id} ${u.name ?? '(no name)'}`),
    ...otherLayerLines(result, previous),
    '',
    `Network: ${summary.network.roads} car road ways, ${summary.network.roadKm} km; ` +
      `${summary.network.ferries} car ferries, ${summary.network.ferryKm} km; ` +
      `${summary.network.excludedRoads} private or closed roads and ${summary.network.footFerries} foot ferries left out.`,
    `Zones: bands ${s.zones.bands.filter((b) => b !== OUTSIDE_BAND).join(', ')} km` +
      `${s.zones.bands.includes(OUTSIDE_BAND) ? `, and ${OUTSIDE_BAND} beyond ${DISTANCE_STEPS.at(-1)} km` : ''}, ` +
      `${s.zones.features} polygons.`,
    '',
    'Reference points (road distance found / recorded):',
    ...result.references.map((r) => {
      const show = (v: number | null) => (v === null ? 'none' : `${v.toFixed(1)} km`);
      const layer = r.point.layer ?? 'shops';
      const nearest = layer === 'shops' ? 'nearest shop' : `${layer}, nearest`;
      return `- ${r.point.name}: ${show(r.km)} / ${show(r.point.km)}, ${nearest} ${r.shop ?? 'none'}`;
    }),
  ];
  return lines;
}

interface RunOptions {
  root: string;
  pbf: string;
  repo: string;
  sourceUrl: string;
  work: string;
  resultFile?: string;
  sources: LayerSources;
  now: () => Date;
  log: (line: string) => void;
}

/** The live sources: the school register, the timetables, PTV and the locked geometry. */
export async function liveSources(
  root: string,
  doFetch: typeof fetch,
  log: (line: string) => void,
): Promise<LayerSources> {
  return {
    schoolRegister: () => fetchSchoolRegister({ fetch: doFetch }),
    rail: (dir, runDate) => fetchRail(dir, runDate, { fetch: doFetch }),
    tram: (dir, runDate) => fetchTram(dir, runDate, { fetch: doFetch }),
    bus: (dir, runDate) => fetchBus(dir, runDate, { fetch: doFetch }),
    ptvDaycares: () =>
      readPtvDaycares({
        fetch: doFetch,
        onBatch: (done, total) => {
          if (done % 25 === 0 || done === total) log(`PTV: ${done} of ${total} channel batches`);
        },
      }),
    municipalities: municipalityCodes(readFileSync(join(root, 'data', 'areas.csv'), 'utf8')),
    municipalityOf: await loadMunicipalityLookup(root, doFetch),
  };
}

export async function run(options: RunOptions): Promise<LayersResultFile> {
  const lockPath = join(options.root, LAYERS_LOCK);
  const previous = readPrevious(options.root);
  const areas = parseAreasCsv(readFileSync(join(options.root, 'data', 'areas.csv'), 'utf8'));
  const names = new Map(municipalityList(areas).map((m) => [m.code, m.name]));
  const staging = join(options.root, '.cache', 'shops', 'staging');
  const result = await runPipeline({
    pbf: options.pbf,
    sourceUrl: options.sourceUrl,
    work: options.work,
    out: staging,
    references: readReferences(join(import.meta.dirname, 'reference.json')),
    previous: previous?.layers,
    sources: options.sources,
    log: options.log,
  });
  const report = reportLines(result, previous);
  if (result.problems.length > 0) {
    throw new Error(
      `${report.join('\n')}\n\nthe layer data failed its checks; nothing was written. ` +
        `${result.problems.length} problems:\n- ${result.problems.join('\n- ')}`,
    );
  }

  let file: LayersResultFile;
  if (previous?.contentSha256 === result.contentSha256) {
    rmSync(staging, { recursive: true, force: true });
    file = {
      status: 'unchanged',
      tag: previous.tag,
      report: [...report, '', `No change since ${previous.tag}: nothing was written.`].join('\n'),
    };
  } else {
    const tag = layersReleaseTag(options.now(), result.contentSha256);
    const releaseDir = join(options.root, '.cache', 'shops', tag);
    rmSync(releaseDir, { recursive: true, force: true });
    mkdirSync(dirname(releaseDir), { recursive: true });
    renameSync(staging, releaseDir);
    const files = result.assets.map((a) => a.name);
    const layers: Record<string, number> = {};
    for (const [id, layer] of Object.entries(result.summary.layers)) layers[id] = layer.total;
    const lock: LayersLock = {
      tag,
      osm: result.summary.source.osm,
      layers,
      ...lockedSources(layers, result.summary.sources),
      contentSha256: result.contentSha256,
      assets: result.assets.map((a) => ({
        name: a.name,
        url: releaseAssetUrl(options.repo, tag, a.name),
        sha256: a.sha256,
        bytes: a.bytes,
      })),
    };
    mkdirSync(dirname(lockPath), { recursive: true });
    writeFileSync(`${lockPath}.part`, formatLayersLock(lock));
    renameSync(`${lockPath}.part`, lockPath);
    const notes = releaseNotes(result.summary.source, files, result.summary.sources);
    const shown = relative(options.root, releaseDir);
    const command = [
      'gh release create',
      tag,
      ...files.map((f) => JSON.stringify(`${shown}/${f}`)),
      `--repo ${options.repo}`,
      `--title "${layersReleaseTitle(tag)}"`,
      `--notes ${JSON.stringify(notes)}`,
    ].join(' ');
    file = {
      status: 'released',
      tag,
      releaseDir: shown,
      files,
      lockPath: LAYERS_LOCK,
      title: layersReleaseTitle(tag),
      notes,
      counts: layerCounts(result, previous, names),
      report: [
        ...report,
        '',
        `Release ${tag}: ${files.length} files in ${shown}. Wrote ${LAYERS_LOCK}. Publish the release, verify it, then commit the lock file:`,
        '',
        `  ${command}`,
        '  npm run etl:verify-release -- --kind layers',
      ].join('\n'),
    };
  }
  if (options.resultFile) {
    mkdirSync(dirname(options.resultFile), { recursive: true });
    writeFileSync(`${options.resultFile}.part`, `${JSON.stringify(file, null, 2)}\n`);
    renameSync(`${options.resultFile}.part`, options.resultFile);
  }
  return file;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      pbf: { type: 'string' },
      repo: { type: 'string' },
      'source-url': { type: 'string', default: GEOFABRIK_URL },
      work: { type: 'string' },
      result: { type: 'string' },
    },
  });
  if (!values.pbf || !values.repo) {
    throw new Error(
      'usage: npm run etl:shops -- --pbf <file> --repo <owner/name> [--source-url <url>] [--work <dir>] [--result <file>]',
    );
  }
  const root = join(import.meta.dirname, '..', '..');
  const log = (line: string): void => console.error(line);
  const file = await run({
    root,
    pbf: values.pbf,
    repo: values.repo,
    sourceUrl: values['source-url'],
    work: values.work ?? join(root, '.cache', 'shops', 'work'),
    resultFile: values.result,
    sources: await liveSources(root, fetch, log),
    now: () => new Date(),
    log,
  });
  console.log(file.report);
  console.error(
    `peak memory of the Node process: ${Math.round(process.resourceUsage().maxRSS / 1024)} MB`,
  );
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
