import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import type { PipelineResult } from './pipeline.ts';
import { referenceLayer } from './check.ts';
import {
  GEOFABRIK_URL,
  layerCounts,
  olderMap,
  readPrevious,
  readReferences,
  releaseNotes,
  reportLines,
} from './run.ts';

const GEOFABRIK = { osm: '2026-12-18T21:21:19Z', url: GEOFABRIK_URL };

test('the release notes name the source the extract was read from', () => {
  const of = (url: string) => releaseNotes({ ...GEOFABRIK, url }, ['summary.json']);
  assert.match(
    of(GEOFABRIK_URL),
    /\(Geofabrik's Finland extract, OpenStreetMap data of 2026-12-18/,
  );
  const mirror = of('https://download.openstreetmap.fr/extracts/europe/finland.osm.pbf');
  assert.match(mirror, /\(OpenStreetMap France's Finland extract, OpenStreetMap data of/);
  assert.doesNotMatch(mirror, /Geofabrik/);
  assert.match(of('https://example.org/x.pbf'), /\(the extract https:\/\/example\.org\/x\.pbf,/);
});

test('OpenStreetMap data older than the locked release is told, the same or newer is not', () => {
  const locked = (osm?: string) => ({ tag: 'layers-2026-12-25-0123abcd', osm, layers: {} });
  const since = '2026-12-24T21:21:14Z';
  assert.deepEqual(olderMap('2026-12-19T02:30:46Z', locked(since)), {
    osm: '2026-12-19T02:30:46Z',
    since,
  });
  assert.equal(olderMap(since, locked(since)), undefined);
  assert.equal(olderMap('2026-12-25T21:21:14Z', locked(since)), undefined);
  assert.equal(olderMap(since, locked()), undefined);
  assert.equal(olderMap(since, undefined), undefined);
});

test('the release notes name the licence, the attribution, the timestamp and the files', () => {
  const notes = releaseNotes(GEOFABRIK, [
    'shops.points.geojson.gz',
    'shops.zones.geojson.gz',
    'summary.json',
  ]);
  assert.match(notes, /Open Database License 1\.0/);
  assert.match(notes, /© OpenStreetMap contributors/);
  assert.match(notes, /OpenStreetMap data of 2026-12-18T21:21:19Z/);
  assert.match(
    notes,
    /Files: shops\.points\.geojson\.gz, shops\.zones\.geojson\.gz, summary\.json\.$/,
  );
});

test('with the other sources, the notes credit each with its licence', () => {
  const notes = releaseNotes(GEOFABRIK, ['summary.json'], {
    schools: {
      name: 'Tilastokeskus, oppilaitosrekisteri',
      url: 'https://geo.stat.fi/x',
      year: 2025,
      read: 2501,
      licence: 'CC-BY-4.0',
    },
    ptv: {
      name: 'Suomi.fi-palvelutietovaranto',
      api: 'https://api.palvelutietovaranto.suomi.fi/api/v11',
      readDate: '2026-12-23',
      licence: 'CC0-1.0',
    },
    transit: {
      readDate: '2026-12-24',
      timetables: [
        { name: 'Fintraffic / digitraffic.fi', url: 'https://a.test/r.zip', lastDay: '2027-12-31' },
        { name: 'HSL', url: 'https://a.test/h.zip', lastDay: '2027-02-20' },
        { name: 'Tampereen kaupunki', url: 'https://a.test/t.zip', lastDay: '2027-02-21' },
        {
          name: "Fintraffic's national timetable",
          url: 'https://a.test/b.zip',
          lastDay: '2080-01-01',
        },
      ],
      licence: 'CC-BY-4.0',
    },
  });
  assert.match(
    notes,
    /timetables of Fintraffic \/ digitraffic\.fi \(.*\), HSL \(.*\), Tampereen kaupunki \(.*\), Fintraffic's national timetable \(.*\), read on 2026-12-24, licensed under CC BY 4\.0\./,
  );
  assert.match(
    notes,
    /Tilastokeskus' register of educational institutions \(statistics year 2025\), licensed under CC BY 4\.0/,
  );
  assert.match(
    notes,
    /Suomi\.fi-palvelutietovaranto \(read on 2026-12-23\), released there under CC0 1\.0/,
  );
  assert.match(notes, /Open Database License 1\.0/);
  assert.match(notes, /Files: summary\.json\.$/);
});

test('the report gives the count and its change, what was left out, unsnapped shops and references', () => {
  const result = {
    summary: {
      source: { url: 'u', bytes: 781257596, sha256: 'abc', md5: 'm', osm: '2026-12-18T21:21:19Z' },
      licence: 'ODbL-1.0',
      attribution: '© OpenStreetMap contributors',
      tools: { osmium: '1.18.0', gdal: '3.10.3' },
      network: {
        roads: 1,
        excludedRoads: 2,
        roadKm: 3,
        ferries: 93,
        footFerries: 5,
        ferryKm: 2503,
        missingRefs: 0,
      },
      grid: { cellMetres: 100, bufferMetres: 300 },
      layers: {
        shops: {
          label: 'Ruokakaupat',
          total: 2850,
          unsnapped: [{ type: 'node', id: 104, name: 'Saaren kauppa' }],
          zones: { bands: [0.5, 1, 2, 21], features: 10 },
          byKind: { supermarket: 1230, grocery: 11, convenience: 1609 },
          byChain: { '(none)': 500, 'K-Market': 720 },
          excluded: { closed: 3, fuel: 20, brand: 40, kiosk: 30 },
          duplicatesRemoved: 12,
        },
      },
    },
    references: [
      {
        point: { name: 'Inari', lon: 27, lat: 68.9, km: 0.4, shop: 'K-Market' },
        km: 0.5,
        shop: 'K-Market',
      },
    ],
  } as unknown as PipelineResult;
  const lines = reportLines(result, {
    tag: 'layers-2026-11-19-0123abcd',
    layers: { shops: 2838 },
  }).join('\n');
  assert.match(lines, /Grocery shops: 2850 \(\+12 since layers-2026-11-19-0123abcd\)\./);
  assert.match(
    lines,
    /left out: closed 3, fuel station 20, brand not a grocery chain 40, kiosk-like name 30/,
  );
  assert.match(lines, /node\/104 Saaren kauppa/);
  assert.match(lines, /Zones: bands 0\.5, 1, 2 km, and 21 beyond 10 km, 10 polygons\./);
  assert.match(lines, /- Inari: 0\.5 km \/ 0\.4 km, nearest shop K-Market/);
  assert.match(reportLines(result, undefined).join('\n'), /2850 \(first release\)/);
  assert.doesNotMatch(lines, /WARNING/);
  const newer = { tag: 'layers-2026-12-19-0123abcd', osm: '2026-12-19T21:21:19Z', layers: {} };
  assert.match(
    reportLines(result, newer).join('\n'),
    /WARNING: older than the data of layers-2026-12-19-0123abcd, which is of 2026-12-19T21:21:19Z\./,
  );
  assert.deepEqual(layerCounts(result, newer, new Map()).olderMap, {
    osm: '2026-12-18T21:21:19Z',
    since: '2026-12-19T21:21:19Z',
  });
  assert.doesNotMatch(lines, /Comprehensive schools|Daycares/);
});

test('the report gives the school and daycare layers with their changes and gaps', () => {
  const zones = { bands: [0.5, 1, 21], features: 3 };
  const result = {
    summary: {
      source: { url: 'u', bytes: 1, sha256: 'abc', md5: 'm', osm: '2026-12-18T21:21:19Z' },
      network: { roads: 1, excludedRoads: 0, roadKm: 1, ferries: 1, footFerries: 0, ferryKm: 1 },
      sources: { ptv: { readDate: '2026-12-23' } },
      layers: {
        shops: {
          total: 2850,
          unsnapped: [],
          zones,
          byKind: { supermarket: 1, grocery: 1, convenience: 1 },
          byChain: {},
          excluded: { closed: 0, fuel: 0, brand: 0, kiosk: 0 },
          duplicatesRemoved: 0,
        },
        school: {
          total: 1965,
          unsnapped: [{ type: 'school', id: '08888', name: 'Tusby träsk svenska skola' }],
          zones,
          year: 2025,
          byKind: { peruskoulu: 1900, 'perus- ja lukioasteen koulu': 65 },
          leftOutByStatus: { '1': 12, '2': 3 },
        },
        upper: { total: 373, unsnapped: [], zones, year: 2025, byKind: { lukio: 308 } },
        daycare: {
          total: 3200,
          unsnapped: [],
          zones,
          bySource: { ptv: 2900, osm: 300 },
          noPtv: ['035', '043'],
          osmUnplaced: 2,
          ptv: {
            listed: 37400,
            missing: 3,
            serviceLocations: 36000,
            byName: 560,
            byNameOnly: 480,
            notOpen: [{ id: 'b', name: 'Päiväkoti Crusell', opens: '2027-08-01' }],
            notDaycares: 33000,
            preschoolOnly: 150,
            offices: [{ id: 'a', name: 'Varhaiskasvatustoimisto' }],
            noAddress: [],
          },
          osm: { seen: 2600, closed: 4, duplicates: 2296, added: 300 },
        },
      },
    },
    references: [
      {
        point: { layer: 'school', name: 'Kuokkala', lon: 25.7, lat: 62.2, km: 1.1 },
        km: 1.2,
        shop: 'Kuokkalan koulu',
      },
    ],
  } as unknown as PipelineResult;
  const lines = reportLines(result, {
    tag: 'layers-2026-11-19-0123abcd',
    layers: { shops: 2838, school: 1970, daycare: 3100 },
  }).join('\n');
  assert.match(
    lines,
    /Comprehensive schools: 1965 \(-5 since layers-2026-11-19-0123abcd\), register year 2025\./,
  );
  assert.match(lines, /school\/08888 Tusby träsk svenska skola/);
  assert.match(lines, /Upper secondary schools: 373 \(first release\), register year 2025\./);
  assert.match(lines, /left out by status code: 1: 12, 2: 3/);
  assert.match(
    lines,
    /Daycares: 3200 \(\+100 since layers-2026-11-19-0123abcd\): 2900 from PTV \(read on 2026-12-23\), 300 OpenStreetMap kindergartens added\./,
  );
  assert.match(
    lines,
    /3 unreadable; 560 found by name and service class, 480 by name alone; left out:/,
  );
  assert.match(lines, /pre-school only 150, office 1, not open yet 1, no usable address 0/);
  assert.match(lines, /within 75 m of a PTV daycare 2296, without a municipality 2/);
  assert.match(lines, /municipalities with no PTV daycare: 2 \(035, 043\)/);
  assert.match(lines, /- Kuokkala: 1\.2 km \/ 1\.1 km, school, nearest Kuokkalan koulu/);
});

test('the report gives the stations and stops, what was left out and the timetables', () => {
  const zones = { bands: [0.5, 1, 21], features: 3 };
  const entry = { unsnapped: [], zones, rare: [], abroad: [] };
  const counts = [
    { kind: 'raitiovaunupysäkki', source: 'hsl', count: 178 },
    { kind: 'raitiovaunupysäkki', source: 'tampere', count: 33 },
  ];
  const cities = [{ code: '853', name: 'Turku', count: 800, minimum: 560 }];
  const result = {
    summary: {
      source: {},
      network: {},
      sources: {
        ptv: {},
        transit: { readDate: '2026-12-24', timetables: [{ name: 'HSL', lastDay: '2027-02-20' }] },
      },
      layers: {
        shops: { ...entry, total: 1, byKind: {}, byChain: {}, excluded: {} },
        rail: {
          ...entry,
          total: 195,
          counts: [{ kind: 'juna-asema', source: 'digitraffic', count: 195 }],
          rare: [{ id: 'digitraffic:HMA', name: 'Hamina', days: 5 }],
          abroad: [{ id: 'digitraffic:HPA', name: 'Haaparanta pohjoinen', days: 30 }],
        },
        metro: {
          ...entry,
          total: 30,
          counts: [{ kind: 'metroasema', source: 'hsl', count: 30 }],
        },
        tram: { ...entry, total: 211, counts },
        bus: {
          ...entry,
          total: 37_800,
          rare: 18_900,
          cities,
          abroad: [{ id: 'fintraffic:1', name: 'Kielikoulu Haaparanta', days: 12 }],
        },
      },
    },
    references: [],
  } as unknown as PipelineResult;
  const lines = reportLines(result, {
    tag: 'layers-2026-11-19-0123abcd',
    layers: { rail: 197 },
  }).join('\n');
  assert.match(lines, /Railway stations: 195 \(-2 since layers-2026-11-19-0123abcd\)\./);
  assert.match(lines, /fewer than 8 of 30 days: Hamina \(5\)\n- left out, outside Finland: Haa/);
  assert.match(lines, /Metro stations: 30 \(first release\)\./);
  assert.match(lines, /Tram stops: 211 \(first release\)\./);
  assert.match(lines, /raitiovaunupysäkki hsl 178, raitiovaunupysäkki tampere 33/);
  assert.match(lines, /Bus stops: 37800 \(first release\)\.\n- by city .*: Turku 800 \(560\)/);
  assert.match(
    lines,
    /of 30 days: 18900\n- left out, outside Finland: Kielikoulu Haaparanta \(12\)/,
  );
  assert.match(lines, /fewer than 8 of 30 days: none/);
  assert.match(lines, /Timetables read on 2026-12-24: HSL until 2027-02-20\./);
  const file = layerCounts(result, undefined, new Map());
  assert.deepEqual([file.tram, file.bus], [counts, cities]);
});

test('the result file counts each layer, its change and the municipalities PTV lacks, by name', () => {
  const place = { type: 'node', id: 1, name: null };
  const result = {
    summary: {
      source: GEOFABRIK,
      layers: {
        shops: { label: 'Ruokakaupat', total: 2850, unsnapped: [place] },
        daycare: {
          label: 'Päiväkodit',
          total: 7,
          unsnapped: [],
          bySource: { ptv: 4, osm: 3 },
          byMunicipality: [
            { code: '009', ptv: 0, osm: 3 },
            { code: '091', ptv: 4, osm: 0 },
          ],
          noPtv: ['009'],
        },
      },
    },
  } as unknown as PipelineResult;
  const names = new Map([['009', 'Alavieska']]);
  const previous = { tag: 'layers-2026-12-19-37fb5cd9', layers: { shops: 2860 } };
  assert.deepEqual(layerCounts(result, previous, names), {
    since: 'layers-2026-12-19-37fb5cd9',
    layers: [
      { id: 'shops', label: 'Ruokakaupat', total: 2850, change: -10, unsnapped: 1 },
      { id: 'daycare', label: 'Päiväkodit', total: 7, change: null, unsnapped: 0 },
    ],
    daycares: { ptv: 4, osm: 3, noPtv: [{ code: '009', name: 'Alavieska', osm: 3 }] },
  });
  assert.equal(layerCounts(result, undefined, names).since, null);
});

test('the previous counts come from the layer lock, when there is one', () => {
  const root = mkdtempSync(join(tmpdir(), 'layers-previous-'));
  try {
    mkdirSync(join(root, 'data'));
    assert.equal(readPrevious(root), undefined);
    const lock = {
      tag: 'layers-2026-12-23-ab12cd34',
      osm: 'x',
      layers: { shops: 2850 },
      contentSha256: 'c'.repeat(64),
      assets: ['shops.points.geojson.gz', 'shops.zones.geojson.gz', 'summary.json'].map((name) => ({
        name,
        url: `https://github.com/o/r/releases/download/t/${name}`,
        sha256: 'b'.repeat(64),
        bytes: 10,
      })),
    };
    writeFileSync(join(root, 'data', 'layers.lock.json'), JSON.stringify(lock));
    assert.deepEqual(readPrevious(root), lock);
    const mixed = { ...lock, layers: { shops: 2850, tram: 241 }, transitRead: '2026-12-24' };
    const [points, zones] = lock.assets;
    mixed.assets = [
      ...lock.assets,
      { ...points!, name: 'tram.points.geojson.gz' },
      { ...zones!, name: 'tram.zones.geojson.gz' },
    ];
    writeFileSync(join(root, 'data', 'layers.lock.json'), JSON.stringify(mixed));
    assert.deepEqual(readPrevious(root)?.layers, { shops: 2850 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the recorded reference points name known layers, three or more for each, within the bands', () => {
  const points = readReferences(join(import.meta.dirname, 'reference.json'));
  const layers = new Map<string, number>();
  for (const p of points) {
    const layer = referenceLayer(p);
    layers.set(layer, (layers.get(layer) ?? 0) + 1);
    assert.ok(p.km === null || (p.km >= 0 && p.km <= 20), `${p.name}: ${p.km} km`);
    assert.ok(
      p.lon > 19 && p.lon < 32 && p.lat > 59.5 && p.lat < 70.2,
      `${p.name}: outside Finland`,
    );
  }
  assert.deepEqual([...layers.keys()].sort(), [
    'bus',
    'daycare',
    'metro',
    'rail',
    'school',
    'shops',
    'tram',
    'upper',
  ]);
  for (const [layer, n] of layers) assert.ok(n >= 3, `${layer}: ${n} reference points`);
});
