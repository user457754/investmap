import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';

import { BUDGETS, formatReport, measure } from './check-sizes.ts';

const root = mkdtempSync(join(tmpdir(), 'check-sizes-'));
after(() => rmSync(root, { recursive: true, force: true }));

/** Bytes that gzip cannot shrink, so the gzip size is the raw size plus a small header. */
function incompressible(bytes: number, seed = 1): Buffer {
  const out = Buffer.alloc(bytes);
  let x = seed;
  for (let i = 0; i < bytes; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

interface FixtureOptions {
  tileBytes?: number;
  seriesBytes?: number;
  extraFiles?: number;
  bigFile?: number;
  /** gzip size of the densest shop tile; no shop tiles in the manifest when null. */
  shopTileBytes?: number | null;
  /** gzip size of the daycare layer's densest tile, 0 for a layer without tiles; no such layer when left out. */
  daycareTileBytes?: number;
  /** gzip size of the densest municipality tile; no Kunta level in the manifest when null. */
  kuntaTileBytes?: number | null;
  /** The shop overlay imported statically by the entry, as if it were start-up code. */
  overlayAtStartup?: boolean;
  /** The Kunta level's code imported statically by the entry. */
  kuntaAtStartup?: boolean;
}

const DEFAULT_VALUES = 'data/m/price_m2-flat2-2025.0a0b0c0d.json';
const OLDER_VALUES = 'data/m/price_m2-flat2-2024.1a1b1c1d.json';
const KUNTA_VALUES = 'data/km/price_m2-all-2025.2a2b2c2d.json';
const SEARCH = 'data/search.4567abcd.json';
const SERIES_00 = 'data/s/00.5a5b5c5d.json';
const SERIES_40 = 'data/s/40.6a6b6c6d.json';

let fixtures = 0;
function fixture(options: FixtureOptions = {}): string {
  const dir = join(root, String(fixtures++));
  const shopTileBytes = options.shopTileBytes === undefined ? 60_000 : options.shopTileBytes;
  const kuntaTileBytes = options.kuntaTileBytes ?? null;
  const { daycareTileBytes } = options;
  const files: Record<string, string | Buffer> = {
    '.vite/manifest.json': JSON.stringify({
      'index.html': {
        file: 'assets/index-a.js',
        isEntry: true,
        imports: [
          '_shared.js',
          '_maplibre.js',
          ...(options.overlayAtStartup ? ['src/distance-layers/overlay.ts'] : []),
          ...(options.kuntaAtStartup ? ['src/kunta/level.ts'] : []),
        ],
      },
      '_shared.js': { file: 'assets/shared-b.js', imports: ['_maplibre.js'] },
      '_maplibre.js': { file: 'assets/maplibre-c.js', name: 'maplibre' },
      'src/lazy.ts': { file: 'assets/lazy-d.js', isDynamicEntry: true },
      'src/panel/panel.ts': {
        file: 'assets/panel-e.js',
        isDynamicEntry: true,
        imports: ['_shared.js', '_charts.js'],
      },
      '_charts.js': { file: 'assets/charts-f.js' },
      'src/distance-layers/overlay.ts': {
        file: 'assets/overlay-g.js',
        isDynamicEntry: true,
        imports: ['_shared.js'],
        css: ['assets/overlay-g.css'],
      },
      'src/kunta/level.ts': { file: 'assets/level-i.js', isDynamicEntry: true },
      'src/distance-layers/shops.ts': {
        file: 'assets/shops-h.js',
        isDynamicEntry: true,
        imports: ['_shared.js'],
      },
    }),
    'assets/index-a.js': incompressible(10_000, 1),
    'assets/shared-b.js': incompressible(5_000, 2),
    'assets/maplibre-c.js': incompressible(200_000, 3),
    'assets/lazy-d.js': incompressible(1_000, 4),
    'assets/panel-e.js': incompressible(8_000, 14),
    'assets/charts-f.js': incompressible(4_000, 15),
    'assets/overlay-g.js': incompressible(6_000, 18),
    'assets/overlay-g.css': incompressible(500, 21),
    'assets/shops-h.js': incompressible(1_000, 22),
    'assets/level-i.js': incompressible(1_000, 25),
    'assets/index-a.css': incompressible(2_000, 5),
    'assets/maplibre-c.css': incompressible(3_000, 6),
    'maplibre/maplibre-gl-worker.6.22.0.mjs': incompressible(120_000, 7),
    'data-manifest.json': JSON.stringify({
      version: 3,
      generated: '2026-12-13',
      areaVintage: 2026,
      areas: 'data/areas.0123abcd.json',
      tiles: 't/89abcdef/{z}/{x}/{y}.pbf',
      metrics: {
        price_m2: {
          unit: 'EUR/m2',
          kind: 'level',
          sources: { year: '13mu' },
          dwellingTypes: ['studio', 'flat2', 'flat3', 'row'],
          series: {
            'price_m2-flat2': {
              periods: ['2024', '2025'],
              files: { '2024': OLDER_VALUES, '2025': DEFAULT_VALUES },
            },
          },
        },
      },
      default: { metric: 'price_m2', dwellingType: 'flat2', period: '2025' },
      search: SEARCH,
      series: { '00': SERIES_00, '40': SERIES_40 },
      ...(shopTileBytes === null
        ? {}
        : {
            shops: { tiles: 'k/fedcba98/{z}/{x}/{y}.pbf' },
          }),
      ...(daycareTileBytes === undefined
        ? {}
        : { daycare: { tiles: 'k/13572468/{z}/{x}/{y}.pbf' } }),
      ...(kuntaTileBytes === null
        ? {}
        : {
            kunta: {
              areas: 'data/kunta.2468ace0.json',
              tiles: 'data/t-kunta-13579bdf/{z}/{x}/{y}.pbf',
              series: { '1': 'data/ks/1.2468ace0.json' },
              metrics: {
                price_m2: {
                  unit: 'EUR/m2',
                  kind: 'level',
                  sources: { year: '13mx' },
                  series: {
                    'price_m2-all': { periods: ['2025'], files: { '2025': KUNTA_VALUES } },
                  },
                },
              },
            },
          }),
    }),
    'data/areas.0123abcd.json': incompressible(30_000, 8),
    [DEFAULT_VALUES]: incompressible(4_000, 11),
    [OLDER_VALUES]: incompressible(4_000, 12),
    [SEARCH]: incompressible(40_000, 13),
    [SERIES_00]: incompressible(options.seriesBytes ?? 30_000, 16),
    [SERIES_40]: incompressible(10_000, 17),
    't/89abcdef/4/9/4.pbf': incompressible(options.tileBytes ?? 50_000, 9),
    't/89abcdef/10/582/284.pbf': incompressible(1_000, 10),
    'index.html': '<!doctype html>',
  };
  if (shopTileBytes !== null) {
    files['k/fedcba98/8/144/72.pbf'] = incompressible(shopTileBytes, 19);
    files['k/fedcba98/10/580/282.pbf'] = incompressible(1_000, 20);
  }
  if (daycareTileBytes) {
    files['k/13572468/8/145/73.pbf'] = incompressible(daycareTileBytes, 26);
    files['k/13572468/10/581/283.pbf'] = incompressible(1_000, 27);
  }
  if (kuntaTileBytes !== null) {
    files['data/t-kunta-13579bdf/6/36/18.pbf'] = incompressible(kuntaTileBytes, 23);
    files['data/t-kunta-13579bdf/10/580/282.pbf'] = incompressible(1_000, 24);
    files['data/ks/1.2468ace0.json'] = incompressible(5_000, 25);
    files['data/kunta.2468ace0.json'] = incompressible(3_000, 28);
    files[KUNTA_VALUES] = incompressible(1_000, 29);
  }
  for (let i = 0; i < (options.extraFiles ?? 0); i++) files[`x/${i}`] = '';
  if (options.bigFile) files['big.bin'] = Buffer.alloc(options.bigFile);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const byName = (dir: string) => new Map(measure(dir).measurements.map((m) => [m.name, m] as const));

describe('measure', () => {
  const dir = fixture();
  const m = byName(dir);

  it('counts the entry chunk and its static imports as start-up code, without MapLibre', () => {
    assert.deepEqual(m.get('appStartup')?.files, ['assets/index-a.js', 'assets/shared-b.js']);
    assert.ok(Math.abs((m.get('appStartup')?.bytes ?? 0) - 15_000) < 100);
  });

  it('measures the MapLibre main chunk and worker separately', () => {
    assert.deepEqual(m.get('mapEngine')?.files, ['assets/maplibre-c.js']);
    assert.deepEqual(m.get('mapWorker')?.files, ['maplibre/maplibre-gl-worker.6.22.0.mjs']);
  });

  it('counts all CSS', () => {
    assert.deepEqual(m.get('css')?.files, [
      'assets/index-a.css',
      'assets/maplibre-c.css',
      'assets/overlay-g.css',
    ]);
  });

  it('Default metric file counted: start-up data is the manifest, the area index and the default value file', () => {
    assert.deepEqual(m.get('startupData')?.files, [
      'data-manifest.json',
      'data/areas.0123abcd.json',
      DEFAULT_VALUES,
    ]);
    assert.ok(Math.abs((m.get('startupData')?.bytes ?? 0) - 34_300) < 300);
  });

  it('Search file measured separately: the search file has its own budget, not start-up data', () => {
    assert.deepEqual(m.get('search')?.files, [SEARCH]);
    assert.ok(Math.abs((m.get('search')?.bytes ?? 0) - 40_000) < 100);
    assert.equal(m.get('search')?.budget, 80_000);
    assert.ok(!m.get('startupData')?.files.includes(SEARCH));
  });

  it('Panel code kept out of start-up: the panel and chart chunks have their own budget', () => {
    assert.deepEqual(m.get('panel')?.files, ['assets/panel-e.js', 'assets/charts-f.js']);
    assert.ok(Math.abs((m.get('panel')?.bytes ?? 0) - 12_000) < 100);
    assert.equal(m.get('panel')?.budget, 30_000);
    assert.ok(!m.get('appStartup')?.files.includes('assets/panel-e.js'));
  });

  it('Largest area series file: the largest file is named and measured', () => {
    assert.deepEqual(m.get('areaSeries')?.files, [SERIES_00]);
    assert.ok(Math.abs((m.get('areaSeries')?.bytes ?? 0) - 30_000) < 100);
    assert.ok(!m.get('startupData')?.files.includes(SERIES_00));
  });

  it('Shop overlay code kept out of start-up: the overlay chunk has its own budget', () => {
    assert.deepEqual(m.get('shops')?.files, [
      'assets/overlay-g.js',
      'assets/overlay-g.css',
      'assets/shops-h.js',
    ]);
    assert.ok(Math.abs((m.get('shops')?.bytes ?? 0) - 7_500) < 150);
    assert.equal(m.get('shops')?.budget, 25_000);
    assert.ok(!m.get('appStartup')?.files.includes('assets/overlay-g.js'));
  });

  it('reports the largest shop tile, apart from the area tiles', () => {
    assert.deepEqual(m.get('layerTile')?.files, ['k/fedcba98/8/144/72.pbf']);
    assert.equal(m.get('layerTile')?.budget, 100_000);
    assert.deepEqual(m.get('tile')?.files, ['t/89abcdef/4/9/4.pbf']);
  });

  it('reports the largest tile', () => {
    assert.deepEqual(m.get('tile')?.files, ['t/89abcdef/4/9/4.pbf']);
  });

  it('passes when everything is within budget', () => {
    assert.deepEqual(measure(dir).problems, []);
  });
});

describe('budgets', () => {
  it('fails when one tile is over budget and names the tile', () => {
    const report = measure(fixture({ tileBytes: 104_000 }));
    assert.equal(report.problems.length, 1);
    assert.match(
      report.problems[0] ?? '',
      /tile t\/89abcdef\/4\/9\/4\.pbf is 104\.\d\d KB, over 100\.00 KB/,
    );
  });

  it('Dense tile: a shop tile of 130 KB fails naming the tile and the 100 KB budget', () => {
    const report = measure(fixture({ shopTileBytes: 130_000 }));
    assert.equal(report.problems.length, 1);
    assert.match(
      report.problems[0] ?? '',
      /layerTile k\/fedcba98\/8\/144\/72\.pbf is 130\.\d\d KB, over 100\.00 KB/,
    );
  });

  it('fails when the shop overlay code is over 25 KB', () => {
    const dir = fixture();
    writeFileSync(join(dir, 'assets/overlay-g.js'), incompressible(26_000, 18));
    assert.deepEqual(
      measure(dir).problems.map((p) => p.replace(/\d+\.\d\d KB, /, '')),
      ['shops is over 25.00 KB'],
    );
  });

  it('fails when the shop overlay is loaded at start-up', () => {
    const report = measure(fixture({ overlayAtStartup: true }));
    assert.ok(report.problems.includes('shops: assets/overlay-g.js is loaded at start-up'));
  });

  it('fails when the Kunta level code is loaded at start-up', () => {
    const report = measure(fixture({ kuntaAtStartup: true }));
    assert.ok(report.problems.includes('kunta: assets/level-i.js is loaded at start-up'));
  });

  it('a build without shop tiles skips the shop tile budget', () => {
    const report = measure(fixture({ shopTileBytes: null }));
    assert.deepEqual(report.problems, []);
    assert.ok(!report.measurements.some((m) => m.name === 'layerTile'));
    assert.deepEqual(report.layers, []);
  });

  it("reports each layer's tile count, largest tile and total size", () => {
    const report = measure(fixture({ daycareTileBytes: 80_000 }));
    assert.deepEqual(report.problems, []);
    assert.deepEqual(
      report.layers.map((l) => [l.id, l.tiles, l.largest.path, Math.round(l.totalBytes / 1000)]),
      [
        ['shops', 2, 'k/fedcba98/8/144/72.pbf', 61],
        ['daycare', 2, 'k/13572468/8/145/73.pbf', 81],
      ],
    );
    assert.match(
      formatReport(report),
      /^layer daycare +80\.\d\d KB +100\.00 KB +ok +2 tiles, 0\.1 MB in all, largest: k\/13572468\/8\/145\/73\.pbf$/m,
    );
  });

  it('a too-big tile in another layer than the shops fails, naming it', () => {
    const report = measure(fixture({ daycareTileBytes: 101_000 }));
    assert.equal(report.problems.length, 1);
    assert.match(
      report.problems[0] ?? '',
      /layerTile k\/13572468\/8\/145\/73\.pbf is 101\.\d\d KB, over 100\.00 KB/,
    );
    assert.match(formatReport(report), /^layer daycare .* OVER /m);
  });

  it('a layer the manifest names without tiles fails, also when another layer has tiles', () => {
    assert.deepEqual(measure(fixture({ daycareTileBytes: 0 })).problems, [
      'layer daycare: no tiles found',
    ]);
  });

  it('a build with the Kunta level reports its largest municipality tile apart from the area tiles', () => {
    const report = measure(fixture({ kuntaTileBytes: 35_000 }));
    assert.deepEqual(report.problems, []);
    const kunta = report.measurements.find((m) => m.name === 'kuntaTile');
    assert.deepEqual(kunta?.files, ['data/t-kunta-13579bdf/6/36/18.pbf']);
    assert.equal(kunta?.budget, 100_000);
    const tile = report.measurements.find((m) => m.name === 'tile');
    assert.deepEqual(tile?.files, ['t/89abcdef/4/9/4.pbf']);
  });

  it('fails when a municipality tile is over 100 KB and names it', () => {
    const report = measure(fixture({ kuntaTileBytes: 101_000 }));
    assert.equal(report.problems.length, 1);
    assert.match(
      report.problems[0] ?? '',
      /kuntaTile data\/t-kunta-13579bdf\/6\/36\/18\.pbf is 101\.\d\d KB, over 100\.00 KB/,
    );
  });

  it('a build without the Kunta level skips the municipality tile budget', () => {
    const report = measure(fixture());
    assert.ok(!report.measurements.some((m) => m.name === 'kuntaTile'));
  });

  it('Default metric file counted: with the Kunta level, start-up is its code, index and default values', () => {
    const m = byName(fixture({ kuntaTileBytes: 35_000 }));
    assert.deepEqual(m.get('startupData')?.files, [
      'data-manifest.json',
      'data/kunta.2468ace0.json',
      KUNTA_VALUES,
    ]);
    assert.deepEqual(m.get('appStartup')?.files, [
      'assets/index-a.js',
      'assets/shared-b.js',
      'assets/level-i.js',
    ]);
  });

  it('fails when an area series file is over 60 KB and names it', () => {
    const report = measure(fixture({ seriesBytes: 61_000 }));
    assert.equal(report.problems.length, 1);
    assert.match(
      report.problems[0] ?? '',
      /areaSeries data\/s\/00\.5a5b5c5d\.json is 61\.\d\d KB, over 60\.00 KB/,
    );
  });

  it('fails at 20,000 files', () => {
    const report = measure(fixture({ extraFiles: 20_000 - 26 }));
    assert.equal(report.fileCount, 20_000);
    assert.ok(report.problems.some((p) => /20000 files/.test(p)));
  });

  it('fails on a file of 25 MiB', () => {
    const report = measure(fixture({ bigFile: 25 * 1024 * 1024 }));
    assert.ok(report.problems.some((p) => /big\.bin .* under 25 MiB/.test(p)));
  });
});

describe('formatReport', () => {
  it('prints every budget with its measured size and the hosting limits', () => {
    const text = formatReport(measure(fixture({ tileBytes: 104_000, kuntaTileBytes: 35_000 })));
    for (const name of Object.keys(BUDGETS)) assert.match(text, new RegExp(`^${name} `, 'm'));
    assert.match(text, /^tile +104\.\d\d KB +100\.00 KB +OVER/m);
    assert.match(text, /^mapEngine +200\.\d\d KB +300\.00 KB +ok/m);
    assert.match(text, /^files +31 /m);
    assert.match(text, /^largest file /m);
    assert.match(text, /^FAIL: tile /m);
  });
});
