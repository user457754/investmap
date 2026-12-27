// Smoke test of the whole layer pipeline with all eight layers, including osmium and GDAL, on a
// hand-made network of a few square kilometres (fixtures/smoke.opl): a main road, a side road, a
// private road, an island reached by a car ferry and one reached only by a foot ferry, shops
// that count, are left out, are mapped twice or are far from any road, and a kindergarten. The
// school register, PTV and the timetables are their recorded fixtures, never the network; one
// hand-made school, station, metro station, tram stop and bus stop on the main road give those
// layers a zone. Runs the pipeline twice and checks that both
// runs give byte-identical assets, that the bands do not overlap, that the rest of the fixture
// inside the Finland boundary is in the band beyond 10 km, the expected distances, and that the
// kindergarten is counted under the municipality of its postal code area.
//
// Usage: npm run etl:shops:smoke   (needs osmium-tool, GDAL and unzip; not part of npm run check)

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { dataSteps } from '../../src/core/distance-layers.ts';
import { readBus, type BusRead } from './bus.ts';
import type { ReferencePoint } from './check.ts';
import type { PtvDaycares } from './daycare-layer.ts';
import type { DaycarePoint } from './daycares.ts';
import {
  recordedPtvDaycares,
  recordedSchoolRegister,
  recordedStationCountries,
  writeTimetable,
} from './fixture-sources.ts';
import { layersReleaseTag, pointsAssetName, SUMMARY_ASSET, zonesAssetName } from './lock.ts';
import { municipalityLookup } from './municipality-lookup.ts';
import { runPipeline, type LayerSources, type PipelineResult } from './pipeline.ts';
import { runTool } from './polygons.ts';
import { readRail, type RailRead } from './rail.ts';
import { OUTSIDE_BAND } from './raster.ts';
import type {
  BusLayerSummary,
  DaycareLayerSummary,
  SchoolLayerSummary,
  TransitLayerSummary,
} from './summary.ts';
import { fromTm35 } from './tm35fin.ts';
import { joinTramReads, readTramFeed, TRAM_FEEDS, type TramRead } from './tram.ts';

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

/** A comprehensive and upper secondary school on the main road, in the register's form. */
const SMOKE_SCHOOL = {
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [X0 + 3000, Y0 + 30] },
  properties: {
    tunn: '99999',
    onimi: 'Savun yhtenäiskoulu',
    oltyp: '19',
    olo: '0',
    til_vuosi: 2025,
  },
};

/** One postal code area around the whole fixture, in municipality 592 (Petäjävesi). */
const SMOKE_AREA = (() => {
  const corner = (dx: number, dy: number) => fromTm35(X0 + dx, Y0 + dy);
  const ring = [
    corner(-3000, -4000),
    corner(9000, -4000),
    corner(9000, 4000),
    corner(-3000, 4000),
    corner(-3000, -4000),
  ];
  return {
    properties: { posti_alue: '41900' },
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
})();

/**
 * A PTV daycare on the main road, added to the recorded PTV read, whose own sample selects none
 * (its one daycare-like location serves only the pre-school year). It lies far from the
 * kindergarten, so the kindergarten is added.
 */
const SMOKE_DAYCARE: DaycarePoint = (() => {
  const [lon, lat] = fromTm35(X0 + 1500, Y0 + 30);
  return {
    id: 'smoke-ptv-1',
    name: 'Savun päiväkoti',
    lon,
    lat,
    municipality: '592',
    source: 'ptv',
  };
})();

async function ptvWithSmokeDaycare(): Promise<PtvDaycares> {
  const ptv = await recordedPtvDaycares();
  return {
    ...ptv,
    selection: { ...ptv.selection, points: [...ptv.selection.points, SMOKE_DAYCARE] },
  };
}

/** A recorded station's coordinates on the fixture's main road, as `lat,lon` for stops.txt. */
const onMainRoad = (dx: number): string => {
  const [lon, lat] = fromTm35(X0 + dx, Y0 + 30);
  return `${lat},${lon}`;
};

/** The recorded railway timetable with one more station, on the main road. */
async function smokeRail(dir: string, runDate: string): Promise<RailRead> {
  const zip = join(dir, 'rail.zip');
  writeTimetable(zip, 'rail', {
    'stops.txt': `SMK,Savun asema,,${onMainRoad(2000)},,1,,,\nSMK_1,Savun asema,,${onMainRoad(2010)},,0,SMK,,1\n`,
    'stop_times.txt': 'r1,09:30:00,09:30:00,SMK_1,1,0,0\n',
  });
  return readRail(zip, new Map([...recordedStationCountries(), ['SMK', 'FI']]), runDate);
}

/**
 * The recorded metro and tram timetables with one more metro station in Helsinki's and one more
 * tram stop in Tampere's, on the main road.
 */
async function smokeTram(dir: string, runDate: string): Promise<TramRead> {
  const reads: TramRead[] = [];
  for (const feed of TRAM_FEEDS) {
    const zip = join(dir, `${feed.source}.zip`);
    const extra = {
      hsl: {
        'stops.txt': `8888,,Savun metroasema,,${onMainRoad(3500)},B,,0, ,1, ,1,\n`,
        'stop_times.txt': 'm1,08:40:00,08:40:00,8888,6,,0,0\n',
      },
      tampere: {
        'stops.txt': `9999,9999,Savun pysäkki A,${onMainRoad(2500)},A,,837\n`,
        'stop_times.txt': 'a1,08:40:00,08:40:00,9999,3,,0,0\n',
      },
    };
    writeTimetable(zip, feed.source, extra[feed.source]);
    reads.push(await readTramFeed(feed, zip, runDate));
  }
  return joinTramReads(reads);
}

/** The recorded national timetable with one more bus stop, on the main road. */
async function smokeBus(dir: string, runDate: string): Promise<BusRead> {
  const zip = join(dir, 'bus.zip');
  writeTimetable(zip, 'bus', {
    'stops.txt': `FSR:Quay:999,999,Savuntie E,${onMainRoad(1000)},0,\n`,
    'stop_times.txt': 't2,12:50:00,12:50:00,FSR:Quay:999,4,0,0\n',
  });
  return readBus(zip, runDate);
}

const LAYER_IDS = ['shops', 'school', 'upper', 'daycare', 'rail', 'metro', 'tram', 'bus'];

function sources(): LayerSources {
  return {
    schoolRegister: () => Promise.resolve(recordedSchoolRegister([SMOKE_SCHOOL])),
    ptvDaycares: ptvWithSmokeDaycare,
    rail: smokeRail,
    tram: smokeTram,
    bus: smokeBus,
    municipalities: ['179', '592', '892'],
    municipalityOf: municipalityLookup([SMOKE_AREA], new Map([['41900', '592']])),
    now: () => new Date('2026-12-23T06:00:00Z'),
  };
}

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
    previous: undefined,
    sources: sources(),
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
      [...LAYER_IDS.flatMap((id) => [pointsAssetName(id), zonesAssetName(id)]), SUMMARY_ASSET],
    );
    assert.deepEqual(Object.keys(first.summary.layers), LAYER_IDS);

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

    // The schools: the register sample's operating ones of their types, and the smoke school.
    const school = first.summary.layers.school as SchoolLayerSummary;
    const upper = first.summary.layers.upper as SchoolLayerSummary;
    assert.deepEqual(
      first.layers.school.map((p) => p.code),
      ['03391', '08871', '08888', '99999'],
    );
    assert.deepEqual(
      first.layers.upper.map((p) => p.code),
      ['00827', '03391', '99999'],
    );
    assert.equal(school.year, 2025);
    assert.deepEqual(school.leftOutByStatus, { '1': 1, '2': 2 });
    // Only the smoke school is on the fixture's roads; the register sample lies elsewhere.
    assert.equal(school.unsnapped.length, 3);
    assert.equal(upper.unsnapped.length, 2);

    // The daycares: the recorded PTV daycares, and the kindergarten that no PTV daycare is near,
    // counted under the municipality of its postal code area.
    const daycare = first.summary.layers.daycare as DaycareLayerSummary;
    assert.deepEqual(first.layers.daycare.map((p) => p.sourceId).slice(-1), ['node/106']);
    assert.equal(daycare.bySource.osm, 1);
    assert.deepEqual(daycare.bySource, { ptv: 1, osm: 1 });
    assert.equal(daycare.ptv.preschoolOnly, 1);
    assert.equal(daycare.osmUnplaced, 0);
    assert.deepEqual(daycare.byMunicipality, [
      { code: '179', ptv: 0, osm: 0 },
      { code: '592', ptv: 1, osm: 1 },
      { code: '892', ptv: 0, osm: 0 },
    ]);
    assert.deepEqual(daycare.noPtv, ['179', '892']);
    assert.equal(first.summary.sources?.ptv.readDate, '2026-12-23');
    assert.equal(first.summary.sources?.schools.year, 2025);

    // The stations and stops: the recorded ones with regular service, and those on the main road.
    const rail = first.summary.layers.rail as TransitLayerSummary;
    const tram = first.summary.layers.tram as TransitLayerSummary;
    assert.deepEqual(
      first.layers.rail.map((p) => p.name),
      ['Savun asema', 'Tervajoki', 'Tampere'],
    );
    assert.deepEqual(
      first.layers.tram.map((p) => p.id),
      ['hsl:1010419', 'hsl:1999999', 'tampere:0950', 'tampere:9999'],
    );
    assert.deepEqual(
      first.layers.metro.map((p) => p.id),
      ['hsl:1000111', 'hsl:8888'],
    );
    const bus = first.summary.layers.bus as BusLayerSummary;
    assert.deepEqual(
      first.layers.bus.map((p) => p.name),
      ['Autiosillantie', 'Koulu', 'Koulu', 'Rinne MH', 'Savuntie', 'Matkakeskus'],
    );
    assert.deepEqual([bus.unsnapped.length, bus.rare, bus.abroad.length], [5, 1, 1]);
    // The fixture's road reaches about 7 km from the bus stop and the station.
    assert.deepEqual(bus.zones.bands, [0.25, 0.5, 1, 2, 3, 4, 5, 10, OUTSIDE_BAND]);
    assert.deepEqual(rail.zones.bands, [1, 2, 3, 4, 5, 10, OUTSIDE_BAND]);
    assert.equal(rail.unsnapped.length, 2);
    assert.equal(tram.unsnapped.length, 3);
    assert.deepEqual(rail.rare, [{ id: 'digitraffic:HMA', name: 'Hamina', days: 5 }]);
    assert.deepEqual(
      rail.abroad.map((p) => p.name),
      ['Haaparanta pohjoinen'],
    );
    assert.deepEqual(tram.counts, [
      { kind: 'raitiovaunupysäkki', source: 'hsl', count: 2 },
      { kind: 'raitiovaunupysäkki', source: 'tampere', count: 2 },
    ]);
    assert.equal(first.summary.sources?.transit.readDate, '2026-12-23');
    assert.deepEqual(
      first.summary.sources.transit.timetables.map((t) => t.lastDay),
      ['2027-12-31', '2027-02-20', '2027-02-21', '2027-06-30'],
    );

    // Every layer has points and zones; all but the railway stations have a 250 m band.
    for (const id of LAYER_IDS) {
      const entry = first.summary.layers[id];
      assert.ok(entry !== undefined && entry.total > 0, `${id}: no places`);
      assert.ok(entry.zones.features > 0, `${id}: no zones`);
      const points = readGeoJson(join(dir, 'a', 'out', pointsAssetName(id))).features;
      assert.equal(points.length, entry.total, id);
      assert.equal(entry.zones.bands[0], id === 'rail' ? 1 : 0.25, id);
    }

    // The only failed checks are the ones a tiny network must fail: counts, bands and ferries.
    assert.ok(
      first.problems.every((p) =>
        /(grocery shops|comprehensive schools|upper secondary schools|daycares|daycares from PTV|railway stations|metro stations|tram stops|bus stops); expected|bus stops in [A-Za-zä]+; expected|no zone for|car ferries; expected/.test(
          p,
        ),
      ),
      first.problems.join('\n'),
    );
    for (const r of first.references) {
      const ok =
        r.point.km === null ? r.km === null : r.km !== null && Math.abs(r.km - r.point.km) <= 0.06;
      assert.ok(ok, `${r.point.name}: ${r.km} km, expected ${r.point.km}`);
    }

    // The shops' bands from the shortest without gaps, the band beyond 10 km for the rest of the
    // fixture inside the Finland boundary, and no place in two bands.
    const bands = s.zones.bands.filter((b) => b !== OUTSIDE_BAND);
    assert.ok(bands.length >= 4, `bands ${bands.join(',')}`);
    assert.deepEqual(bands, dataSteps('shops').slice(0, bands.length));
    assert.ok(s.zones.bands.includes(OUTSIDE_BAND), 'no band beyond 10 km');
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
