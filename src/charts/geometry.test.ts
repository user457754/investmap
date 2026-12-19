import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  bars,
  breakX,
  dots,
  extent,
  layout,
  linePath,
  niceTicks,
  segments,
  yearTicks,
  type Point,
} from './geometry.ts';

const point = (year: number, value: number | null): Point => ({
  year,
  value,
  ok: value !== null,
});

describe('ticks', () => {
  test('nice steps cover the values', () => {
    assert.deepEqual(niceTicks(1980, 2410), [1800, 2000, 2200, 2400, 2600]);
    assert.deepEqual(niceTicks(0, 243), [0, 100, 200, 300]);
    assert.deepEqual(niceTicks(0.1, 0.9), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  });

  test('a single value gets ticks around it', () => {
    const ticks = niceTicks(2000, 2000);
    assert.ok((ticks[0] ?? Infinity) < 2000 && (ticks.at(-1) ?? 0) > 2000);
  });

  test('year labels thin out over long ranges', () => {
    assert.deepEqual(yearTicks(2019, 2023), [2019, 2020, 2021, 2022, 2023]);
    assert.deepEqual(yearTicks(2009, 2025), [2010, 2015, 2020, 2025]);
  });
});

describe('lines', () => {
  const gap = [
    point(2019, 2000),
    point(2020, 2100),
    point(2021, null),
    point(2022, 2200),
    point(2023, 2250),
  ];

  test('Gap in prices: a suppressed year splits the line into separate runs', () => {
    assert.deepEqual(
      segments(gap).map((run) => run.map((p) => p.year)),
      [
        [2019, 2020],
        [2022, 2023],
      ],
    );
  });

  test('no path segment spans the suppressed year', () => {
    const scale = layout(gap, 'line');
    const path = linePath(gap, scale);
    const subpaths = path.split('M').filter(Boolean);
    assert.equal(subpaths.length, 2);
    const x2020 = scale.x(2020);
    const x2022 = scale.x(2022);
    for (const sub of subpaths) {
      const xs = [...sub.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => Number(m[1]));
      assert.ok(xs.every((x) => x <= x2020 + 0.1) || xs.every((x) => x >= x2022 - 0.1), sub);
    }
  });

  test('a year alone between gaps is a dot, not a line', () => {
    const pts = [point(2019, 10), point(2020, null), point(2021, 12), point(2022, null)];
    const scale = layout(pts, 'line');
    assert.equal(linePath(pts, scale), '');
    assert.equal(dots(pts, scale).length, 2);
  });

  test('a suppressed state is not drawn even with a number', () => {
    const pts: Point[] = [point(2019, 10), { year: 2020, value: 11, ok: false }, point(2021, 12)];
    assert.equal(segments(pts).length, 2);
  });

  test('the y axis of a line covers the values and the x axis the years', () => {
    const scale = layout(gap, 'line');
    assert.ok(scale.y(2000) > scale.y(2250), 'higher values are higher up');
    assert.ok(scale.x(2019) < scale.x(2023));
    assert.deepEqual(scale.years, [2019, 2023]);
  });
});

describe('bars', () => {
  const sales = [
    point(2017, 170),
    point(2018, 164),
    point(2019, 243),
    point(2020, null),
    point(2021, 242),
  ];

  test('one bar per year with a value, from zero up', () => {
    const scale = layout(sales, 'bars');
    const out = bars(sales, scale);
    assert.deepEqual(
      out.map((b) => b.year),
      [2017, 2018, 2019, 2021],
    );
    const zero = scale.y(0);
    for (const b of out) assert.ok(Math.abs(b.y + b.height - zero) < 0.2);
    assert.equal(scale.ticks[0], 0);
  });

  test('Series break: the 2019 marker lies between 2018 and 2019', () => {
    const scale = layout(sales, 'bars');
    const x = breakX(2019, scale);
    assert.ok(x !== null && x > scale.x(2018) && x < scale.x(2019));
  });

  test('a break outside the years is not drawn', () => {
    const scale = layout(sales, 'bars');
    assert.equal(breakX(2017, scale), null);
    assert.equal(breakX(2030, scale), null);
    assert.equal(breakX(undefined, scale), null);
  });
});

describe('extent', () => {
  test('first and last years with a value and the value range', () => {
    assert.deepEqual(extent([point(2014, null), point(2015, 1980), point(2025, 2410)]), {
      from: 2015,
      to: 2025,
      low: 1980,
      high: 2410,
    });
    assert.equal(extent([point(2015, null)]), null);
  });
});
