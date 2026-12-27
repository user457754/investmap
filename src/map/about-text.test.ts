import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import { parseSources } from '../core/sources.ts';
import { t } from '../i18n/index.ts';
import {
  KUNTA_ABOUT,
  LIMITATIONS,
  buildingsAbout,
  dateLines,
  finnishDate,
  placesAbout,
  transitAbout,
  shopAbout,
  sourceName,
  sourceRows,
} from './about-text.ts';

const FILE = parseSources({
  release: { tag: 'stats-2026-12-17-f0dbe04d', date: '2026-12-17' },
  sources: [
    {
      id: '13mu',
      kind: 'table',
      updated: '2026-07-01T17:44:10',
      fetchedAt: '2026-12-13T20:29:48.796Z',
    },
    {
      id: '12ey',
      kind: 'table',
      updated: '2026-11-03T14:49:44',
      fetchedAt: '2026-12-13T20:29:49.624Z',
    },
    { id: 'alue_43_20260625', kind: 'classification', fetchedAt: '2026-12-16T17:28:26.195Z' },
  ],
});

describe('about view texts', () => {
  test('dates are in Finnish format', () => {
    assert.equal(finnishDate('2026-07-01T17:44:10'), '1.7.2026');
    assert.equal(finnishDate('2026-12-17'), '17.12.2026');
  });

  test('Update dates: the release date and the newest table update', () => {
    assert.deepEqual(dateLines(FILE), [
      'Aineisto päivitetty sivustolle: 17.12.2026',
      'Tilastokeskus päivitti viimeksi: 3.11.2026',
    ]);
  });

  test('a table row has its name, id and update date; a classification its name and id', () => {
    assert.deepEqual(sourceRows(FILE), [
      {
        name: 'Osakeasuntojen hinnat postinumeroalueittain, vuosittain',
        detail: 'taulukko 13mu, päivitetty 1.7.2026',
      },
      {
        name: 'Asukkaat ikäryhmittäin postinumeroalueittain (Paavo)',
        detail: 'taulukko 12ey, päivitetty 3.11.2026',
      },
      {
        name: 'Osakeasuntojen hinta-alueet ja niiden postinumerot',
        detail: 'luokitus alue_43_20260625',
      },
    ]);
  });

  test('a source without a name shows its id', () => {
    const file = { ...FILE, sources: [{ id: '99zz', kind: 'table' as const, fetchedAt: '2026' }] };
    assert.equal(sourceRows(file)[0]?.name, '99zz');
  });

  test('a hatched area is explained as not published, not as no sales', () => {
    const text = t('about.limit.suppressed.text');
    assert.match(text, /Vinoviivoitettu alue/);
    assert.match(text, /ei tarkoita, että alueella ei olisi tehty kauppoja/);
    assert.equal(LIMITATIONS.length, 8);
  });
});

describe('source names', () => {
  test('Unnamed source: every source of data/stats.lock.json has a Finnish name', () => {
    const path = join(import.meta.dirname, '..', '..', 'data', 'stats.lock.json');
    const lock = JSON.parse(readFileSync(path, 'utf8')) as { sources: { table: string }[] };
    assert.ok(lock.sources.length > 0);
    const unnamed = lock.sources.map((s) => s.table).filter((id) => sourceName(id) === undefined);
    assert.deepEqual(unnamed, [], `sources without a name in fi.ts: ${unnamed.join(', ')}`);
  });
});

describe('shop data in the about view', () => {
  const about = shopAbout({
    tag: 'layers-2026-12-19-193c281a',
    osm: '2026-12-18T21:21:19Z',
    count: 2824,
    url: 'https://github.com/o/r/releases/tag/layers-2026-12-19-193c281a',
  });

  test('Shop data listed: the source, the extract date, the count and the licence', () => {
    assert.deepEqual(about.sources, [
      'Ruokakauppojen sijainnit ja tiet: OpenStreetMap, Suomen-aineisto 18.12.2026. Kauppoja on 2824.',
      '© OpenStreetMap contributors, lisenssi ODbL 1.0.',
    ]);
    assert.deepEqual(about.release, {
      text: 'Kauppa-aineiston julkaisu layers-2026-12-19-193c281a',
      url: 'https://github.com/o/r/releases/tag/layers-2026-12-19-193c281a',
    });
  });

  test('the limitations name roads, ferries, land near roads, Finland only and OSM gaps', () => {
    assert.equal(about.limitations.length, 5);
    for (const [i, word] of [
      'yleisiä teitä',
      'Lautat',
      '300 metrin',
      'vain Suomessa',
      'puuttua',
    ].entries()) {
      assert.match(about.limitations[i] ?? '', new RegExp(word));
    }
  });
});

describe('building data in the about view', () => {
  const about = buildingsAbout({
    tag: 'buildings-2026-12-23-45cab80c',
    date: '2026-12-05',
    url: 'https://github.com/o/r/releases/tag/buildings-2026-12-23-45cab80c',
  });

  test('Building data listed: Ryhti, its publisher, the package date, the licence and the release', () => {
    assert.match(about.source, /Ryhti, Suomen ympäristökeskus \(Syke\), aineisto 5\.12\.2026/);
    assert.match(about.licence, /Suomen ympäristökeskus, lisenssi CC BY 4\.0/);
    assert.deepEqual(about.release, {
      text: 'Rakennusaineiston julkaisu buildings-2026-12-23-45cab80c',
      url: 'https://github.com/o/r/releases/tag/buildings-2026-12-23-45cab80c',
    });
  });

  test('the counts name the building types, row houses, location and the snapshot date', () => {
    const words = [/vain pientalot ja kerrostalot.*rivitalo/, /sijaitsee kartalla/, /5\.12\.2026/];
    assert.equal(about.counts.length, words.length);
    words.forEach((word, i) => assert.match(about.counts[i] ?? '', word));
  });

  test("the gaps name unknown values, both permit limits and the register's quality", () => {
    const words = [/valmistumisvuosi tai lämmitystapa/, /24 kuukauden/, /5 vuoden/, /kunnittain/];
    assert.equal(about.limitations.length, words.length);
    words.forEach((word, i) => assert.match(about.limitations[i] ?? '', word));
  });
});

describe('schools and daycares in the about view', () => {
  const release = {
    tag: 'layers-2026-12-23-396c3536',
    osm: '2026-12-22T21:21:12Z',
    url: 'https://github.com/o/r/releases/tag/layers-2026-12-23-396c3536',
  };
  const schools = { year: 2025, school: 1965, upper: 373 };
  const daycares = { read: '2026-12-23', count: 3441 };

  test('Sources listed: the register, PTV and OpenStreetMap with dates, counts and licences', () => {
    const about = placesAbout({ ...release, schools, daycares });
    assert.deepEqual(about.sources, [
      'Koulut: Tilastokeskus, oppilaitosrekisteri 2025, CC BY 4.0. Peruskouluja on 1965 ja lukioita 373; koulu, jossa on molemmat, on mukana kummassakin.',
      'Päiväkodit: Suomi.fi-palvelutietovaranto, luettu 23.12.2026, CC0, ja OpenStreetMap 22.12.2026. Päiväkoteja on 3441.',
      'Tiet: OpenStreetMap 22.12.2026. © OpenStreetMap contributors, lisenssi ODbL 1.0.',
    ]);
    assert.deepEqual(about.release, {
      text: 'Etäisyysaineiston julkaisu layers-2026-12-23-396c3536',
      url: release.url,
    });
  });

  test('Limitations shown: no special schools, coverage by municipality, distances by car road', () => {
    const { limitations } = placesAbout({ ...release, schools, daycares });
    assert.equal(limitations.length, 3);
    assert.match(limitations[0] ?? '', /toiminnassa olevat.*eivät erityiskoulut/);
    assert.match(
      limitations[1] ?? '',
      /riippuu kunnasta.*yksityisiä päiväkoteja voi puuttua.*OpenStreetMapista/,
    );
    assert.match(
      limitations[2] ?? '',
      /autolla ajettavia.*ruokakauppoihin.*100 metrin.*suuntaa antava/,
    );
  });

  test('a release without daycares says nothing of them', () => {
    const about = placesAbout({ ...release, schools });
    assert.doesNotMatch([...about.sources, ...about.limitations].join(' '), /[Pp]äiväko/);
  });
});

describe('stations and stops in the about view', () => {
  const transit = {
    tag: 'layers-2027-01-03-396c3536',
    osm: '2027-01-02T21:21:12Z',
    url: 'https://github.com/o/r/releases/tag/layers-2027-01-03-396c3536',
    read: '2027-01-03',
    rail: 195,
    metro: 30,
    tram: 211,
    bus: 37792,
  };

  test('Sources listed: every timetable source with the read date, the counts and the licence', () => {
    const about = transitAbout(transit);
    const words = [
      /Fintraffic \/ digitraffic\.fi, lisenssi CC 4\.0 BY.*luettu 3\.1\.2027.*on 195\./,
      /^Metroasemat: © HSL.*CC BY 4\.0.*luettu 3\.1\.2027.*on 30\./,
      /© HSL ja Tampereen kaupunki.*CC BY 4\.0.*luettu 3\.1\.2027.*on 211\./,
      /^Bussipysäkit: Fintraffic.*CC BY 4\.0.*luettu 3\.1\.2027.*on 37\s?792,/,
      /OpenStreetMap 2\.1\.2027.*ODbL 1\.0/,
    ];
    assert.equal(about.sources.length, words.length);
    words.forEach((word, i) => assert.match(about.sources[i] ?? '', word));
    assert.deepEqual(
      about.links?.map((l) => l.url),
      ['https://www.digitraffic.fi/', 'https://creativecommons.org/licenses/by/4.0/deed.fi'],
    );
    assert.equal(about.release.url, transit.url);
  });

  test('Limitations shown: regular service, few buses, what is left out, changes, cities and roads', () => {
    const { limitations } = transitAbout(transit);
    const words = [
      /vähintään 8 päivänä.*30 päivästä/,
      /muutama bussi päivässä/,
      /Koulubussit ja kutsuohjattu.*puuttua/,
      /kuukausittaisen/,
      /Metroasemat ovat Helsingin seudulta.*Tampereelta/,
      /kävelyreitti.*100 metrin.*lyhimmillä etäisyyksillä se on suuntaa antava/,
    ];
    assert.equal(limitations.length, words.length);
    words.forEach((word, i) => assert.match(limitations[i] ?? '', word));
  });

  test('a release with stations only says nothing of the metro and trams', () => {
    const { tag, osm, url, read, rail } = transit;
    const about = transitAbout({ tag, osm, url, read, rail });
    assert.doesNotMatch(
      [...about.sources, ...about.limitations].join(' '),
      /[Mm]etroas|HSL|[Bb]ussi/,
    );
    assert.equal(about.limitations.length, 3);
  });
});

describe('municipality data in the about view', () => {
  test('Municipality tables listed: the price, income, crime, key figure and projection tables by name', () => {
    assert.deepEqual(['13mx', '14ww', '13ex', '142h', '14wx'].map(sourceName), [
      'Osakeasuntojen hinnat kunnittain, vuosittain',
      'Tulotaso ja tuloerot alueittain',
      'Tietoon tulleet rikokset tekokunnan mukaan',
      'Kuntien avainluvut',
      'Väestöennuste: väestö iän ja sukupuolen mukaan alueittain',
    ]);
  });

  test('Origin and counting explained: shapes, figures, crimes, rates and Espoo-Kauniainen', () => {
    const texts = KUNTA_ABOUT.map((id) => t(id));
    assert.equal(texts.length, 6);
    assert.match(texts[0] ?? '', /koottu postinumeroalueista/);
    assert.match(texts[1] ?? '', /ei ole laskettu postinumeroalueiden luvuista/);
    assert.match(texts[2] ?? '', /kunnassa, jossa rikos tapahtui/);
    assert.match(texts[3] ?? '', /vain rikoslain rikokset, ei rikkomuksia/);
    assert.match(texts[4] ?? '', /1\u00a0000 asukasta kohden.*saman vuoden/);
    assert.match(texts[5] ?? '', /Espoon ja Kauniaisten.*yhtenä lukuna/);
  });
});
