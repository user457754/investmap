// ETRS-TM35FIN (EPSG:3067): Finland's metric map projection, a transverse Mercator on the GRS80
// ellipsoid with central meridian 27° E, scale 0.9996 and false easting 500,000 m. Forward and
// inverse use Krüger's series to the eighth order in n, accurate to well under a millimetre over
// Finland.

const A = 6378137;
const F = 1 / 298.257222101;
const K0 = 0.9996;
const LON0 = (27 * Math.PI) / 180;
const E0 = 500000;

const N = F / (2 - F);
const N2 = N * N;
const N3 = N2 * N;
const N4 = N3 * N;
const AA = (A / (1 + N)) * (1 + N2 / 4 + N4 / 64);
const E = Math.sqrt(F * (2 - F));

const ALPHA = [
  N / 2 - (2 / 3) * N2 + (5 / 16) * N3 + (41 / 180) * N4,
  (13 / 48) * N2 - (3 / 5) * N3 + (557 / 1440) * N4,
  (61 / 240) * N3 - (103 / 140) * N4,
  (49561 / 161280) * N4,
];
const BETA = [
  N / 2 - (2 / 3) * N2 + (37 / 96) * N3 - (1 / 360) * N4,
  (1 / 48) * N2 + (1 / 15) * N3 - (437 / 1440) * N4,
  (17 / 480) * N3 - (37 / 840) * N4,
  (4397 / 161280) * N4,
];

const RAD = Math.PI / 180;

/** WGS84/ETRS89 longitude and latitude in degrees to TM35FIN easting and northing in metres. */
export function toTm35(lon: number, lat: number): [number, number] {
  const phi = lat * RAD;
  const lambda = lon * RAD - LON0;
  const sinPhi = Math.sin(phi);
  // Conformal latitude.
  const t = Math.sinh(Math.atanh(sinPhi) - E * Math.atanh(E * sinPhi));
  const xi = Math.atan2(t, Math.cos(lambda));
  const eta = Math.atanh(Math.sin(lambda) / Math.sqrt(1 + t * t));
  let x = xi;
  let y = eta;
  for (let j = 1; j <= 4; j++) {
    const a = ALPHA[j - 1]!;
    x += a * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    y += a * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  return [E0 + K0 * AA * y, K0 * AA * x];
}

/** TM35FIN easting and northing in metres to longitude and latitude in degrees. */
export function fromTm35(easting: number, northing: number): [number, number] {
  const xi = northing / (K0 * AA);
  const eta = (easting - E0) / (K0 * AA);
  let x = xi;
  let y = eta;
  for (let j = 1; j <= 4; j++) {
    const b = BETA[j - 1]!;
    x -= b * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    y -= b * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const lambda = Math.atan2(Math.sinh(y), Math.cos(x));
  // Conformal latitude back to geodetic latitude by Newton iteration on tan(phi).
  const tau0 = Math.sin(x) / Math.sqrt(Math.sinh(y) ** 2 + Math.cos(x) ** 2);
  let tau = tau0;
  for (let i = 0; i < 6; i++) {
    const s = Math.sqrt(1 + tau * tau);
    const sigma = Math.sinh(E * Math.atanh((E * tau) / s));
    const tauP = tau * Math.sqrt(1 + sigma * sigma) - sigma * s;
    const dTau =
      ((tau0 - tauP) / Math.sqrt(1 + tauP * tauP)) *
      ((1 + (1 - E * E) * tau * tau) / ((1 - E * E) * s));
    tau += dTau;
    if (Math.abs(dTau) < 1e-14) break;
  }
  return [(lambda + LON0) / RAD, Math.atan(tau) / RAD];
}
