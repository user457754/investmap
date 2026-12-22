// Normalisation command: turns the tables and classifications cached by `npm run etl:fetch` into
// a statistics release.
//
//   .cache/stats/<tag>/stats.<sha8>.json.gz   every catalogued series (see normalise/bundle.ts)
//   .cache/stats/<tag>/<file>.px              the source tables, byte-identical to the download
//   .cache/stats/<tag>/<id>.json              the classifications, byte-identical to the download
//   data/stats.lock.json                      names the release and summarises it; written last
//
// Nothing is written when a check fails or when the data equals the current release. The command
// never contacts Statistics Finland; it downloads only the current release's bundle from GitHub,
// to report what changed.
//
// Usage: npm run etl:normalise [-- --repo owner/name] [--result <file>]
//
// With --result, the outcome is also written to <file> as JSON (see ResultFile), after the lock
// file, for the scheduled update workflow.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

import { parseAreasCsv } from './geometry/areas-csv.ts';
import { ensureLockedAsset } from './locked-asset.ts';
import { encodeBundle, parseBundle, sha256, type Bundle } from './normalise/bundle.ts';
import { CATALOGUE, seriesLevel, tableSeries, type Catalogue } from './normalise/catalogue.ts';
import { assignAreas, type AssignmentReport } from './normalise/assign.ts';
import { checkMunicipalSeries, checkSeries } from './normalise/check.ts';
import { expandZoneSeries } from './normalise/expand.ts';
import { joinSelection, type JoinReport } from './normalise/join.ts';
import {
  joinMunicipalities,
  municipalityJoinLines,
  municipalityList,
  type MunicipalityJoinReport,
} from './normalise/municipalities.ts';
import {
  formatLock,
  mergeSources,
  parseLock,
  sourceEntryFile,
  summarise,
  type StatsLock,
} from './normalise/lock.ts';
import {
  bundleFileName,
  releaseAssetUrl,
  releaseCommand,
  releaseNotes,
  releaseTag,
  releaseTitle,
} from './normalise/release.ts';
import { compareBundles, reportName, type ChangeReport } from './normalise/report.ts';
import { selectSeries, type SeriesData } from './normalise/select.ts';
import { parsePx } from './px/parse-px.ts';
import { originRepo } from './repo.ts';
import { classificationFile, regionCorrespondence } from './statfin/classifications.ts';
import type { SourceEntry } from './statfin/download.ts';

export interface NormaliseOptions {
  root: string;
  /** `owner/name` of the GitHub repository that holds the releases. */
  repo: string;
  now: () => Date;
  /** Used only to download the current release's bundle from GitHub. */
  fetch: typeof fetch;
  catalogue?: Catalogue;
  /** When set, the outcome is also written to this file as JSON, after the lock file. */
  resultFile?: string;
}

/** The JSON written by `--result`. Paths are relative to the project root. */
export type ResultFile =
  | { status: 'unchanged'; tag: string | undefined; report: string }
  | {
      status: 'released';
      tag: string;
      releaseDir: string;
      files: string[];
      lockPath: string;
      /** Title and notes of the GitHub release, as in the printed command. */
      title: string;
      notes: string;
      report: string;
    };

export type NormaliseResult =
  | { status: 'unchanged'; tag: string | undefined; lines: string[] }
  | {
      status: 'released';
      lock: StatsLock;
      releaseDir: string;
      files: string[];
      title: string;
      notes: string;
      command: string;
      lines: string[];
    };

const LOCK = join('data', 'stats.lock.json');

export async function normalise(options: NormaliseOptions): Promise<NormaliseResult> {
  const result = await run(options);
  if (options.resultFile !== undefined) {
    const file = resultFile(result, options.root);
    // Without a change nothing else creates the directory (e.g. .cache/stats on a fresh runner).
    mkdirSync(dirname(options.resultFile), { recursive: true });
    writeFileSync(`${options.resultFile}.part`, `${JSON.stringify(file, null, 2)}\n`);
    renameSync(`${options.resultFile}.part`, options.resultFile);
  }
  return result;
}

/** The `--result` content of a run. */
export function resultFile(result: NormaliseResult, root: string): ResultFile {
  const report = result.lines.join('\n');
  if (result.status === 'unchanged') return { status: 'unchanged', tag: result.tag, report };
  return {
    status: 'released',
    tag: result.lock.tag,
    releaseDir: relative(root, result.releaseDir),
    files: result.files,
    lockPath: LOCK,
    title: result.title,
    notes: result.notes,
    report,
  };
}

async function run(options: NormaliseOptions): Promise<NormaliseResult> {
  const { root } = options;
  const catalogue = options.catalogue ?? CATALOGUE;
  const statfinDir = join(root, '.cache', 'statfin');
  const statsDir = join(root, '.cache', 'stats');

  const records = parseAreasCsv(readFileSync(join(root, 'data', 'areas.csv'), 'utf8'));
  const areas = records.map((a) => a.code as string);
  const municipalities = records.map((a) => ({ code: a.code, municipality: a.municipalityCode }));
  const municipalityRows = municipalityList(records);
  const municipalityCodes = municipalityRows.map((m) => m.code);
  const vintage = geometryVintage(join(root, 'data', 'geometry.lock.json'));
  const sources = readSources(join(statfinDir, 'sources.json'));

  // Every fetched table and classification goes into the release, also those no series uses yet,
  // so a release can be rerun on its own. Each cached file must match its source entry.
  const used: { entry: SourceEntry; bytes: Uint8Array; shown: string }[] = sources.map((entry) => {
    const path =
      entry.kind === 'classification'
        ? join(statfinDir, 'classifications', classificationFile(entry.table))
        : join(statfinDir, ...new URL(entry.url).pathname.replace(/^\/database\//, '').split('/'));
    const shown = relative(root, path);
    if (!existsSync(path)) {
      throw new Error(`${entry.table}: cached file ${shown} is missing; run npm run etl:fetch`);
    }
    const bytes = readFileSync(path);
    if (sha256(bytes) !== entry.sha256) {
      throw new Error(
        `${entry.table}: cached file ${shown} does not match the SHA-256 of its source entry; run npm run etl:fetch`,
      );
    }
    return { entry, bytes, shown };
  });

  const sourceOf = (id: string, what: string) => {
    const source = used.find((u) => u.entry.table === id);
    if (!source) {
      throw new Error(
        `${id}: no ${what} entry in .cache/statfin/sources.json; run npm run etl:fetch`,
      );
    }
    return source;
  };
  const jsonOf = (id: string): unknown => {
    const { bytes, shown } = sourceOf(id, 'classification');
    try {
      return JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch (error) {
      throw new Error(`${id}: ${shown}: ${(error as Error).message}`, { cause: error });
    }
  };

  const selected: SeriesData[] = [];
  const reports: JoinReport[] = [];
  const municipalityReports: MunicipalityJoinReport[] = [];
  const municipalSeries: SeriesData[] = [];
  const assignments: AssignmentReport[] = [];
  const problems: string[] = [];
  for (const table of catalogue.tables) {
    const specs = tableSeries(catalogue, table).filter((s) => s.by === undefined);
    if (specs.length === 0) continue;
    const { bytes, shown } = sourceOf(table.id, 'source');
    let px;
    try {
      px = parsePx(bytes);
    } catch (error) {
      throw new Error(`${table.id}: ${shown}: ${(error as Error).message}`, { cause: error });
    }
    if (table.kind === 'municipality') {
      const selection = selectSeries(px, table, specs, municipalityCodes);
      const joined = joinMunicipalities(selection, table, municipalityRows);
      municipalSeries.push(...selection.series);
      problems.push(...joined.problems);
      municipalityReports.push(joined.report);
      continue;
    }
    const selection = selectSeries(px, table, specs, areas);
    if (table.kind !== 'zone') {
      const joined = joinSelection(selection, table, catalogue, areas, vintage);
      selected.push(...selection.series);
      problems.push(...joined.problems);
      reports.push(joined.report);
      continue;
    }
    const assignment = assignAreas({
      table,
      codes: selection.codes,
      labels: selection.labels,
      items: jsonOf(table.classification),
      correspondence: jsonOf(regionCorrespondence(vintage)),
      areas: municipalities,
      acknowledged: catalogue.acknowledged,
    });
    problems.push(...assignment.problems);
    assignments.push(assignment.report);
    for (const s of selection.series) {
      const { area, region } = expandZoneSeries(s, selection.codes.length, assignment);
      selected.push(area, region);
    }
  }

  const series = catalogue.series
    .filter((spec) => seriesLevel(spec) === 'pno')
    .flatMap((spec) => selected.filter((s) => s.id === spec.id));
  const kuntaSeries = catalogue.series
    .filter((spec) => seriesLevel(spec) === 'kunta')
    .flatMap((spec) => municipalSeries.filter((s) => s.id === spec.id));
  problems.push(...checkSeries(series, areas, areas, catalogue));
  problems.push(
    ...checkMunicipalSeries(kuntaSeries, municipalityCodes, municipalityCodes, catalogue),
  );
  if (problems.length > 0) {
    throw new Error(
      `normalisation failed; nothing was written. ${problems.length} problems:\n- ${problems.join('\n- ')}`,
    );
  }

  const bundle: Bundle = {
    vintage,
    areas,
    series,
    municipalities: municipalityRows,
    municipalSeries: kuntaSeries,
  };
  const counts = { pno: areas.length, kunta: municipalityCodes.length };
  const encoded = encodeBundle(bundle);
  const lockPath = join(root, LOCK);
  const previous = existsSync(lockPath)
    ? parseLock(JSON.parse(readFileSync(lockPath, 'utf8')), LOCK)
    : undefined;

  if (
    previous &&
    previous.contentSha256 === encoded.contentSha256 &&
    previous.sources.length === used.length &&
    used.every(({ entry }) =>
      previous.sources.some((s) => s.table === entry.table && s.sha256 === entry.sha256),
    )
  ) {
    return {
      status: 'unchanged',
      tag: previous.tag,
      lines: [
        ...seriesLines([...series, ...kuntaSeries], counts, catalogue, undefined),
        ...joinLines(reports),
        ...municipalityJoinLines(municipalityReports),
        ...assignmentLines(assignments),
        '',
        `No change since ${previous.tag}: nothing was written.`,
      ],
    };
  }

  let previousBundle: Bundle | undefined;
  if (previous) {
    const path = await ensureLockedAsset(previous, statsDir, 'statistics bundle', options.fetch);
    const content = gunzipSync(readFileSync(path));
    if (sha256(content) !== previous.contentSha256) {
      throw new Error(`statistics bundle of ${previous.tag}: content does not match the lock file`);
    }
    previousBundle = parseBundle(content.toString('utf8'));
  }
  const changes = compareBundles(previousBundle, bundle);

  const tag = releaseTag(options.now(), encoded.contentSha256);
  const bundleName = bundleFileName(encoded.contentSha256);
  const releaseUrl = (file: string): string => releaseAssetUrl(options.repo, tag, file);
  const lock: StatsLock = {
    tag,
    url: releaseUrl(bundleName),
    sha256: encoded.sha256,
    bytes: encoded.gz.length,
    contentSha256: encoded.contentSha256,
    vintage,
    sources: mergeSources(
      used.map((u) => u.entry),
      previous,
      releaseUrl,
    ),
    series: [...series, ...kuntaSeries].map((s, i) =>
      summarise(s, counts[s.level ?? 'pno'], encoded.seriesSha256[i] ?? ''),
    ),
  };

  const releaseDir = join(statsDir, tag);
  rmSync(releaseDir, { recursive: true, force: true });
  mkdirSync(releaseDir, { recursive: true });
  const paths = [join(releaseDir, bundleName)];
  writeFileSync(paths[0]!, encoded.gz);
  for (const { entry, bytes } of used) {
    const path = join(releaseDir, sourceEntryFile(entry));
    writeFileSync(path, bytes);
    paths.push(path);
  }
  mkdirSync(join(root, 'data'), { recursive: true });
  writeFileSync(`${lockPath}.part`, formatLock(lock));
  renameSync(`${lockPath}.part`, lockPath);

  const release = {
    repo: options.repo,
    tag,
    paths: paths.map((p) => relative(root, p)),
    tables: used.filter((u) => u.entry.kind !== 'classification').map((u) => u.entry.table),
    classifications: used
      .filter((u) => u.entry.kind === 'classification')
      .map((u) => u.entry.table),
    bundleSha256: encoded.sha256,
  };
  const command = releaseCommand(release);
  return {
    status: 'released',
    lock,
    releaseDir,
    files: paths.map((p) => basename(p)),
    title: releaseTitle(tag),
    notes: releaseNotes(release),
    command,
    lines: [
      ...seriesLines([...series, ...kuntaSeries], counts, catalogue, changes),
      ...joinLines(reports),
      ...municipalityJoinLines(municipalityReports),
      ...assignmentLines(assignments),
      '',
      ...changeLines(changes, previous),
      '',
      `Release ${tag}: ${paths.length} files in ${relative(root, releaseDir)}, ` +
        `bundle ${(encoded.gz.length / 1e6).toFixed(2)} MB (SHA-256 ${encoded.sha256}).`,
      `Wrote ${LOCK}. Publish the release, verify it, then commit the lock file:`,
      '',
      `  ${command}`,
      `  npm run etl:verify-release   # checks every published asset against the lock file`,
    ],
  };
}

function seriesLines(
  series: readonly SeriesData[],
  counts: Readonly<Record<'pno' | 'kunta', number>>,
  catalogue: Catalogue,
  changes: ChangeReport | undefined,
): string[] {
  const lines = [
    'Series: latest period, areas (regions for -region, municipalities for kunta) with a value ' +
      '(expected range), changes',
  ];
  for (const s of series) {
    const level = s.level ?? 'pno';
    const summary = summarise(s, counts[level], '');
    const spec = catalogue.series.find((c) => c.id === s.id && seriesLevel(c) === level);
    const [low, high] = spec?.coverage ?? [0, 0];
    const name = reportName(s);
    const change = changes?.series.find((c) => c.id === name);
    const what = level === 'kunta' ? 'municipalities' : 'areas';
    const changed = change
      ? `  ${change.changedAreas} ${what} changed` +
        (change.addedPeriods.length ? `, +${change.addedPeriods.join(' +')}` : '') +
        (change.removedPeriods.length ? `, -${change.removedPeriods.join(' -')}` : '')
      : '';
    const preliminary = s.preliminary?.length ? `  preliminary ${s.preliminary.join(' ')}` : '';
    lines.push(
      `  ${name.padEnd(24)} ${summary.periods.join('–')}  ${summary.periods[1]}: ` +
        `${String(summary.latestOk).padStart(4)} (${low}–${high})${changed}${preliminary}`,
    );
  }
  return lines;
}

function joinLines(reports: readonly JoinReport[]): string[] {
  const lines: string[] = [];
  const excluded = reports.flatMap((r) => r.excluded.map((e) => `${e.table} ${e.code}`));
  if (excluded.length) lines.push(`Excluded rows: ${excluded.join(', ')}`);
  for (const u of reports.flatMap((r) => r.unmapped)) {
    lines.push(
      `Not a current area: ${u.table} ${u.code}, latest data ${u.latestOk ?? 'none'}` +
        (u.acknowledged ? ` – acknowledged: ${u.acknowledged}` : ''),
    );
  }
  for (const a of reports.flatMap((r) => r.removable)) {
    lines.push(
      `Acknowledged code no longer needed, remove it from the catalogue: ${a.table} ${a.code}`,
    );
  }
  return lines;
}

function assignmentLines(reports: readonly AssignmentReport[]): string[] {
  const lines: string[] = [];
  const n = (x: number): string => x.toLocaleString('en-US');
  for (const r of reports) {
    lines.push(
      `Area assignment ${r.table}: ${n(r.priceAreas)} by price area, ${n(r.cities)} by city, ` +
        `${n(r.none)} without an area; ${n(r.noRegion)} areas without a region`,
    );
    for (const a of r.acknowledged) {
      lines.push(`  acknowledged: ${r.table} ${a.code}, ${a.finding} – ${a.reason}`);
    }
    for (const o of r.otherMunicipality) {
      lines.push(`  listed in another municipality: ${o.code} (${o.municipality}) in ${o.zone}`);
    }
    for (const a of r.removable) {
      lines.push(
        `Acknowledged code no longer needed, remove it from the catalogue: ${a.table} ${a.code}`,
      );
    }
  }
  return lines;
}

function changeLines(changes: ChangeReport, previous: StatsLock | undefined): string[] {
  if (changes.first) return [`First release: ${changes.addedSeries.length} series added.`];
  const lines = [`Compared with ${previous?.tag}:`];
  if (changes.addedSeries.length) lines.push(`  added series: ${changes.addedSeries.join(', ')}`);
  if (changes.removedSeries.length)
    lines.push(`  removed series: ${changes.removedSeries.join(', ')}`);
  const changed = changes.series.filter(
    (c) => c.changedAreas > 0 || c.addedPeriods.length > 0 || c.removedPeriods.length > 0,
  );
  lines.push(`  ${changed.length} of ${changes.series.length} series changed`);
  return lines;
}

function geometryVintage(path: string): number {
  const vintage = (JSON.parse(readFileSync(path, 'utf8')) as { vintage?: unknown }).vintage;
  if (!Number.isInteger(vintage)) throw new Error(`${path}: no integer vintage`);
  return vintage as number;
}

function readSources(path: string): SourceEntry[] {
  if (!existsSync(path)) {
    throw new Error('.cache/statfin/sources.json not found: run npm run etl:fetch first');
  }
  const json: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(json)) throw new Error(`${path}: not a list of source entries`);
  return json as SourceEntry[];
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { repo: { type: 'string' }, result: { type: 'string' } },
  });
  const result = await normalise({
    root: join(import.meta.dirname, '..'),
    repo: values.repo ?? originRepo(),
    now: () => new Date(),
    fetch: globalThis.fetch,
    ...(values.result !== undefined ? { resultFile: values.result } : {}),
  });
  console.log(result.lines.join('\n'));
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
