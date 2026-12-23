// Builds a distance layer release from an OpenStreetMap extract of Finland.
//
// Usage: npm run etl:shops -- --pbf <finland-latest.osm.pbf> --repo <owner/name>
//          [--source-url <url>] [--work <dir>] [--result <file>]
//
// Runs the whole pipeline and its checks. When the assets differ from those in
// data/layers.lock.json, writes them to .cache/shops/<tag>/, rewrites that lock file and prints
// how to publish the release; otherwise writes nothing. Until a layer release is locked, the
// shop count of data/shops.lock.json is the previous count the checks compare with. With --result, the outcome is also written
// to <file> as JSON for the scheduled update workflow, in the same form as the statistics update.
// Needs osmium-tool and GDAL.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

import { releaseAssetUrl } from '../normalise/release.ts';
import type { ReferencePoint } from './check.ts';
import {
  formatLayersLock,
  LAYERS_LOCK,
  layersReleaseTag,
  layersReleaseTitle,
  parseLayersLock,
  parseShopsLock,
  SHOPS_LOCK,
  type LayersLock,
} from './lock.ts';
import { runPipeline, type PipelineResult } from './pipeline.ts';
import { BANDS, OUTSIDE_BAND } from './raster.ts';

export const GEOFABRIK_URL = 'https://download.geofabrik.de/europe/finland-latest.osm.pbf';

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
      report: string;
    };

/** The result file's earlier name, still used by the update tooling. */
export type ShopsResultFile = LayersResultFile;

/** The count and tag a run compares with: the locked layer release, else the shop release. */
export interface Previous {
  tag: string;
  /** Places per layer id. */
  layers: Record<string, number>;
  /** Set only for a locked layer release; an older shop release never equals new assets. */
  lock?: LayersLock;
}

export function readPrevious(root: string): Previous | undefined {
  const layersPath = join(root, LAYERS_LOCK);
  if (existsSync(layersPath)) {
    const lock = parseLayersLock(JSON.parse(readFileSync(layersPath, 'utf8')), LAYERS_LOCK);
    return { tag: lock.tag, layers: lock.layers, lock };
  }
  const shopsPath = join(root, SHOPS_LOCK);
  if (existsSync(shopsPath)) {
    const lock = parseShopsLock(JSON.parse(readFileSync(shopsPath, 'utf8')), SHOPS_LOCK);
    return { tag: lock.tag, layers: { shops: lock.shops } };
  }
  return undefined;
}

export function releaseNotes(osm: string, files: readonly string[]): string {
  return (
    `Distance layers: grocery shops, car roads and car ferries from OpenStreetMap (Geofabrik's ` +
    `Finland extract, OpenStreetMap data of ${osm}), with the zones within 500 m and 1 to 20 km by ` +
    `road of a shop derived from them. © OpenStreetMap contributors. This release is a derived database under the ` +
    `Open Database License 1.0: https://opendatacommons.org/licenses/odbl/1-0/. ` +
    `Files: ${files.join(', ')}.`
  );
}

export function readReferences(path: string): ReferencePoint[] {
  const json = JSON.parse(readFileSync(path, 'utf8')) as { points?: unknown };
  if (!Array.isArray(json.points)) throw new Error(`${path}: no "points" list`);
  return json.points as ReferencePoint[];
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
  const lines = [
    `OpenStreetMap data of ${summary.source.osm}, extract ${summary.source.bytes} bytes (SHA-256 ${summary.source.sha256}).`,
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
    '',
    `Network: ${summary.network.roads} car road ways, ${summary.network.roadKm} km; ` +
      `${summary.network.ferries} car ferries, ${summary.network.ferryKm} km; ` +
      `${summary.network.excludedRoads} private or closed roads and ${summary.network.footFerries} foot ferries left out.`,
    `Zones: bands ${s.zones.bands.filter((b) => b <= BANDS).join(', ')} km` +
      `${s.zones.bands.includes(OUTSIDE_BAND) ? `, and ${OUTSIDE_BAND} beyond ${BANDS} km` : ''}, ` +
      `${s.zones.features} polygons.`,
    '',
    'Reference points (road distance found / recorded):',
    ...result.references.map((r) => {
      const show = (v: number | null) => (v === null ? 'none' : `${v.toFixed(1)} km`);
      return `- ${r.point.name}: ${show(r.km)} / ${show(r.point.km)}, nearest shop ${r.shop ?? 'none'}`;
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
  now: () => Date;
  log: (line: string) => void;
}

export async function run(options: RunOptions): Promise<LayersResultFile> {
  const lockPath = join(options.root, LAYERS_LOCK);
  const previous = readPrevious(options.root);
  const staging = join(options.root, '.cache', 'shops', 'staging');
  const result = await runPipeline({
    pbf: options.pbf,
    sourceUrl: options.sourceUrl,
    work: options.work,
    out: staging,
    references: readReferences(join(import.meta.dirname, 'reference.json')),
    previousCount: previous?.layers.shops,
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
  if (previous?.lock && previous.lock.contentSha256 === result.contentSha256) {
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
    const notes = releaseNotes(lock.osm, files);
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
      report: [
        ...report,
        '',
        `Release ${tag}: ${files.length} files in ${shown}. Wrote ${LAYERS_LOCK}. Publish the release, verify it, then commit the lock file:`,
        '',
        `  ${command}`,
        '  npm run etl:verify-release -- --kind shops',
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
  const file = await run({
    root,
    pbf: values.pbf,
    repo: values.repo,
    sourceUrl: values['source-url'],
    work: values.work ?? join(root, '.cache', 'shops', 'work'),
    resultFile: values.result,
    now: () => new Date(),
    log: (line) => console.error(line),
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
