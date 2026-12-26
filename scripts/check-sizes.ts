// Checks the built site in dist/ against the size budgets (gzip level 9, 1 KB = 1000 bytes) and
// the hosting limits on file count and file size. Prints every budget with its measured size and
// exits non-zero when anything is over.
//
// Usage: node scripts/check-sizes.ts [dist-dir]

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

import { parseManifest, valueFilePath } from '../src/core/data-manifest.ts';
import { LAYER_IDS, type LayerId } from '../src/core/distance-layers.ts';
import { parseKuntaManifest } from '../src/core/kunta-manifest.ts';
import { KUNTA_METRICS } from '../src/core/kunta-metrics.ts';
import { MAP_METRICS, useMetrics } from '../src/core/map-metrics.ts';
import { kuntaView } from '../src/kunta/switch.ts';

export const BUDGETS = {
  /** Application code loaded at start-up: the entry chunk and its static imports, without MapLibre,
   * and the municipalities' code, which the default view needs. */
  appStartup: 75_000,
  /** The MapLibre main chunk. */
  mapEngine: 300_000,
  /** The MapLibre worker. */
  mapWorker: 160_000,
  /** All CSS, including MapLibre's. */
  css: 16_000,
  /** The data manifest, and the default view's area index and value file. */
  startupData: 150_000,
  /** Any single map tile. */
  tile: 100_000,
  /** The search file, loaded when search is first used; not start-up data. */
  search: 80_000,
  /** The area panel and chart code, loaded when an area is first selected; not start-up code. */
  panel: 30_000,
  /** Any single area series file, loaded when an area of its prefix is selected; municipality
   * series files included. */
  areaSeries: 60_000,
  /** The distance layers' code and CSS (the overlay and every layer's definition), loaded when a
   * layer is first turned on. */
  shops: 25_000,
  /** Any single tile of a distance layer; measured for each layer the data manifest names. */
  layerTile: 100_000,
  /** Any single municipality tile; measured when the data manifest names the Kunta level. */
  kuntaTile: 100_000,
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

/** One distance layer's tiles. */
export interface LayerSizes {
  id: LayerId;
  tiles: number;
  /** gzip bytes of all its tiles together. */
  totalBytes: number;
  largest: { path: string; bytes: number };
}

export interface SizeReport {
  measurements: Measurement[];
  /** The distance layers of the data manifest, in the order of the switches. */
  layers: LayerSizes[];
  fileCount: number;
  largestFile: { path: string; bytes: number };
  problems: string[];
}

interface ViteChunk {
  file: string;
  name?: string;
  isEntry?: boolean;
  imports?: string[];
  css?: string[];
}

const WORKER = /^maplibre\/maplibre-gl-worker\.[^/]+\.mjs$/;
const MAP_ENGINE_CHUNK = 'maplibre';
/** The source module the area panel's code is loaded from on demand. */
export const PANEL_ENTRY = 'src/panel/panel.ts';
/** The source modules the distance layers' code is loaded from on demand. */
export const SHOPS_ENTRIES = [
  'src/distance-layers/overlay.ts',
  'src/distance-layers/shops.ts',
  'src/distance-layers/schools.ts',
  'src/distance-layers/daycares.ts',
  'src/distance-layers/rail.ts',
];
/** The municipalities' code. The default view loads it, a link to a postal code view does not. */
export const KUNTA_ENTRY = 'src/kunta/level.ts';
/** Budgets measured as their largest file rather than as a sum. */
const LARGEST: readonly BudgetName[] = ['tile', 'areaSeries', 'layerTile', 'kuntaTile'];
/** Budgets that are skipped, not failed, when the build has no such files. */
const OPTIONAL: readonly BudgetName[] = ['layerTile', 'kuntaTile'];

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

/**
 * The chunks, with their CSS, loaded with on-demand entries that are not already loaded at
 * start-up.
 */
function lazyChunks(
  manifest: Record<string, ViteChunk>,
  entries: readonly string[],
  startup: readonly string[],
): string[] {
  const out = new Set<string>();
  const visit = (key: string) => {
    const chunk = manifest[key];
    if (!chunk || out.has(chunk.file) || startup.includes(chunk.file)) return;
    out.add(chunk.file);
    for (const css of chunk.css ?? []) if (!startup.includes(css)) out.add(css);
    for (const imported of chunk.imports ?? []) visit(imported);
  };
  for (const entry of entries) visit(entry);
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
  const layerFiles = LAYER_IDS.flatMap((id) => {
    const template = dataManifest[id]?.tiles;
    if (template === undefined) return [];
    const prefix = template.slice(0, template.indexOf('{'));
    return [{ id, files: files.filter((f) => f.startsWith(prefix) && f.endsWith('.pbf')) }];
  });
  const kunta = dataManifest.kunta && parseKuntaManifest(dataManifest.kunta);
  // The page opens on the municipalities when the data has them.
  const view = kunta ? kuntaView(dataManifest, kunta) : dataManifest;
  useMetrics(kunta ? KUNTA_METRICS : MAP_METRICS);
  const defaultValues = valueFilePath(view, view.default);
  useMetrics(MAP_METRICS);
  const kuntaTiles = kunta?.tiles;
  const kuntaPrefix = kuntaTiles?.slice(0, kuntaTiles.indexOf('{'));
  const named: Partial<Record<BudgetName, boolean>> = {
    layerTile: layerFiles.length > 0,
    kuntaTile: kuntaTiles !== undefined,
  };
  const startup = [...chunks.app, ...chunks.engine];

  const groups: Record<BudgetName, string[]> = {
    appStartup: [...chunks.app, ...(kunta ? lazyChunks(viteManifest, [KUNTA_ENTRY], startup) : [])],
    mapEngine: chunks.engine,
    mapWorker: files.filter((f) => WORKER.test(f)),
    css: files.filter((f) => f.endsWith('.css')),
    startupData: ['data-manifest.json', view.areas, ...(defaultValues ? [defaultValues] : [])],
    tile: files.filter((f) => f.startsWith(tilePrefix) && f.endsWith('.pbf')),
    search: dataManifest.search ? [dataManifest.search] : [],
    panel: lazyChunks(viteManifest, [PANEL_ENTRY], startup),
    areaSeries: [
      ...Object.values(dataManifest.series ?? {}),
      ...Object.values(kunta?.series ?? {}),
    ],
    shops: lazyChunks(viteManifest, SHOPS_ENTRIES, startup),
    // Two layers with the same tiles share them.
    layerTile: [...new Set(layerFiles.flatMap((l) => l.files))],
    kuntaTile: kuntaPrefix
      ? files.filter((f) => f.startsWith(kuntaPrefix) && f.endsWith('.pbf'))
      : [],
  };
  // On-demand code must not be in the entry chunk or its static imports.
  for (const [name, entries] of [
    ['panel', [PANEL_ENTRY]],
    ['shops', SHOPS_ENTRIES],
    ['kunta', [KUNTA_ENTRY]],
  ] as const) {
    for (const entry of entries) {
      const file = viteManifest[entry]?.file;
      if (file && chunks.app.includes(file)) {
        problems.push(`${name}: ${file} is loaded at start-up`);
      }
    }
  }

  const measurements: Measurement[] = [];
  for (const name of Object.keys(BUDGETS) as BudgetName[]) {
    const group = groups[name];
    const budget = BUDGETS[name];
    if (group.length === 0) {
      if (OPTIONAL.includes(name) && !named[name]) continue;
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

  const layers = layerFiles.map(({ id, files: tiles }): LayerSizes => {
    const sizes = tiles.map((path) => ({ path, bytes: gzipSize(dir, path) }));
    if (sizes.length === 0) problems.push(`layer ${id}: no tiles found`);
    return {
      id,
      tiles: sizes.length,
      totalBytes: sizes.reduce((sum, s) => sum + s.bytes, 0),
      largest: sizes.reduce((a, b) => (b.bytes > a.bytes ? b : a), { path: '', bytes: 0 }),
    };
  });

  const largestFile = files
    .map((path) => ({ path, bytes: statSync(join(dir, path)).size }))
    .reduce((a, b) => (b.bytes > a.bytes ? b : a), { path: '', bytes: 0 });
  if (files.length >= LIMITS.files) {
    problems.push(`${files.length} files, the limit is fewer than ${LIMITS.files}`);
  }
  if (largestFile.bytes >= LIMITS.fileBytes) {
    problems.push(`${largestFile.path} is ${largestFile.bytes} bytes, the limit is under 25 MiB`);
  }
  return { measurements, layers, fileCount: files.length, largestFile, problems };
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
  for (const { id, tiles, totalBytes, largest } of report.layers) {
    rows.push([
      `layer ${id}`,
      kb(largest.bytes),
      kb(BUDGETS.layerTile),
      tiles > 0 && largest.bytes <= BUDGETS.layerTile ? 'ok' : 'OVER',
      `${tiles} tiles, ${(totalBytes / 1_000_000).toFixed(1)} MB in all, largest: ${largest.path || '-'}`,
    ]);
  }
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
