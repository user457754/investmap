// Checks the built site in dist/ against the size budgets (gzip level 9, 1 KB = 1000 bytes) and
// the hosting limits on file count and file size. Prints every budget with its measured size and
// exits non-zero when anything is over.
//
// Usage: node scripts/check-sizes.ts [dist-dir]

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

import { parseManifest, valueFilePath } from '../src/core/data-manifest.ts';

export const BUDGETS = {
  /** Application code loaded at start-up: the entry chunk and its static imports, without MapLibre. */
  appStartup: 75_000,
  /** The MapLibre main chunk. */
  mapEngine: 300_000,
  /** The MapLibre worker. */
  mapWorker: 160_000,
  /** All CSS, including MapLibre's. */
  css: 14_000,
  /** The data manifest, the area index and the default metric's value file. */
  startupData: 150_000,
  /** Any single map tile. */
  tile: 100_000,
  /** The search file, loaded when search is first used; not start-up data. */
  search: 80_000,
  /** The area panel and chart code, loaded when an area is first selected; not start-up code. */
  panel: 30_000,
  /** Any single area series file, loaded when an area of its prefix is selected. */
  areaSeries: 60_000,
} as const;

export const LIMITS = {
  /** Hosting limit: fewer than this many files. */
  files: 20_000,
  /** Hosting limit: no file of this size or larger (raw bytes). */
  fileBytes: 25 * 1024 * 1024,
} as const;

export type BudgetName = keyof typeof BUDGETS;

export interface Measurement {
  name: BudgetName;
  /** gzip bytes; for `tile` and `areaSeries`, the largest file. */
  bytes: number;
  budget: number;
  /** The files counted, or for `tile` and `areaSeries` the largest one. */
  files: string[];
}

export interface SizeReport {
  measurements: Measurement[];
  fileCount: number;
  largestFile: { path: string; bytes: number };
  problems: string[];
}

interface ViteChunk {
  file: string;
  name?: string;
  isEntry?: boolean;
  imports?: string[];
}

const WORKER = /^maplibre\/maplibre-gl-worker\.[^/]+\.mjs$/;
const MAP_ENGINE_CHUNK = 'maplibre';
/** The source module the area panel's code is loaded from on demand. */
export const PANEL_ENTRY = 'src/panel/panel.ts';
/** Budgets measured as their largest file rather than as a sum. */
const LARGEST: readonly BudgetName[] = ['tile', 'areaSeries'];

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((path) => statSync(join(dir, path)).isFile())
    .map((path) => path.split(sep).join('/'))
    .sort();
}

const gzipSize = (dir: string, file: string) =>
  gzipSync(readFileSync(join(dir, file)), { level: 9 }).length;

function startupChunks(manifest: Record<string, ViteChunk>): {
  app: string[];
  engine: string[];
} {
  const app = new Set<string>();
  const engine = new Set<string>();
  const visit = (key: string) => {
    const chunk = manifest[key];
    if (!chunk || app.has(chunk.file) || engine.has(chunk.file)) return;
    if (chunk.name === MAP_ENGINE_CHUNK) {
      engine.add(chunk.file);
      return;
    }
    app.add(chunk.file);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  for (const [key, chunk] of Object.entries(manifest)) if (chunk.isEntry) visit(key);
  return { app: [...app], engine: [...engine] };
}

/** The chunks loaded with the area panel that are not already loaded at start-up. */
function panelChunks(manifest: Record<string, ViteChunk>, startup: readonly string[]): string[] {
  const out = new Set<string>();
  const visit = (key: string) => {
    const chunk = manifest[key];
    if (!chunk || out.has(chunk.file) || startup.includes(chunk.file)) return;
    out.add(chunk.file);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  visit(PANEL_ENTRY);
  return [...out];
}

export function measure(dir: string): SizeReport {
  const files = listFiles(dir);
  const problems: string[] = [];
  const viteManifest = JSON.parse(
    readFileSync(join(dir, '.vite', 'manifest.json'), 'utf8'),
  ) as Record<string, ViteChunk>;
  const dataManifest = parseManifest(
    JSON.parse(readFileSync(join(dir, 'data-manifest.json'), 'utf8')),
  );
  const chunks = startupChunks(viteManifest);
  const tilePrefix = dataManifest.tiles.slice(0, dataManifest.tiles.indexOf('{'));
  const defaultValues = valueFilePath(dataManifest, dataManifest.default);

  const groups: Record<BudgetName, string[]> = {
    appStartup: chunks.app,
    mapEngine: chunks.engine,
    mapWorker: files.filter((f) => WORKER.test(f)),
    css: files.filter((f) => f.endsWith('.css')),
    startupData: [
      'data-manifest.json',
      dataManifest.areas,
      ...(defaultValues ? [defaultValues] : []),
    ],
    tile: files.filter((f) => f.startsWith(tilePrefix) && f.endsWith('.pbf')),
    search: dataManifest.search ? [dataManifest.search] : [],
    panel: panelChunks(viteManifest, [...chunks.app, ...chunks.engine]),
    areaSeries: Object.values(dataManifest.series ?? {}),
  };

  const measurements: Measurement[] = [];
  for (const name of Object.keys(BUDGETS) as BudgetName[]) {
    const group = groups[name];
    const budget = BUDGETS[name];
    if (group.length === 0) {
      problems.push(`${name}: no files found`);
      measurements.push({ name, bytes: 0, budget, files: [] });
      continue;
    }
    const sizes = group.map((file) => ({ file, bytes: gzipSize(dir, file) }));
    if (LARGEST.includes(name)) {
      const largest = sizes.reduce((a, b) => (b.bytes > a.bytes ? b : a));
      measurements.push({ name, bytes: largest.bytes, budget, files: [largest.file] });
      for (const { file, bytes } of sizes) {
        if (bytes > budget) problems.push(`${name} ${file} is ${kb(bytes)}, over ${kb(budget)}`);
      }
    } else {
      const bytes = sizes.reduce((sum, s) => sum + s.bytes, 0);
      measurements.push({ name, bytes, budget, files: group });
      if (bytes > budget) problems.push(`${name} is ${kb(bytes)}, over ${kb(budget)}`);
    }
  }

  const largestFile = files
    .map((path) => ({ path, bytes: statSync(join(dir, path)).size }))
    .reduce((a, b) => (b.bytes > a.bytes ? b : a), { path: '', bytes: 0 });
  if (files.length >= LIMITS.files) {
    problems.push(`${files.length} files, the limit is fewer than ${LIMITS.files}`);
  }
  if (largestFile.bytes >= LIMITS.fileBytes) {
    problems.push(`${largestFile.path} is ${largestFile.bytes} bytes, the limit is under 25 MiB`);
  }
  return { measurements, fileCount: files.length, largestFile, problems };
}

const kb = (bytes: number) => `${(bytes / 1000).toFixed(2)} KB`;

export function formatReport(report: SizeReport): string {
  const rows = report.measurements.map((m) => [
    m.name,
    kb(m.bytes),
    kb(m.budget),
    m.bytes <= m.budget && m.files.length > 0 ? 'ok' : 'OVER',
    LARGEST.includes(m.name) ? `largest: ${m.files[0] ?? '-'}` : `${m.files.length} file(s)`,
  ]);
  rows.push(
    [
      'files',
      String(report.fileCount),
      `< ${LIMITS.files}`,
      report.fileCount < LIMITS.files ? 'ok' : 'OVER',
      '',
    ],
    [
      'largest file',
      `${(report.largestFile.bytes / 1024 / 1024).toFixed(2)} MiB`,
      '< 25 MiB',
      report.largestFile.bytes < LIMITS.fileBytes ? 'ok' : 'OVER',
      report.largestFile.path,
    ],
  );
  const header = ['budget', 'gzip', 'limit', '', ''];
  const widths = header.map((_, i) =>
    Math.max(...[header, ...rows].map((r) => (r[i] ?? '').length)),
  );
  const line = (r: string[]) =>
    r
      .map((cell, i) => cell.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd();
  return [line(header), ...rows.map(line), ...report.problems.map((p) => `FAIL: ${p}`)].join('\n');
}

if (import.meta.main) {
  const dir = process.argv[2] ?? join(import.meta.dirname, '..', 'dist');
  const report = measure(dir);
  console.log(`Sizes in ${relative(process.cwd(), dir) || '.'}:\n${formatReport(report)}`);
  if (report.problems.length > 0) process.exitCode = 1;
}
