import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';

import type { Bundle } from '../etl/normalise/bundle.ts';
import type { SeriesData } from '../etl/normalise/select.ts';
import { parseAreaSeriesFile, type AreaSeriesFile } from '../src/core/area-series.ts';
import { PRICE_TYPES, mapMetric } from '../src/core/map-metrics.ts';
import { checkAreaSeries, prefixOf, writeAreaSeries } from './area-series.ts';
import { readPublished } from './build-data.ts';
import { deriveForMap } from './derive.ts';
import { writeValueFiles } from './value-files.ts';

// Four areas: 33100 in the Tampere price area, 33960 in Pirkanmaa outside every price area,
// 40100 in the Jyväskylä price area, and 22100 in Åland, outside every price area and region.
const CODES = ['22100', '33100', '33960', '40100'];
const MUNICIPALITIES = ['478', '837', '604', '179'];
const YEARS = ['2018', '2019', '2020'];
const QUARTERS = ['2026Q2', '2026Q3'];
const ZONES = [
  { id: 'tre', name: 'Tampere keskusta' },
  { id: 'jkl', name: 'Jyväskylä' },
];
const REGIONS = [
  { id: 'MK06', name: 'Pirkanmaa' },
  { id: 'MK13', name: 'Keski-Suomi' },
];
const A = CODES.length;

function yearly(
  id: string,
  table: string,
  perArea: (a: number, y: number) => number | null,
): SeriesData {
  const values: number[] = [];
  const states: number[] = [];
  YEARS.forEach((_, y) => {
    for (let a = 0; a < A; a++) {
      const v = perArea(a, y);
      values.push(v ?? NaN);
      states.push(v === null ? (a === 0 ? 2 : 3) : 0);
    }
  });
  return {
    id,
    unit: 'count',
    table,
    periods: [...YEARS],
    values: Float64Array.from(values),
    states: Uint8Array.from(states),
  };
}

function quarterly(id: string): { area: SeriesData; region: SeriesData } {
  const z = Int32Array.from([-1, 0, -1, 1]);
  const zoneValue = [2900, 2400];
  const values: number[] = [];
  const states: number[] = [];
  for (let q = 0; q < QUARTERS.length; q++) {
    for (let a = 0; a < A; a++) {
      const zi = z[a] ?? -1;
      values.push(zi < 0 ? NaN : (zoneValue[zi] ?? NaN));
      states.push(zi < 0 ? 3 : 1);
    }
  }
  const meta = { unit: 'EUR/m2', table: '15is', freq: 'quarter' as const, preliminary: ['2026Q3'] };
  return {
    area: {
      id,
      ...meta,
      periods: [...QUARTERS],
      zones: ZONES,
      z,
      values: Float64Array.from(values),
      states: Uint8Array.from(states),
    },
    region: {
      id: `${id}-region`,
      ...meta,
      periods: [...QUARTERS],
      by: 'zone',
      zones: REGIONS,
      z: Int32Array.from([-1, 0, 0, 1]),
      values: Float64Array.from([2100, 1450, 2150, 1500]),
      states: Uint8Array.from([0, 0, 0, 0]),
    },
  };
}

function testBundle(): Bundle {
  const series: SeriesData[] = [];
  for (const d of PRICE_TYPES) {
    // 22100 suppressed; 33960 has a gap in 2019.
    series.push(
      yearly(`price_m2-${d}`, '13mu', (a, y) =>
        a === 0 || (a === 2 && y === 1) ? null : 2000 + 100 * a + 10 * y,
      ),
      yearly(`transactions-${d}`, '13mu', (a, y) => (a === 0 ? null : 5 + a + y)),
    );
    for (const q of [`price_m2_q-${d}`, `transactions_q-${d}`]) {
      const { area, region } = quarterly(q);
      series.push(area, region);
    }
  }
  series.push(yearly('population', '12ey', (a, y) => 1000 * (a + 1) + y));
  return { vintage: 2026, areas: [...CODES], series };
}

const METRICS = [mapMetric('price_m2'), mapMetric('transactions'), mapMetric('population')];
const roots: string[] = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function build(): {
  dist: string;
  series: Record<string, string>;
  metrics: ReturnType<typeof writeValueFiles>['metrics'];
  file: (prefix: string) => AreaSeriesFile;
} {
  const dist = mkdtempSync(join(tmpdir(), 'area-series-'));
  roots.push(dist);
  const figures = deriveForMap(testBundle(), METRICS, CODES, MUNICIPALITIES);
  const values = writeValueFiles(figures.bundle, CODES, dist, METRICS, figures.panel);
  const { series } = writeAreaSeries(
    {
      bundle: figures.bundle,
      municipalityOf: MUNICIPALITIES,
      metrics: values.metrics,
      panel: figures.panel,
    },
    dist,
  );
  const file = (prefix: string) =>
    parseAreaSeriesFile(JSON.parse(readFileSync(join(dist, series[prefix] ?? ''), 'utf8')), prefix);
  return { dist, series, metrics: values.metrics, file };
}

const check = (b: ReturnType<typeof build>) =>
  checkAreaSeries({
    codes: CODES,
    municipalityOf: MUNICIPALITIES,
    metrics: b.metrics,
    series: b.series,
    read: readPublished(b.dist),
  });

describe('area series files', () => {
  test('Every area is in one file: one file per two-digit prefix, holding exactly its areas', () => {
    const b = build();
    assert.deepEqual(Object.keys(b.series).sort(), ['22', '33', '40']);
    for (const [prefix, path] of Object.entries(b.series)) {
      assert.match(path, new RegExp(`^data/s/${prefix}\\.[0-9a-f]{8}\\.json$`));
      assert.deepEqual(
        b.file(prefix).areas,
        CODES.filter((c) => prefixOf(c) === prefix),
      );
    }
  });

  test('chart series hold every year, with a gap where a year is missing', () => {
    const f = build().file('33');
    const years = f.years['price_m2-flat2'];
    assert.deepEqual(years?.periods, YEARS);
    assert.deepEqual(years?.v[1], [2200, null, 2220]);
    assert.deepEqual(years?.s[1], [0, 3, 0]);
    assert.deepEqual(f.years['population']?.v[0], [2000, 2001, 2002]);
  });

  test('Same values as the map: the latest figures, percentiles and medians match their files', () => {
    const b = build();
    assert.deepEqual(check(b), []);
    const f = b.file('40');
    assert.equal(f.latest['price_m2-flat2']?.period, '2020');
    assert.deepEqual(f.latest['price_m2-flat2']?.v, [2320]);
    assert.equal(f.municipalities[f.m[0] ?? -1], '179');
    // A municipality with fewer than three areas has no median.
    assert.deepEqual(f.medians['price_m2-flat2'], [null]);
    assert.equal(typeof f.latest['price_m2-flat2']?.p[0], 'number');
  });

  test('Region context kept apart: the Pirkanmaa area outside price areas has the region value as context only', () => {
    const f = build().file('33');
    const q = f.quarterly['price_m2_q-flat2'];
    assert.equal(q?.period, '2026Q3');
    assert.equal(q?.preliminary, true);
    // 33100 has its price area's value; 33960 is outside every price area.
    assert.deepEqual(q?.v, [2900, null]);
    assert.deepEqual(q?.s, [1, 3]);
    assert.equal(q?.zones[q.zone[0] ?? -1]?.name, 'Tampere keskusta');
    assert.equal(q?.zone[1], -1);
    const r = f.region['price_m2_q-flat2'];
    assert.equal(r?.regions[r.r[1] ?? -1]?.name, 'Pirkanmaa');
    assert.equal(r?.v[r.r[1] ?? -1], 2150);
  });

  test('Åland: an area without a region has no region value', () => {
    const f = build().file('22');
    assert.deepEqual(f.region['price_m2_q-flat2']?.r, [-1]);
    assert.deepEqual(f.region['price_m2_q-flat2']?.regions, []);
    assert.deepEqual(f.quarterly['price_m2_q-flat2']?.s, [3]);
  });

  test('Break year in the file: the sales series break is 2019', () => {
    assert.deepEqual(build().file('40').breaks, { transactions: 2019 });
  });
});

describe('area series checks', () => {
  function broken(prefix: string, change: (f: AreaSeriesFile) => void): string[] {
    const b = build();
    const path = join(b.dist, b.series[prefix] ?? '');
    const f = JSON.parse(readFileSync(path, 'utf8')) as AreaSeriesFile;
    change(f);
    writeFileSync(path, JSON.stringify(f));
    return check(b);
  }

  test('Value mismatch: a population that differs from the value file names the prefix and series', () => {
    const problems = broken('40', (f) => {
      const latest = f.latest['population'];
      if (latest) latest.v[0] = 1;
    });
    assert.equal(problems.length, 1);
    assert.match(
      problems[0] ?? '',
      /^prefix 40: population 2020 40100: differs from the value file/,
    );
  });

  test('a changed chart year fails naming the prefix', () => {
    const problems = broken('33', (f) => {
      const row = f.years['price_m2-row']?.v[0];
      if (row) row[0] = 1;
    });
    assert.match(problems.join('\n'), /^prefix 33: price_m2-row 2018 33100: differs/m);
  });

  test('a missing area fails naming the prefix', () => {
    const problems = broken('33', (f) => {
      f.areas = ['33100'];
    });
    assert.match(problems.join('\n'), /^prefix 33: missing areas 33960/m);
  });

  test('an area of another prefix fails naming the prefix', () => {
    const problems = broken('40', (f) => {
      f.areas = ['33100'];
    });
    assert.match(problems.join('\n'), /^prefix 40: areas of another prefix .*33100/m);
  });

  test('a wrong price area name fails', () => {
    const problems = broken('33', (f) => {
      const q = f.quarterly['price_m2_q-flat2'];
      if (q?.zones[0]) q.zones[0].name = 'Muu';
    });
    assert.match(
      problems.join('\n'),
      /^prefix 33: price_m2_q-flat2 33100: price or rent area differs/m,
    );
  });

  test('a prefix without a file fails', () => {
    const b = build();
    const rest = Object.fromEntries(Object.entries(b.series).filter(([p]) => p !== '22'));
    const problems = checkAreaSeries({
      codes: CODES,
      municipalityOf: MUNICIPALITIES,
      metrics: b.metrics,
      series: rest,
      read: readPublished(b.dist),
    });
    assert.deepEqual(problems, ['prefix 22: no area series file']);
  });
});
