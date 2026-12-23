// Smoke test of the whole layer pipeline with its shop layer, including osmium and GDAL, on a
// hand-made network of a few square kilometres (fixtures/smoke.opl): a main road, a side road, a
// private road, an island reached by a car ferry and one reached only by a foot ferry, and shops
// that count, are left out, are mapped twice or are far from any road. Runs the pipeline twice
// and checks that both runs give byte-identical assets, that the bands do not overlap, that the
// rest of the fixture inside the Finland boundary is in the band beyond 20 km, and the expected
// distances.
//
// Usage: npm run etl:shops:smoke   (needs osmium-tool and GDAL; not part of npm run check)

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import type { ReferencePoint } from './check.ts';
import { layersReleaseTag, pointsAssetName, SUMMARY_ASSET, zonesAssetName } from './lock.ts';
import { runPipeline, type PipelineResult } from './pipeline.ts';
import { runTool } from './polygons.ts';
import { HALF_BAND, OUTSIDE_BAND } from './raster.ts';
import { fromTm35 } from './tm35fin.ts';

// The fixture is laid out in metres from this ETRS-TM35FIN point.
const X0 = 400000;
const Y0 = 6900000;
const point = (name: string, dx: number, dy: number, km: number | null): ReferencePoint => {
  const [lon, lat] = fromTm35(X0 + dx, Y0 + dy);
  return { name, lon, lat, km };
};

const REFERENCES: ReferencePoint[] = [
  // From the S-market at the main road's west end: 40 m to the road, then 500 m along it.
  point('main road', 600, 0, 0.54),
  // Across the car ferry: K-Market Itä to the pier 280 m, the 1.5 km ferry, 1 km of island road.
  point('car ferry island', 7000, -1500, 2.78),
  // Reached only by a foot ferry: the island's road connects to no shop.
  point('foot ferry island', 800, -2000, null),
  // At the end of the private road: no public road within 500 m.
  point('private road end', 7000, 0, null),
];

type Ring = [number, number][];

function polygonsOf(geometry: { type: string; coordinates: unknown }): Ring[][] {
  if (geometry.type === 'Polygon') return [geometry.coordinates as Ring[]];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates as Ring[][];
  throw new Error(`unexpected zone geometry ${geometry.type}`);
}

/** Even-odd point in polygon over all rings, so holes are outside. */
function inside(rings: Ring[], x: number, y: number): boolean {
  let odd = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!;
      const [xj, yj] = ring[j]!;
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
    }
  }
  return odd;
}

function readGeoJson(path: string): {
  features: {
    properties: Record<string, unknown>;
    geometry: { type: string; coordinates: unknown };
  }[];
} {
  return JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as never;
}

async function once(pbf: string, dir: string): Promise<PipelineResult> {
  return runPipeline({
    pbf,
    sourceUrl: 'file://fixtures/smoke.opl',
    work: join(dir, 'work'),
    out: join(dir, 'out'),
    references: REFERENCES,
    previousCount: undefined,
    log: (line) => console.log(line),
  });
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'investmap-shops-smoke-'));
  try {
    const pbf = join(dir, 'smoke.osm.pbf');
    runTool(
      'osmium',
      ['cat', '-o', pbf, join(import.meta.dirname, 'fixtures', 'smoke.opl')],
      'osmium-tool (the osmium-tool package)',
    );
    const first = await once(pbf, join(dir, 'a'));
    const second = await once(pbf, join(dir, 'b'));

    // Byte-identical assets and the same content hash from two runs.
    assert.deepEqual(
      second.assets.map((a) => [a.name, a.sha256, a.bytes]),
      first.assets.map((a) => [a.name, a.sha256, a.bytes]),
    );
    assert.equal(second.contentSha256, first.contentSha256);
    const day = new Date('2026-12-23T00:00:00Z');
    assert.equal(
      layersReleaseTag(day, second.contentSha256),
      layersReleaseTag(day, first.contentSha256),
    );
    assert.deepEqual(
      first.assets.map((a) => a.name),
      [pointsAssetName('shops'), zonesAssetName('shops'), SUMMARY_ASSET],
    );

    // Shops: S-market, the village shop, K-Market (node and building counted once), Lidl (a
    // relation) and the island shop with no road; not the kiosk or the fuel station's shop.
    const s = first.summary.layers.shops;
    assert.equal(s.total, 5, JSON.stringify(first.shops));
    assert.deepEqual(s.byChain, { '(none)': 2, 'K-Market': 1, Lidl: 1, 'S-market': 1 });
    assert.equal(s.excluded.kiosk, 1);
    assert.equal(s.excluded.fuel, 1);
    assert.equal(s.duplicatesRemoved, 1);
    assert.deepEqual(
      s.unsnapped.map((u) => u.name),
      ['Saaren kauppa'],
    );
    // The kindergarten survives the filter and the clip, and is never counted as a shop.
    assert.deepEqual(
      first.kindergartens.map((k) => `${k.type}/${k.id} ${k.tags.name}`),
      ['node/106 Päiväkoti Tähti'],
    );
    assert.ok(!first.shops.some((shop) => shop.id === 106), 'the kindergarten became a shop');
    assert.equal(first.summary.network.ferries, 1);
    assert.equal(first.summary.network.footFerries, 1);
    assert.equal(first.summary.network.excludedRoads, 1);

    // The only failed checks are the ones a tiny network must fail: count, bands and ferries.
    assert.ok(
      first.problems.every((p) =>
        /grocery shops; expected|no zone for|car ferries; expected/.test(p),
      ),
      first.problems.join('\n'),
    );
    for (const r of first.references) {
      const ok =
        r.point.km === null ? r.km === null : r.km !== null && Math.abs(r.km - r.point.km) <= 0.06;
      assert.ok(ok, `${r.point.name}: ${r.km} km, expected ${r.point.km}`);
    }

    // Bands 0.5, then 1..N without gaps, the band beyond 20 km for the rest of the fixture
    // inside the Finland boundary, and no place in two bands.
    const bands = s.zones.bands.filter((b) => b !== OUTSIDE_BAND);
    assert.ok(bands.length >= 3, `bands ${bands.join(',')}`);
    assert.deepEqual(
      bands,
      bands.map((_, i) => (i === 0 ? HALF_BAND : i)),
    );
    assert.ok(s.zones.bands.includes(OUTSIDE_BAND), 'no band beyond 20 km');
    const zones = readGeoJson(join(dir, 'a', 'out', 'shops.zones.geojson.gz')).features.map(
      (f) => ({
        km: f.properties.km as number,
        polygons: polygonsOf(f.geometry),
      }),
    );
    let covered = 0;
    for (let dy = -2500; dy <= 2500; dy += 50) {
      for (let dx = -2000; dx <= 7500; dx += 50) {
        const [lon, lat] = fromTm35(X0 + dx + 25, Y0 + dy + 25);
        let hits = 0;
        for (const zone of zones)
          for (const rings of zone.polygons) if (inside(rings, lon, lat)) hits++;
        assert.ok(hits <= 1, `${hits} zone polygons overlap at ${dx},${dy}`);
        covered += hits;
      }
    }
    assert.ok(covered > 0);
    const shops = readGeoJson(join(dir, 'a', 'out', 'shops.points.geojson.gz')).features;
    assert.equal(shops.length, 5);
    console.log(
      `smoke test passed: ${first.assets.map((a) => `${a.name} ${a.bytes} bytes`).join(', ')}; bands ${bands.join(', ')}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
