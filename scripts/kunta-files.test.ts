import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import type { Bundle } from '../etl/normalise/bundle.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import { parseManifest, parseValueFile } from '../src/core/data-manifest.ts';
import { parseKuntaIndex, parseKuntaManifest } from '../src/core/kunta-manifest.ts';
import { parseKuntaSeriesFile } from '../src/core/kunta-series.ts';
import { kuntaMetric, type KuntaMetric } from '../src/core/kunta-metrics.ts';
import { writeKuntaFiles } from './kunta-files.ts';

const base = mkdtempSync(join(tmpdir(), 'investmap-kunta-files-'));
after(() => rmSync(base, { recursive: true, force: true }));
let n = 0;
const dist = () => {
  const dir = join(base, `d${n++}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

const MUNICIPALITIES = [
  { code: '091', name: 'Helsinki' },
  { code: '179', name: 'Jyväskylä' },
];

/** A municipality series; `rows[p]` holds the values of the two municipalities, null missing. */
function kunta(
  id: string,
  periods: string[],
  rows: (number | null)[][],
  freq?: 'quarter',
): SeriesData {
  const values = rows.flat().map((v) => v ?? Number.NaN);
  return {
    id,
    level: 'kunta',
    unit: 'x',
    table: 't',
    periods,
    ...(freq ? { freq, preliminary: [periods.at(-1)!] } : {}),
    values: Float64Array.from(values),
    states: Uint8Array.from(values.map((v) => (Number.isNaN(v) ? 3 : 0))),
  };
}

const METRICS: KuntaMetric[] = [kuntaMetric('pop_change'), kuntaMetric('price_m2')];

function bundle(): Bundle {
  return {
    vintage: 2026,
    areas: [],
    series: [],
    municipalities: MUNICIPALITIES,
    municipalSeries: [
      kunta(
        'pop_change',
        ['2024', '2025'],
        [
          [0.5, -1.2],
          [1.5, null],
        ],
      ),
      kunta(
        'price_m2-flats',
        ['2024', '2025'],
        [
          [5100, 2500],
          [5400, 2650],
        ],
      ),
      kunta('price_m2-row', ['2025'], [[null, null]]),
      kunta('price_m2-all', ['2025'], [[4800, 2400]]),
      ...['flats', 'row', 'all'].map((t) =>
        kunta(
          `price_m2_q-${t}`,
          ['2026Q2', '2026Q3'],
          [
            [5000, 2600],
            [5050, null],
          ],
          'quarter',
        ),
      ),
    ],
  };
}

test('Population change file: one entry per municipality in index order', () => {
  const dir = dist();
  const out = writeKuntaFiles(bundle(), dir, METRICS);
  assert.ok(out);
  const files = out.manifest.metrics.pop_change?.series['pop_change']?.files ?? {};
  assert.match(files['2025'] ?? '', /^data\/km\/pop_change-2025\.[0-9a-f]{8}\.json$/);
  const content = JSON.parse(readFileSync(join(dir, files['2025']!), 'utf8')) as unknown;
  assert.deepEqual(content, { v: [1.5, null], s: [0, 3] });
  assert.deepEqual(parseValueFile(content, 2), { v: [1.5, null], s: [0, 3] });
  const index = JSON.parse(readFileSync(join(dir, out.manifest.areas), 'utf8')) as unknown;
  assert.deepEqual(parseKuntaIndex(index), {
    vintage: 2026,
    codes: ['091', '179'],
    names: ['Helsinki', 'Jyväskylä'],
  });
  assert.match(out.manifest.areas, /^data\/kunta\.[0-9a-f]{8}\.json$/);
});

test('periods without any value get no file; quarterly series keep their preliminary quarter', () => {
  const out = writeKuntaFiles(bundle(), dist(), METRICS);
  const price = out?.manifest.metrics.price_m2;
  assert.deepEqual(Object.keys(price?.series ?? {}), [
    'price_m2-flats',
    'price_m2-all',
    'price_m2_q-flats',
    'price_m2_q-row',
    'price_m2_q-all',
  ]);
  assert.deepEqual(price?.series['price_m2_q-row'], {
    periods: ['2026Q2', '2026Q3'],
    files: price?.series['price_m2_q-row']?.files,
    preliminary: ['2026Q3'],
  });
  assert.deepEqual(price?.dwellingTypes, ['flats', 'row', 'all']);
  assert.deepEqual(price?.sources, { year: '13mx', quarter: '15is' });
});

test('Panel series: one file per first digit, every year with a value and the latest quarter', () => {
  const dir = dist();
  const out = writeKuntaFiles(bundle(), dir, METRICS);
  assert.ok(out);
  const { series } = out.manifest;
  assert.deepEqual(Object.keys(series), ['0', '1']);
  assert.match(series['1'] ?? '', /^data\/ks\/1\.[0-9a-f]{8}\.json$/);
  const read = (digit: string) =>
    parseKuntaSeriesFile(
      JSON.parse(readFileSync(join(dir, series[digit] ?? ''), 'utf8')) as unknown,
      digit,
    );
  const jyvaskyla = read('1');
  assert.deepEqual(jyvaskyla.areas, ['179']);
  assert.deepEqual(jyvaskyla.years['pop_change'], {
    periods: ['2024', '2025'],
    v: [[-1.2, null]],
    s: [[0, 3]],
  });
  // A series without any value has no years, as it has no value files.
  assert.equal(jyvaskyla.years['price_m2-row'], undefined);
  assert.deepEqual(jyvaskyla.quarterly['price_m2_q-flats'], {
    period: '2026Q3',
    preliminary: true,
    v: [null],
    s: [3],
  });
  assert.deepEqual(read('0').years['price_m2-flats']?.v, [[5100, 5400]]);
  assert.ok(out.files.includes(series['0'] ?? ''));
});

const TILES = 'data/t-kunta-0a1b2c3d/{z}/{x}/{y}.pbf';

test('the written Kunta entry is a valid manifest section', () => {
  const out = writeKuntaFiles(bundle(), dist(), METRICS);
  assert.ok(out);
  const parsed = parseManifest({
    version: 3,
    generated: '2026-12-21',
    areaVintage: 2026,
    areas: 'data/areas.e1278019.json',
    tiles: 't/c3a03fbb/{z}/{x}/{y}.pbf',
    metrics: {
      population: {
        unit: 'persons',
        kind: 'level',
        sources: { year: '12ey' },
        series: {
          population: {
            periods: ['2025'],
            files: { '2025': 'data/m/population-2025.01234567.json' },
          },
        },
      },
    },
    default: { metric: 'population', dwellingType: 'all', period: '2025' },
    kunta: { ...out.manifest, tiles: TILES },
  });
  assert.deepEqual(parseKuntaManifest(parsed.kunta), { ...out.manifest, tiles: TILES });
});

test('Without municipality series: nothing is written and earlier Kunta files are removed', () => {
  const dir = dist();
  writeKuntaFiles(bundle(), dir, METRICS);
  writeFileSync(join(dir, 'data', 'areas.01234567.json'), '{}');
  const out = writeKuntaFiles({ vintage: 2026, areas: [], series: [] }, dir, METRICS);
  assert.equal(out, undefined);
  assert.equal(existsSync(join(dir, 'data', 'km')), false);
  assert.deepEqual(readdirSync(join(dir, 'data')), ['areas.01234567.json']);
});

test('a missing municipality series stops the build and names it', () => {
  const b = bundle();
  b.municipalSeries = b.municipalSeries?.filter((s) => s.id !== 'pop_change');
  assert.throws(
    () => writeKuntaFiles(b, dist(), METRICS),
    /Kunta metric pop_change: municipality series pop_change is not in the bundle/,
  );
});
