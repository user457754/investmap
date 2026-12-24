// Builds a building release from Ryhti: the daily package of completed buildings and the permit
// service's new residential buildings, placed in the locked postal code areas.
//
// Usage: npm run etl:buildings -- --repo <owner/name> [--work <dir>] [--result <file>]
//
// Runs the whole pipeline and its checks. When a series differs from those in
// data/buildings.lock.json, writes the release files to .cache/buildings/<tag>/, rewrites the lock
// file and prints how to publish the release; otherwise writes nothing. With --result, the outcome
// is also written to <file> as JSON for the scheduled update workflow, like the shop command.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';

import { parseAreasCsv } from '../geometry/areas-csv.ts';
import { ensureLockedAsset } from '../locked-asset.ts';
import type { Bundle } from '../normalise/bundle.ts';
import { summarise } from '../normalise/lock.ts';
import { releaseAssetUrl } from '../normalise/release.ts';
import { buildingSummary, checkBuildings, type BuildingSummary } from './check.ts';
import { parseCode } from './codes.ts';
import { readCsvColumns } from '../csv.ts';
import { downloadPackage, type PackageInfo } from './download.ts';
import { FigureBuilder, packageDateOf, type FigureReport } from './figures.ts';
import {
  BUILDINGS_LOCK,
  bundleAssetName,
  buildingsReleaseTag,
  buildingsReleaseTitle,
  formatBuildingsLock,
  parseBuildingsLock,
  type BuildingsLock,
} from './lock.ts';
import { fetchPermits, PERMIT_FILTER, PERMIT_ITEMS_URL, type PermitBuilding } from './permits.ts';
import { buildAreaIndex, locateTm35, type AreaFeature } from './place.ts';
import {
  buildingBundle,
  buildingSeries,
  encodeBuildingBundle,
  type BuildingSeriesSpec,
} from './series.ts';

export const PERMITS_ASSET = 'permits.geojson.gz';
export const SUMMARY_ASSET = 'summary.json';

/** The package columns the figures read, in this order. */
const COLUMNS = [
  'X',
  'Y',
  'municipality_number',
  'main_purpose',
  'life_cycle_state',
  'completion_date',
  'demolition_date',
  'apartment_count',
  'heating_energy_source',
] as const;

/** The package is read for minutes; progress is logged every this many rows. */
const PROGRESS_ROWS = 500_000;

export type BuildingsResultFile =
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
      /** Areas with a value in each series' latest period, and the change since the locked release. */
      coverage: SeriesCoverage[];
      /** Share of the counted dwellings outside every postal code area, in per cent. */
      unplacedPercent: number;
    };

export interface SeriesCoverage {
  id: string;
  /** The latest period. */
  period: string;
  areas: number;
  /** Null for a series the locked release does not have, or without a locked release. */
  change: number | null;
}

/** Each series' coverage and its change since `previous`. */
export function seriesCoverage(
  series: BuildingsLock['series'],
  previous: BuildingsLock | undefined,
): SeriesCoverage[] {
  const before = new Map(previous?.series.map((s) => [s.id, s.latestOk]));
  return series.map((s) => {
    const old = before.get(s.id);
    return {
      id: s.id,
      period: s.periods[1],
      areas: s.latestOk,
      change: old === undefined ? null : s.latestOk - old,
    };
  });
}

/** The release's `summary.json`: where the figures came from and the register's gaps. */
export interface BuildingsReleaseSummary extends BuildingSummary {
  package: { url: string; lastModified: string; date: string; bytes: number; sha256: string };
  permits: { url: string; filter: string; features: number };
  vintage: number;
}

export function releaseNotes(packageDate: string, files: readonly string[]): string {
  return (
    `Dwelling stock, building years, district heating and new housing by postal code area, ` +
    `from Rakennetun ympäristön tietojärjestelmä Ryhti (the built environment information system ` +
    `of the Finnish Environment Institute, Syke): the building package of ${packageDate} and the ` +
    `permit service. Lähde: Syke. Licensed under CC BY 4.0: ` +
    `https://creativecommons.org/licenses/by/4.0/. Files: ${files.join(', ')}.`
  );
}

const whole = (n: number): string => n.toLocaleString('en-GB');
const count = (n: number, noun: string): string => `${whole(n)} ${noun}${n === 1 ? '' : 's'}`;
const total = (counts: Record<string, number>): number =>
  Object.values(counts).reduce((sum, n) => sum + n, 0);

/** The report shown in the update pull request and printed by the command. */
export function reportLines(
  summary: BuildingsReleaseSummary,
  report: FigureReport,
  series: BuildingsLock['series'],
  previous: BuildingsLock | undefined,
): string[] {
  const before = new Map(previous?.series.map((s) => [s.id, s]));
  const lines = [
    `Ryhti building package of ${summary.package.date} (Last-Modified ${summary.package.lastModified}), ` +
      `${whole(summary.package.bytes)} bytes (SHA-256 ${summary.package.sha256}).`,
    `Permit service: ${whole(summary.permits.features)} new residential buildings, planned or started.`,
    `Postal code areas of ${summary.vintage}.`,
    '',
    `Counted: ${whole(report.buildings)} residential buildings in use, ${whole(report.dwellings)} dwellings.`,
    `- placed in a postal code area: ${summary.placedPercent.toFixed(2)} % of the dwellings ` +
      `(${count(report.unplacedDwellings, 'dwelling')} in ${count(total(report.unplacedBuildings), 'building')} outside every area)`,
    `- unknown completion year: ${whole(total(report.unknownYearDwellings))} dwellings`,
    `- unknown heating source: ${whole(total(report.unknownHeatingDwellings))} dwellings`,
    `- permits: ${whole(total(report.staleStartedPermits))} started more than 5 years ago, ` +
      `${whole(report.leftOutPermits)} expired or too old, ${whole(report.unplacedPermits)} outside every area, all left out`,
    '',
    previous === undefined
      ? 'Areas with a value in the latest period (first release):'
      : `Areas with a value in the latest period (change since ${previous.tag}):`,
    ...series.map((s) => {
      const old = before.get(s.id);
      const change =
        old === undefined
          ? ''
          : old.sha256 === s.sha256
            ? ' (unchanged)'
            : ` (${s.latestOk - old.latestOk >= 0 ? '+' : ''}${s.latestOk - old.latestOk} areas)`;
      return `- ${s.id} ${s.periods[1]}: ${s.latestOk}${change}`;
    }),
  ];
  return lines;
}

/** The permit buildings as read, with the area each was placed in, for tracing a figure back. */
export function permitFeatures(permits: readonly (PermitBuilding & { area: string | null })[]) {
  return {
    type: 'FeatureCollection',
    features: permits.map(({ lon, lat, ...properties }) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [lon, lat] },
      properties,
    })),
  };
}

export interface RunOptions {
  root: string;
  repo: string;
  /** Where the package is downloaded. */
  work: string;
  resultFile?: string;
  fetch: typeof fetch;
  /** Defaults to the Ryhti services; set in tests. */
  packageUrl?: string;
  permitUrl?: string;
  permitPageSize?: number;
  /** The data tests; defaults to `checkBuildings`. */
  check?: (bundle: Bundle, specs: readonly BuildingSeriesSpec[], report: FigureReport) => string[];
  now: () => Date;
  log: (line: string) => void;
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function readGeometryLock(path: string) {
  const lock = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  const { url, sha256: hash, bytes, vintage } = lock;
  if (
    typeof url !== 'string' ||
    typeof hash !== 'string' ||
    !Number.isInteger(bytes) ||
    !Number.isInteger(vintage)
  ) {
    throw new Error(`${path}: needs url, sha256, bytes and vintage`);
  }
  return { url, sha256: hash, bytes: bytes as number, vintage: vintage as number };
}

async function addBuildings(
  info: PackageInfo,
  builder: FigureBuilder,
  locate: (e: number, n: number) => string | null,
  log: (line: string) => void,
): Promise<void> {
  let line = 1;
  for await (const [
    x,
    y,
    municipality,
    purpose,
    life,
    done,
    demolished,
    apartments,
    heat,
  ] of readCsvColumns(createReadStream(info.path), COLUMNS)) {
    line += 1;
    const where = `${info.url} line ${line}`;
    const e = Number(x);
    const n = Number(y);
    const count = Number(apartments === '' ? '0' : apartments);
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`${where}: apartment_count ${apartments ?? ''} is not a count`);
    }
    builder.addBuilding({
      area:
        x === '' || y === '' || !Number.isFinite(e) || !Number.isFinite(n) ? null : locate(e, n),
      municipality: municipality ?? '',
      mainPurpose: parseCode('mainPurpose', purpose ?? '', where),
      lifeCycle: parseCode('lifeCycle', life ?? '', where),
      completionDate: done ?? '',
      demolitionDate: demolished ?? '',
      apartments: count,
      heating: parseCode('heatingSource', heat ?? '', where),
    });
    if ((line - 1) % PROGRESS_ROWS === 0) log(`read ${whole(line - 1)} buildings`);
  }
  log(`read ${whole(line - 1)} buildings`);
}

function writeAtomically(path: string, content: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.part`, content);
  renameSync(`${path}.part`, path);
}

export async function run(options: RunOptions): Promise<BuildingsResultFile> {
  const { root, log } = options;
  const lockPath = join(root, BUILDINGS_LOCK);
  const previous = existsSync(lockPath)
    ? parseBuildingsLock(JSON.parse(readFileSync(lockPath, 'utf8')), BUILDINGS_LOCK)
    : undefined;

  const geometry = readGeometryLock(join(root, 'data', 'geometry.lock.json'));
  const areas = parseAreasCsv(readFileSync(join(root, 'data', 'areas.csv'), 'utf8')).map(
    (a) => a.code,
  );
  const geometryPath = await ensureLockedAsset(
    geometry,
    join(root, '.cache', 'geometry'),
    'geometry asset',
    options.fetch,
  );
  const layer = JSON.parse(gunzipSync(readFileSync(geometryPath)).toString('utf8')) as {
    features: AreaFeature[];
  };
  const index = buildAreaIndex(layer.features);

  log('downloading the building package');
  const info = await downloadPackage(options.work, {
    fetch: options.fetch,
    url: options.packageUrl,
  });
  if (info.lastModified === null) throw new Error(`${info.url}: no Last-Modified header`);
  const packageDate = packageDateOf(info.lastModified);
  const builder = new FigureBuilder(packageDate);
  await addBuildings(info, builder, (e, n) => locateTm35(index, e, n), log);

  log('reading the permit service');
  const read = await fetchPermits({
    fetch: options.fetch,
    url: options.permitUrl,
    pageSize: options.permitPageSize,
    timeoutMs: 120_000,
  });
  const permits = read.permits.map((p) => ({ ...p, area: index.locate(p.lon, p.lat) }));
  for (const p of permits) builder.addPermit(p);
  log(`read ${whole(permits.length)} permit buildings in ${read.pages} pages`);

  const snapshotYear = Number(packageDate.slice(0, 4));
  const specs = buildingSeries(snapshotYear);
  const bundle = buildingBundle(builder.figures(), areas, geometry.vintage, packageDate);
  const encoded = encodeBuildingBundle(bundle);
  const series = bundle.series.map((s, i) =>
    summarise(s, areas.length, encoded.seriesSha256[i] ?? ''),
  );
  const summary: BuildingsReleaseSummary = {
    package: {
      url: info.url,
      lastModified: info.lastModified,
      date: packageDate,
      bytes: info.bytes,
      sha256: info.sha256,
    },
    permits: {
      url: options.permitUrl ?? PERMIT_ITEMS_URL,
      filter: PERMIT_FILTER,
      features: read.matched,
    },
    vintage: geometry.vintage,
    ...buildingSummary(builder.report),
  };
  const report = reportLines(summary, builder.report, series, previous);

  const problems = (options.check ?? checkBuildings)(bundle, specs, builder.report);
  if (problems.length > 0) {
    throw new Error(
      `${report.join('\n')}\n\nthe building data failed its checks; nothing was written. ` +
        `${problems.length} problems:\n- ${problems.join('\n- ')}`,
    );
  }

  const same =
    previous !== undefined &&
    previous.series.length === series.length &&
    previous.series.every((s, i) => s.id === series[i]?.id && s.sha256 === series[i]?.sha256);
  let file: BuildingsResultFile;
  if (same) {
    file = {
      status: 'unchanged',
      tag: previous.tag,
      report: [...report, '', `No series changed since ${previous.tag}: nothing was written.`].join(
        '\n',
      ),
    };
  } else {
    const tag = buildingsReleaseTag(options.now(), encoded.contentSha256);
    const releaseDir = join(root, '.cache', 'buildings', tag);
    rmSync(releaseDir, { recursive: true, force: true });
    const contents: [string, Uint8Array][] = [
      [bundleAssetName(encoded.contentSha256), encoded.gz],
      [PERMITS_ASSET, gzipSync(JSON.stringify(permitFeatures(permits)))],
      [SUMMARY_ASSET, Buffer.from(`${JSON.stringify(summary, null, 2)}\n`)],
    ];
    for (const [name, bytes] of contents) writeAtomically(join(releaseDir, name), bytes);
    const files = contents.map(([name]) => name);
    const lock: BuildingsLock = {
      tag,
      package: {
        url: info.url,
        lastModified: info.lastModified,
        bytes: info.bytes,
        sha256: info.sha256,
      },
      permits: summary.permits,
      vintage: geometry.vintage,
      contentSha256: encoded.contentSha256,
      assets: contents.map(([name, bytes]) => ({
        name,
        url: releaseAssetUrl(options.repo, tag, name),
        sha256: sha256(bytes),
        bytes: bytes.byteLength,
      })),
      series,
    };
    parseBuildingsLock(JSON.parse(formatBuildingsLock(lock)), 'new lock file');
    writeAtomically(lockPath, formatBuildingsLock(lock));
    const notes = releaseNotes(packageDate, files);
    const shown = relative(root, releaseDir);
    const title = buildingsReleaseTitle(tag);
    const command = [
      'gh release create',
      tag,
      ...files.map((f) => JSON.stringify(`${shown}/${f}`)),
      `--repo ${options.repo}`,
      `--title "${title}"`,
      `--notes ${JSON.stringify(notes)}`,
    ].join(' ');
    file = {
      status: 'released',
      tag,
      releaseDir: shown,
      files,
      lockPath: BUILDINGS_LOCK,
      title,
      notes,
      coverage: seriesCoverage(series, previous),
      unplacedPercent: Math.round((100 - summary.placedPercent) * 100) / 100,
      report: [
        ...report,
        '',
        `Release ${tag}: ${files.length} files in ${shown}. Wrote ${BUILDINGS_LOCK}. Publish the release, then commit the lock file:`,
        '',
        `  ${command}`,
      ].join('\n'),
    };
  }
  if (options.resultFile !== undefined) {
    writeAtomically(options.resultFile, `${JSON.stringify(file, null, 2)}\n`);
  }
  return file;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      repo: { type: 'string' },
      work: { type: 'string' },
      result: { type: 'string' },
    },
  });
  if (!values.repo) {
    throw new Error(
      'usage: npm run etl:buildings -- --repo <owner/name> [--work <dir>] [--result <file>]',
    );
  }
  const root = join(import.meta.dirname, '..', '..');
  const file = await run({
    root,
    repo: values.repo,
    work: values.work ?? join(root, '.cache', 'buildings', 'work'),
    resultFile: values.result,
    fetch,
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
