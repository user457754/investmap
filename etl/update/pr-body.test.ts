import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { BuildingsResultFile } from '../buildings/run.ts';
import type { LayersResultFile } from '../layers/run.ts';
import type { ResultFile } from '../normalise-data.ts';
import { BODY_LIMIT, prBody, prTitle } from './pr-body.ts';

const TAG = 'stats-2027-01-03-89abcdef';
const RUN = 'https://github.com/o/r/actions/runs/123';

function result(report: string): Extract<ResultFile, { status: 'released' }> {
  return {
    status: 'released',
    tag: TAG,
    releaseDir: `.cache/stats/${TAG}`,
    files: ['stats.89abcdef.json.gz', '13mu.px'],
    lockPath: 'data/stats.lock.json',
    title: 'Statistics 2027-01-03',
    notes: 'Statistics Finland tables 13mu, CC BY 4.0.',
    report,
  };
}

test('the title names the release tag', () => {
  assert.equal(prTitle(TAG), 'Update statistics to stats-2027-01-03-89abcdef');
});

test('a normal report: release link, run link, the whole report in a code block, a checklist', () => {
  const report =
    'Series: latest period\n  price_m2-flat2  2009–2026  2026: 460\n\n3 of 83 series changed';
  const body = prBody({ result: result(report), repo: 'o/r', runUrl: RUN });
  assert.ok(body.includes(`[${TAG}](https://github.com/o/r/releases/tag/${TAG})`));
  assert.ok(body.includes(`Run: ${RUN}`));
  assert.ok(body.includes('click **Approve and run workflows**'));
  assert.ok(body.includes(`\`\`\`\n${report}\n\`\`\`\n`));
  assert.match(body, /## Review\n\n- \[ \] /);
  assert.ok(!body.includes('shortened'));
});

test('a report with backticks cannot close the code block', () => {
  const body = prBody({ result: result('a ``` b'), repo: 'o/r', runUrl: RUN });
  assert.ok(body.includes('````\na ``` b\n````'));
});

test('Very long report: the body stays below the limit with a note pointing to the run', () => {
  const line = `  series_${'x'.repeat(60)}  2009–2026  2026: 1234`;
  const report = Array.from({ length: 5_000 }, () => line).join('\n');
  assert.ok(report.length > BODY_LIMIT);
  const body = prBody({ result: result(report), repo: 'o/r', runUrl: RUN });
  assert.ok(body.length < BODY_LIMIT, `${body.length}`);
  assert.match(
    body,
    /\[Report shortened: \d+ of 5000 lines shown\. The full report is in the artifact of https:\/\/github\.com\/o\/r\/actions\/runs\/123\]/,
  );
  // Cut at a line boundary, and the checklist is still there.
  assert.ok(body.includes(`${line}\n…\n[Report shortened`));
  assert.match(body, /## Review/);
});

type LayersReleased = Extract<LayersResultFile, { status: 'released' }>;
const LAYERS_TAG = 'layers-2027-01-03-0123abcd';

function layersResult(counts: Partial<LayersReleased['counts']> = {}): LayersReleased {
  return {
    status: 'released',
    tag: LAYERS_TAG,
    releaseDir: `.cache/shops/${LAYERS_TAG}`,
    files: ['shops.points.geojson.gz', 'shops.zones.geojson.gz', 'summary.json'],
    lockPath: 'data/layers.lock.json',
    title: 'Distance layers 2027-01-03',
    notes: 'ODbL',
    counts: {
      since: 'layers-2026-12-23-89abcdef',
      layers: [
        { id: 'shops', label: 'Ruokakaupat', total: 2850, change: 12, unsnapped: 3 },
        { id: 'school', label: 'Peruskoulut', total: 1960, change: -5, unsnapped: 1 },
        { id: 'upper', label: 'Lukiot', total: 373, change: 0, unsnapped: 0 },
        { id: 'daycare', label: 'Päiväkodit', total: 3237, change: null, unsnapped: 1 },
      ],
      daycares: {
        ptv: 1761,
        osm: 1476,
        noPtv: [
          { code: '009', name: 'Alavieska', osm: 3 },
          { code: '016', name: 'Asikkala', osm: 0 },
        ],
      },
      ...counts,
    },
    report: 'Grocery shops: 2850.\n  - node/104 Saaren kauppa',
  };
}

const layersBody = (result: LayersReleased) =>
  prBody({ kind: 'layers', result, repo: 'o/r', runUrl: RUN });

test('a layer update: its own title, the review steps first, then the release and the report', () => {
  const result = layersResult();
  const body = layersBody(result);
  assert.equal(
    prTitle(LAYERS_TAG, 'layers'),
    'Update distance layers to layers-2027-01-03-0123abcd',
  );
  assert.match(body, /^To review: click \*\*Approve and run workflows\*\*/);
  assert.ok(
    body.indexOf('- [ ] The count of each layer') <
      body.indexOf(`[${LAYERS_TAG}](https://github.com/o/r/releases/tag/${LAYERS_TAG})`),
  );
  assert.ok(body.includes('changes only `data/layers.lock.json`; the site'));
  assert.match(body, /Open Database License 1\.0.*CC BY 4\.0.*CC0 1\.0/);
  assert.ok(body.includes(`\`\`\`\n${result.report}\n\`\`\`\n`));
  assert.ok(!body.includes('statistics'));
});

test('a layer update with older OpenStreetMap data than the last release starts with a warning', () => {
  const olderMap = { osm: '2026-12-19T02:30:46Z', since: '2026-12-24T21:21:14Z' };
  assert.match(
    layersBody(layersResult({ olderMap })),
    /^> \*\*Warning:\*\* the OpenStreetMap data is of 2026-12-19T02:30:46Z, older than that of layers-2026-12-23-89abcdef, 2026-12-24T21:21:14Z\./,
  );
  assert.doesNotMatch(layersBody(layersResult()), /Warning/);
});

test('a layer update gives the count of each layer, its change and its places without a road', () => {
  const body = layersBody(layersResult());
  assert.ok(
    body.includes(
      [
        '| Layer | Places | Change since layers-2026-12-23-89abcdef | Without a road |',
        '| --- | ---: | ---: | ---: |',
        '| Ruokakaupat (`shops`) | 2850 | +12 | 3 |',
        '| Peruskoulut (`school`) | 1960 | −5 | 1 |',
        '| Lukiot (`upper`) | 373 | 0 | 0 |',
        '| Päiväkodit (`daycare`) | 3237 | new | 1 |',
        '',
      ].join('\n'),
    ),
  );
});

test('a layer update gives the daycares by source and names the municipalities PTV lacks', () => {
  const body = layersBody(layersResult());
  assert.ok(body.includes('By source: 1761 from PTV, 1476 added from OpenStreetMap.'));
  assert.ok(
    body.includes(
      'no PTV daycare: 2, 1 of them with none from OpenStreetMap either. ' +
        'Each with its number of OpenStreetMap daycares: Alavieska 3, Asikkala 0.',
    ),
  );
  const complete = layersBody(layersResult({ daycares: { ptv: 3000, osm: 10, noPtv: [] } }));
  assert.ok(complete.includes('Every municipality has a PTV daycare.'));
});

test('a layer update gives the tram stops by source and the bus stops by city, when it has them', () => {
  const body = layersBody(
    layersResult({
      tram: [
        { kind: 'raitiovaunupysäkki', source: 'hsl', count: 178 },
        { kind: 'raitiovaunupysäkki', source: 'tampere', count: 33 },
      ],
      bus: [
        { code: '853', name: 'Turku', count: 800, minimum: 560 },
        { code: '564', name: 'Oulu', count: 1200, minimum: 840 },
      ],
    }),
  );
  assert.ok(body.includes('By source: HSL 178, Tampere 33.'));
  assert.ok(body.includes('By city, with the fewest allowed: Turku 800 (560), Oulu 1200 (840).'));
  assert.match(
    body,
    /digitraffic\.fi, HSL and Tampereen kaupunki and from Fintraffic's national timetable \(CC BY 4\.0\)/,
  );
  assert.doesNotMatch(layersBody(layersResult()), /## (Tram|Bus) stops/);
});

test('a long layer report is shortened, and every municipality is still named', () => {
  const noPtv = Array.from({ length: 308 }, (_, i) => ({
    code: String(i),
    name: `Pitkänimikunta${i}`,
    osm: 1,
  }));
  const result = layersResult({ daycares: { ptv: 1, osm: 1, noPtv } });
  result.report = 'a report line\n'.repeat(10_000);
  const body = layersBody(result);
  assert.ok(body.length < BODY_LIMIT, `${body.length}`);
  assert.ok(body.includes('Pitkänimikunta307 1.') && body.includes('[Report shortened'));
});

test('a statistics result is not described as layers', () => {
  assert.throws(
    () => prBody({ kind: 'layers', result: result('r'), repo: 'o/r', runUrl: RUN }),
    /not a layer result file/,
  );
});

test('a building update: its own title, the review steps, a coverage table, then the report', () => {
  const result = JSON.parse(
    readFileSync(new URL('fixtures/buildings-result.json', import.meta.url), 'utf8'),
  ) as Extract<BuildingsResultFile, { status: 'released' }>;
  const { tag } = result;
  const body = prBody({ kind: 'buildings', result, repo: 'o/r', runUrl: RUN });
  assert.equal(prTitle(tag, 'buildings'), 'Update buildings to buildings-2027-01-04-0123abcd');
  assert.match(body, /^To review: click \*\*Approve and run workflows\*\*/);
  assert.ok(
    body.indexOf('- [ ] No series lost many areas') <
      body.indexOf(`[${tag}](https://github.com/o/r/releases/tag/${tag})`),
  );
  assert.ok(body.includes('`data/buildings.lock.json`'));
  assert.ok(
    body.includes('Rakennetun ympäristön tietojärjestelmä Ryhti / Lähde: Syke, under CC BY 4.0'),
  );
  assert.ok(body.includes('| `building_year_median` | 2026 | 2986 | +1 |'));
  assert.ok(body.includes('| `district_heating_share` | 2026 | 2965 | −2 |'));
  assert.ok(body.includes('| `dwellings_completed` | 2025 | 3004 | 0 |'));
  assert.ok(body.includes('Dwellings outside every postal code area: 0.10 %.'));
  assert.ok(body.indexOf('## Coverage') < body.indexOf('## Report'));
  assert.ok(body.includes(`\`\`\`\n${result.report}\n\`\`\`\n`));
  assert.ok(!body.includes('statistics') && !body.includes('layer'));
});

test('a first building release shows its series as new', () => {
  const result = JSON.parse(
    readFileSync(new URL('fixtures/buildings-result.json', import.meta.url), 'utf8'),
  ) as Extract<BuildingsResultFile, { status: 'released' }>;
  const first = { ...result, coverage: result.coverage.map((c) => ({ ...c, change: null })) };
  const body = prBody({ kind: 'buildings', result: first, repo: 'o/r', runUrl: RUN });
  assert.ok(body.includes('| `supply_share` | 2026 | 2986 | new |'));
});

test('the building body refuses a result file of another kind', () => {
  assert.throws(
    () => prBody({ kind: 'buildings', result: layersResult(), repo: 'o/r', runUrl: RUN }),
    /layers-2027-01-03-0123abcd: not a building result file/,
  );
});
