// Builds a grocery shop release from an OpenStreetMap extract of Finland.
//
// Usage: npm run etl:shops -- --pbf <finland-latest.osm.pbf> --repo <owner/name>
//          [--source-url <url>] [--work <dir>] [--result <file>]
//
// Runs the whole pipeline and its checks. When the assets differ from those in
// data/shops.lock.json, writes them to .cache/shops/<tag>/, rewrites the lock file and prints
// how to publish the release; otherwise writes nothing. With --result, the outcome is also written
// to <file> as JSON for the scheduled update workflow, in the same form as the statistics update.
// Needs osmium-tool and GDAL.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

import { releaseAssetUrl } from '../normalise/release.ts';
import type { ReferencePoint } from './check.ts';
import {
  formatShopsLock,
  parseShopsLock,
  SHOPS_LOCK,
  shopsReleaseTag,
  shopsReleaseTitle,
  type ShopsLock,
} from './lock.ts';
import { runPipeline, type PipelineResult } from './pipeline.ts';
import { BANDS, OUTSIDE_BAND } from './raster.ts';

export const GEOFABRIK_URL = 'https://download.geofabrik.de/europe/finland-latest.osm.pbf';

export type ShopsResultFile =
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

export function releaseNotes(osm: string, files: readonly string[]): string {
  return (
    `Grocery shops, car roads and car ferries from OpenStreetMap (Geofabrik's Finland extract, ` +
    `OpenStreetMap data of ${osm}), with the zones within 500 m and 1 to 20 km by road of a shop derived ` +
    `from them. © OpenStreetMap contributors. This release is a derived database under the ` +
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
export function reportLines(result: PipelineResult, previous: ShopsLock | undefined): string[] {
  const { summary } = result;
  const s = summary.shops;
  const change =
    previous === undefined
      ? 'first release'
      : `${s.total - previous.shops >= 0 ? '+' : ''}${s.total - previous.shops} since ${previous.tag}`;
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
    `Zones: bands ${summary.zones.bands.filter((b) => b <= BANDS).join(', ')} km` +
      `${summary.zones.bands.includes(OUTSIDE_BAND) ? `, and ${OUTSIDE_BAND} beyond ${BANDS} km` : ''}, ` +
      `${summary.zones.features} polygons.`,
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

export async function run(options: RunOptions): Promise<ShopsResultFile> {
  const lockPath = join(options.root, SHOPS_LOCK);
  const previous = existsSync(lockPath)
    ? parseShopsLock(JSON.parse(readFileSync(lockPath, 'utf8')), SHOPS_LOCK)
    : undefined;
  const staging = join(options.root, '.cache', 'shops', 'staging');
  const result = await runPipeline({
    pbf: options.pbf,
    sourceUrl: options.sourceUrl,
    work: options.work,
    out: staging,
    references: readReferences(join(import.meta.dirname, 'reference.json')),
    previousCount: previous?.shops,
    log: options.log,
  });
  const report = reportLines(result, previous);
  if (result.problems.length > 0) {
    throw new Error(
      `${report.join('\n')}\n\nthe shop data failed its checks; nothing was written. ` +
        `${result.problems.length} problems:\n- ${result.problems.join('\n- ')}`,
    );
  }

  let file: ShopsResultFile;
  if (previous && previous.contentSha256 === result.contentSha256) {
    rmSync(staging, { recursive: true, force: true });
    file = {
      status: 'unchanged',
      tag: previous.tag,
      report: [...report, '', `No change since ${previous.tag}: nothing was written.`].join('\n'),
    };
  } else {
    const tag = shopsReleaseTag(options.now(), result.contentSha256);
    const releaseDir = join(options.root, '.cache', 'shops', tag);
    rmSync(releaseDir, { recursive: true, force: true });
    mkdirSync(dirname(releaseDir), { recursive: true });
    renameSync(staging, releaseDir);
    const files = result.assets.map((a) => a.name);
    const lock: ShopsLock = {
      tag,
      osm: result.summary.source.osm,
      shops: result.summary.shops.total,
      contentSha256: result.contentSha256,
      assets: result.assets.map((a) => ({
        name: a.name,
        url: releaseAssetUrl(options.repo, tag, a.name),
        sha256: a.sha256,
        bytes: a.bytes,
      })),
    };
    mkdirSync(dirname(lockPath), { recursive: true });
    writeFileSync(`${lockPath}.part`, formatShopsLock(lock));
    renameSync(`${lockPath}.part`, lockPath);
    const notes = releaseNotes(lock.osm, files);
    const shown = relative(options.root, releaseDir);
    const command = [
      'gh release create',
      tag,
      ...files.map((f) => JSON.stringify(`${shown}/${f}`)),
      `--repo ${options.repo}`,
      `--title "${shopsReleaseTitle(tag)}"`,
      `--notes ${JSON.stringify(notes)}`,
    ].join(' ');
    file = {
      status: 'released',
      tag,
      releaseDir: shown,
      files,
      lockPath: SHOPS_LOCK,
      title: shopsReleaseTitle(tag),
      notes,
      report: [
        ...report,
        '',
        `Release ${tag}: ${files.length} files in ${shown}. Wrote ${SHOPS_LOCK}. Publish the release, verify it, then commit the lock file:`,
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
