import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fromTm35, toTm35 } from './tm35fin.ts';

const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const RAD = Math.PI / 180;

/** Meridian arc length from the equator to `lat`, by numerical integration (independent check). */
function meridianArc(lat: number): number {
  const steps = 200000;
  const h = (lat * RAD) / steps;
  let sum = 0;
  for (let i = 0; i <= steps; i++) {
    const phi = i * h;
    const m = (A * (1 - E2)) / (1 - E2 * Math.sin(phi) ** 2) ** 1.5;
    sum += (i === 0 || i === steps ? 1 : i % 2 === 1 ? 4 : 2) * m;
  }
  return (sum * h) / 3;
}

/** Snyder's transverse Mercator series (USGS Professional Paper 1395), an independent method. */
function snyder(lon: number, lat: number): [number, number] {
  const k0 = 0.9996;
  const ep2 = E2 / (1 - E2);
  const phi = lat * RAD;
  const n = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
  const t = Math.tan(phi) ** 2;
  const c = ep2 * Math.cos(phi) ** 2;
  const a = Math.cos(phi) * (lon - 27) * RAD;
  const m = meridianArc(lat);
  const x =
    k0 *
    n *
    (a + ((1 - t + c) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * ep2) * a ** 5) / 120);
  const y =
    k0 *
    (m +
      n *
        Math.tan(phi) *
        ((a * a) / 2 +
          ((5 - t + 9 * c + 4 * c * c) * a ** 4) / 24 +
          ((61 - 58 * t + t * t + 600 * c - 330 * ep2) * a ** 6) / 720));
  return [500000 + x, y];
}

test('on the central meridian the northing is the scaled meridian arc and the easting 500 km', () => {
  for (const lat of [59.8, 60, 63.5, 70.09]) {
    const [x, y] = toTm35(27, lat);
    assert.ok(Math.abs(x - 500000) < 1e-6, `easting at ${lat}`);
    assert.ok(Math.abs(y - 0.9996 * meridianArc(lat)) < 0.01, `northing at ${lat}: ${y}`);
  }
});

test('matches an independent series to under 1 cm across Finland', () => {
  // Within 1.5° of 27° E Snyder's series is good to well under a millimetre, so points in that
  // strip compare the two methods to 1 cm.
  for (const [lon, lat] of [
    [25.5, 60.2],
    [27, 65],
    [28.5, 68],
    [26.0, 62.4],
  ] as const) {
    const [x, y] = toTm35(lon, lat);
    const [sx, sy] = snyder(lon, lat);
    assert.ok(
      Math.abs(x - sx) < 0.01 && Math.abs(y - sy) < 0.01,
      `${lon},${lat}: ${x - sx}, ${y - sy}`,
    );
  }
});

test('the inverse returns the original point to under 1 cm everywhere in Finland', () => {
  for (const [lon, lat] of [
    [22.95, 59.82], // Hanko
    [24.94, 60.17], // Helsinki
    [19.94, 60.1], // Mariehamn
    [20.8, 69.05], // Kilpisjärvi
    [28.2, 70.08], // Nuorgam
    [31.1, 62.67], // Ilomantsi
  ] as const) {
    const [x, y] = toTm35(lon, lat);
    const [lon2, lat2] = fromTm35(x, y);
    const [x2, y2] = toTm35(lon2, lat2);
    assert.ok(Math.hypot(x2 - x, y2 - y) < 0.01, `${lon},${lat}`);
    assert.ok(Math.abs(lon2 - lon) < 1e-9 && Math.abs(lat2 - lat) < 1e-9, `${lon},${lat}`);
  }
});

test('Helsinki centre lands at its well-known TM35FIN position', () => {
  // About 385.6 km east and 6,672.1 km north, as shown on the National Land Survey's maps.
  const [x, y] = toTm35(24.9384, 60.1699);
  assert.equal(Math.round(x / 100), 3856);
  assert.equal(Math.round(y / 100), 66721);
});
