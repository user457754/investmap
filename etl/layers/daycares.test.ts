import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { fakeFetch } from '../test-fetch.ts';
import {
  channelName,
  DAYCARE_TERM,
  isDaycareService,
  openingDay,
  type PtvService,
  readServices,
  selectDaycares,
  serviceBatchUrl,
  trimService,
} from './daycares.ts';
import { type PtvChannel, trimChannel } from './ptv.ts';

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`fixtures/ptv/${name}.json`, import.meta.url), 'utf8'));

// The real services linked to the Vesanka channel: afternoon care, early childhood education at a
// daycare (with the term "päiväkotihoito") and the meal service shared by daycares and schools.
const SERVICES = new Map(
  (fixture('services') as unknown[]).map((item) => {
    const s = trimService(item);
    return [s.id, s] as const;
  }),
);
const DAYCARE = '69cd72de-f9cc-4cf7-9b4e-e51c4b2d9f5f';
// "Kunnallinen päiväkotihoito": ordinary daycare, not for the pre-school year only.
const ORDINARY = '8f841e0a-1c3b-4ba8-a86e-ec002699ce39';
const MEALS = 'c395191f-8f20-4cbb-be9b-143c48a7caee';

const CHANNELS = (fixture('channels') as unknown[]).flatMap((item) => trimChannel(item) ?? []);
const VESANKA = CHANNELS.find((c) => c.id === 'b513a58b-49e7-40f5-874f-d5ccc955b841')!;

const channel = (over: Partial<PtvChannel>): PtvChannel => ({
  id: 'c0000000-0000-4000-8000-000000000000',
  organizationId: null,
  names: [{ language: 'fi', value: 'Testin päiväkoti' }],
  displayTypes: {},
  descriptions: [],
  serviceIds: [ORDINARY],
  addresses: [],
  municipality: '179',
  ...over,
});

test('the daycare term is found by URI; P3.4 alone is not a daycare', () => {
  const daycare = SERVICES.get(DAYCARE)!;
  const meals = SERVICES.get(MEALS)!;
  assert.ok(daycare.terms.some((t) => t.uri === DAYCARE_TERM && t.label === 'päiväkotihoito'));
  assert.equal(isDaycareService(daycare), true);
  assert.ok(meals.classes.includes('P3.4'));
  assert.equal(isDaycareService(meals), false);
  // A relabelled term still matches by URI; a term without a URI matches by its label.
  const relabelled: PtvService = { ...daycare, terms: [{ uri: DAYCARE_TERM, label: 'muu' }] };
  assert.equal(isDaycareService(relabelled), true);
  const noUri: PtvService = { ...meals, terms: [{ uri: null, label: 'päiväkotihoito' }] };
  assert.equal(isDaycareService(noUri), true);
});

test('Vesanka: its only daycare service is for the pre-school year, so it is left out', () => {
  const selection = selectDaycares([VESANKA], SERVICES);
  assert.deepEqual(selection.points, []);
  assert.equal(selection.preschoolOnly, 1);
});

test('Vesanka: the point from the TM35FIN easting and northing', () => {
  const { points } = selectDaycares([{ ...VESANKA, serviceIds: [ORDINARY] }], SERVICES);
  assert.equal(points.length, 1);
  const [vesanka] = points;
  assert.equal(vesanka?.name, 'Vesangan päiväkotikoulu');
  assert.equal(vesanka?.municipality, '179');
  assert.equal(vesanka?.source, 'ptv');
  // longitude 425919.062 is the easting and latitude 6905009.209 the northing.
  assert.ok(Math.abs((vesanka?.lon ?? 0) - 25.572929) < 1e-6, String(vesanka?.lon));
  assert.ok(Math.abs((vesanka?.lat ?? 0) - 62.269403) < 1e-6, String(vesanka?.lat));
});

test('a location linked only to the meal service is left out', () => {
  const mealsOnly = {
    ...VESANKA,
    id: 'meals',
    names: [{ language: 'fi', value: 'Vesangan koulu' }],
    serviceIds: [MEALS],
  };
  const selection = selectDaycares([mealsOnly], SERVICES);
  assert.deepEqual(selection.points, []);
  assert.equal(selection.notDaycares, 1);
});

test('a daycare without a usable visiting address is reported, not placed', () => {
  const location = (state: string | null, easting: string | null) => ({
    type: 'Location',
    latitude: '6905009.209',
    longitude: easting,
    coordinateState: state,
    postalCode: '41940',
    municipality: '179',
  });
  const selection = selectDaycares(
    [
      channel({ id: 'a', addresses: [location('NotReceived', '425919.062')] }),
      channel({ id: 'b', addresses: [location('Ok', null)] }),
      channel({ id: 'c', addresses: [{ ...location('Ok', '425919.062'), type: 'Postal' }] }),
      channel({ id: 'd', addresses: [] }),
      channel({ id: 'e', addresses: [location('NotReceived', '1'), location('Ok', '425919.062')] }),
    ],
    SERVICES,
  );
  assert.deepEqual(
    selection.noAddress.map((n) => n.id),
    ['a', 'b', 'c', 'd'],
  );
  assert.equal(selection.noAddress[0]?.name, 'Testin päiväkoti');
  assert.deepEqual(
    selection.points.map((p) => p.id),
    ['e'],
  );
});

test('an address with coordinates outside Finland is not used', () => {
  const at = (latitude: string, longitude: string) => ({
    type: 'Location',
    latitude,
    longitude,
    coordinateState: 'Ok',
    postalCode: '41940',
    municipality: '179',
  });
  // A real mistake in PTV: a northing about 900 km too small, south of Lithuania.
  const abroad = at('6043000', '222500');
  const { points, noAddress } = selectDaycares(
    [
      channel({ id: 'a', addresses: [abroad] }),
      channel({ id: 'b', addresses: [abroad, at('6905009.209', '425919.062')] }),
    ],
    SERVICES,
  );
  assert.deepEqual(
    noAddress.map((n) => n.id),
    ['a'],
  );
  assert.deepEqual(
    points.map((p) => [p.id, Math.round(p.lat)]),
    [['b', 62]],
  );
});

test('names: Finnish, then Swedish, then English', () => {
  assert.equal(
    channelName([
      { language: 'en', value: 'Daycare' },
      { language: 'sv', value: 'Daghem' },
      { language: 'fi', value: 'Päiväkoti' },
    ]),
    'Päiväkoti',
  );
  assert.equal(
    channelName([
      { language: 'en', value: 'Daycare' },
      { language: 'sv', value: 'Daghem' },
    ]),
    'Daghem',
  );
  assert.equal(channelName([{ language: 'en', value: 'Daycare' }]), 'Daycare');
  assert.equal(channelName([]), '');
});

test('names: the type PTV shows is used, in whatever order the names come', () => {
  const main = { language: 'fi', type: 'Name', value: 'Varhaiskasvatushakemus' };
  const other = { language: 'fi', type: 'AlternativeName', value: 'Päiväkoti Koivuranta' };
  for (const names of [
    [main, other],
    [other, main],
  ]) {
    assert.equal(channelName(names, { fi: 'AlternativeName' }), 'Päiväkoti Koivuranta');
    assert.equal(channelName(names, { fi: 'Name' }), 'Varhaiskasvatushakemus');
    // Without a type for the language, the main name.
    assert.equal(channelName(names, { sv: 'AlternativeName' }), 'Varhaiskasvatushakemus');
  }
});

test('names: a type to show that no name has falls back to the main name', () => {
  const names = [
    { language: 'sv', type: 'Name', value: 'Kållby daghem' },
    { language: 'fi', type: 'Name', value: 'Kolpin päiväkoti' },
  ];
  assert.equal(channelName(names, { fi: 'AlternativeName', sv: 'Name' }), 'Kolpin päiväkoti');
});

test('names: two of one type and language give the same one in either order', () => {
  const a = { language: 'fi', value: 'Alku' };
  const b = { language: 'fi', value: 'Loppu' };
  assert.equal(channelName([a, b]), 'Alku');
  assert.equal(channelName([b, a]), 'Alku');
});

test('services not returned by the read are counted', () => {
  const school = CHANNELS.find((c) => c.id === 'e27f767a-3c62-4260-9463-84121bd6713a')!;
  const selection = selectDaycares([VESANKA, school], SERVICES);
  assert.equal(selection.unknownServices, 2);
  assert.equal(selection.notDaycares, 1);
});

test('services are read once each, 100 ids at a time, in id order', async () => {
  const pool = fixture('services') as { id: string }[];
  const { fetch, calls } = fakeFetch((call) => {
    const ids = new URL(call.url).searchParams.get('guids')?.split(',') ?? [];
    return Response.json(pool.filter((s) => ids.includes(s.id)));
  });
  const services = await readServices([VESANKA, VESANKA], {
    fetch,
    sleep: () => Promise.resolve(),
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, serviceBatchUrl([...VESANKA.serviceIds].sort()));
  assert.deepEqual([...services.keys()].sort(), [...VESANKA.serviceIds].sort());

  const many = channel({ serviceIds: Array.from({ length: 150 }, (_, i) => `s${i}`) });
  const split = fakeFetch(() => Response.json([]));
  await readServices([many], { fetch: split.fetch, sleep: () => Promise.resolve() });
  assert.deepEqual(
    split.calls.map((c) => new URL(c.url).searchParams.get('guids')?.split(',').length),
    [100, 50],
  );
});

test('a service answer that is not a list fails', async () => {
  const { fetch } = fakeFetch(() => Response.json({ hello: 'world' }));
  await assert.rejects(
    readServices([VESANKA], { fetch, sleep: () => Promise.resolve() }),
    /service batch from .*: not a list/,
  );
});

test('a point placed by its keeper (EnteredByUser) is used like a found one', () => {
  const placed = channel({
    id: 'u',
    addresses: [
      {
        type: 'Location',
        latitude: '6902048',
        longitude: '434970',
        coordinateState: 'EnteredByUser',
        postalCode: '40100',
        municipality: '179',
      },
    ],
  });
  const { points, noAddress } = selectDaycares([placed], SERVICES);
  assert.deepEqual(noAddress, []);
  assert.equal(points.length, 1);
  // 434970 E, 6902048 N is central Jyväskylä.
  assert.ok(Math.abs((points[0]?.lon ?? 0) - 25.748) < 0.001, String(points[0]?.lon));
  assert.ok(Math.abs((points[0]?.lat ?? 0) - 62.2446) < 0.001, String(points[0]?.lat));
});

// Two pre-school services with the daycare term, as PTV names them.
const daycareService = SERVICES.get(DAYCARE)!;
const PRESCHOOL = 'p0000000-0000-4000-8000-000000000001';
const PRESCHOOL_DAYCARE = 'p0000000-0000-4000-8000-000000000002';
const WITH_PRESCHOOL = new Map([
  ...SERVICES,
  [PRESCHOOL, { ...daycareService, id: PRESCHOOL, names: [{ language: 'fi', value: 'Esikoulu' }] }],
  [
    PRESCHOOL_DAYCARE,
    {
      ...daycareService,
      id: PRESCHOOL_DAYCARE,
      names: [{ language: 'fi', value: 'Varhaiskasvatus esiopetusikäisille päiväkodissa' }],
    },
  ],
]);
const VESANKA_POINT = VESANKA.addresses;

test('a school with only pre-school services is not a daycare; a daycare with one is', () => {
  const school = channel({
    id: 's',
    names: [{ language: 'fi', value: 'Katajan koulu' }],
    serviceIds: [PRESCHOOL],
    addresses: VESANKA_POINT,
  });
  const preschoolUnit = channel({
    id: 't',
    names: [{ language: 'fi', value: 'Kirkkokedon esiopetuspäiväkoti' }],
    serviceIds: [PRESCHOOL_DAYCARE],
    addresses: VESANKA_POINT,
  });
  const daycare = channel({
    id: 'v',
    names: [{ language: 'fi', value: 'Hulmin päiväkoti ja esiopetusyksikkö' }],
    serviceIds: [PRESCHOOL_DAYCARE, ORDINARY],
    addresses: VESANKA_POINT,
  });
  const selection = selectDaycares([school, preschoolUnit, daycare], WITH_PRESCHOOL);
  assert.deepEqual(
    selection.points.map((p) => p.name),
    ['Hulmin päiväkoti ja esiopetusyksikkö'],
  );
  assert.equal(selection.preschoolOnly, 2);
});

test('early childhood education offices are left out by name, daycares in such buildings are not', () => {
  const named = (id: string, name: string) =>
    channel({ id, names: [{ language: 'fi', value: name }], addresses: VESANKA_POINT });
  const selection = selectDaycares(
    [
      named('o1', 'Varhaiskasvatustoimisto'),
      named('o2', 'Forssan kaupungintalo'),
      named('o3', 'Kuusamon kaupungin päivähoitotoimisto'),
      named('o4', 'Kunnantalon päiväkoti'),
      named('o5', 'Daghemmet Stadshuset'),
    ],
    SERVICES,
  );
  assert.deepEqual(
    selection.offices.map((o) => o.name),
    ['Varhaiskasvatustoimisto', 'Forssan kaupungintalo', 'Kuusamon kaupungin päivähoitotoimisto'],
  );
  assert.deepEqual(
    selection.points.map((p) => p.name),
    ['Kunnantalon päiväkoti', 'Daghemmet Stadshuset'],
  );
});

test('service desks and administrations are left out by name, daycares named alike are not', () => {
  const named = (id: string, name: string) =>
    channel({ id, names: [{ language: 'fi', value: name }], addresses: VESANKA_POINT });
  const desks = [
    'Varhaiskasvatuksen palveluohjaus',
    'Varhaiskasvatuksen asiakaspalvelu',
    'Isojoen asiointipiste',
    'Varhaiskasvatuspalveluiden asiointi',
    'Esiopetuksen palvelupiste',
    'Varhaiskasvatuksen hallinto',
    'Varhaiskasvatuksen palvelupäälliköt',
    'Varhaiskasvatuspalvelut',
    'Sivistyskeskus',
    'Sivistysosasto / Varhaiskasvatus',
  ];
  const daycares = [
    'Sivistyskeskuksen päiväkoti',
    'Päiväkoti Leppis, varhaiskasvatuspalvelut',
    'Tesoman avoin varhaiskasvatus',
    'Soljan lastentalo',
  ];
  const selection = selectDaycares(
    [...desks, ...daycares].map((name, i) => named(`o${10 + i}`, name)),
    SERVICES,
  );
  assert.deepEqual(
    selection.offices.map((o) => o.name),
    desks,
  );
  assert.deepEqual(
    selection.points.map((p) => p.name),
    daycares,
  );
});

test('an office is left out by any of its names, unless one of them names a daycare', () => {
  const two = (id: string, shown: string, other: string) =>
    channel({
      id,
      names: [
        { language: 'fi', value: shown, type: 'Name' },
        { language: 'fi', value: other, type: 'AlternativeName' },
      ],
      displayTypes: { fi: 'Name' },
      addresses: VESANKA_POINT,
    });
  const selection = selectDaycares(
    [
      two('o1', 'Kiteen kaupungin asiointipiste', 'Kiteen kaupungintalon asiointipiste'),
      two('o2', 'Varhaiskasvatustoimisto', 'Keskustan päiväkoti'),
      two('o3', 'Leppis', 'Kunnantalon päiväkoti'),
    ],
    SERVICES,
  );
  assert.deepEqual(
    selection.offices.map((o) => o.id),
    ['o1', 'o2'],
  );
  assert.deepEqual(
    selection.points.map((p) => p.name),
    ['Leppis'],
  );
});

// Espoo's daycare services carry the class P3.4 but never the daycare term.
const AREA_DAYCARES = 'n0000000-0000-4000-8000-000000000001';
const PRIVATE_SUPPORT = 'n0000000-0000-4000-8000-000000000002';
const untermed = (id: string, name: string, classes: string[]): [string, PtvService] => [
  id,
  { id, names: [{ language: 'fi', value: name }], terms: [], classes },
];
const WITH_UNTERMED = new Map<string, PtvService>([
  ...WITH_PRESCHOOL,
  untermed(AREA_DAYCARES, 'Leppävaaran päiväkodit', ['P6.1', 'P3.4']),
  untermed(PRIVATE_SUPPORT, 'Esiopetuksen opiskeluhuollon palvelut', ['P5.1']),
]);

test('without the term, a name with an early childhood education service is a daycare', () => {
  const at = (id: string, names: [string, string][], serviceIds: string[]) =>
    channel({
      id,
      names: names.map(([language, value]) => ({ language, value })),
      serviceIds,
      addresses: VESANKA_POINT,
    });
  const selection = selectDaycares(
    [
      at('a', [['fi', 'Jupperin päiväkoti']], [AREA_DAYCARES]),
      at('b', [['sv', 'Alberga daghem och förskola']], [AREA_DAYCARES]),
      at('c', [['fi', 'Testin päiväkoti']], [AREA_DAYCARES, ORDINARY]),
      // Such a service, but not named a daycare.
      at('e', [['fi', 'Jupperin koulu']], [AREA_DAYCARES]),
      // Kitchens, playgrounds and open daycares.
      at('g', [['fi', 'Veikkolan päiväkoti, keittiö']], [AREA_DAYCARES]),
      at('h', [['fi', 'Ylikylän avoin päiväkoti']], [AREA_DAYCARES]),
      at('i', [['fi', 'Päiväkoti Touhulan leikkikenttä']], [AREA_DAYCARES]),
      at('j', [['sv', 'Öppna daghemmet']], [AREA_DAYCARES]),
    ],
    WITH_UNTERMED,
  );
  assert.deepEqual(
    selection.points.map((p) => p.id),
    ['a', 'b', 'c'],
  );
  assert.equal(selection.byName, 2);
  assert.equal(selection.byNameOnly, 0);
  assert.equal(selection.preschoolOnly, 0);
  assert.equal(selection.notDaycares, 5);
});

/** A visiting address `east` metres east of Vesanka's point. */
const pointAt = (east: number) => [
  {
    type: 'Location',
    latitude: '6905009.209',
    longitude: String(425919.062 + east),
    coordinateState: 'Ok',
    postalCode: '41940',
    municipality: '179',
  },
];
const named = (id: string, name: string, over: Partial<PtvChannel> = {}) =>
  channel({
    id,
    names: [{ language: 'fi', value: name }],
    serviceIds: [],
    addresses: pointAt(1000 * (id.charCodeAt(0) - 96)),
    ...over,
  });

test('without any daycare service, the name alone is enough', () => {
  const selection = selectDaycares(
    [
      named('a', 'Päiväkoti Kalasatama'),
      named('b', 'Daghemmet Landbo', { serviceIds: [PRESCHOOL] }),
      named('c', 'Pilke Liikuntapäiväkoti Laajalahti', { serviceIds: [PRIVATE_SUPPORT] }),
      named('d', 'Mattbergets daghem och förskola'),
      named('e', 'Venheen päiväkoti ja esiopetus'),
      named('f', 'Peruskoulu ja kirkonkylän päiväkoti'),
    ],
    WITH_UNTERMED,
  );
  assert.equal(selection.points.map((p) => p.id).join(''), 'abcdef');
  assert.equal(selection.byNameOnly, 6);
  assert.equal(selection.byName, 0);
});

test('the name alone is not enough when it names something else at a daycare', () => {
  const others = [
    'Esiopetuksen opiskeluhuolto, Kilon päiväkoti',
    'Päiväkoti Jätkäsaari / Liikuntasali',
    'Westendin päiväkoti / Lähiliikuntapaikka',
    'Päiväkoti Ruuti / Hiekkakenttä',
    'Kirjastoauton pysäkki: Kuus daghem',
    'Päiväkoti Asteri, esiopetusryhmät',
    'Tolpanniemen esiopetuspäiväkoti',
    'Savulahden päiväkotikoulu',
    'Veikkolan päiväkoti, keittiö',
    'Kuokkalan koulu',
  ];
  const channels = others.map((name, k) => named(String.fromCharCode(97 + k), name));
  const selection = selectDaycares(channels, WITH_UNTERMED);
  assert.deepEqual(selection.points, []);
  assert.equal(selection.notDaycares, others.length);
  // With a daycare service, such a name does not matter.
  const backed = named('a', 'Savulahden päiväkotikoulu', { serviceIds: [ORDINARY] });
  assert.equal(selectDaycares([backed], SERVICES).points.length, 1);
});

test('a place found by its name alone is left out until it opens', () => {
  const crusell = named('a', 'Päiväkoti Crusell', {
    descriptions: ['Päiväkoti Crusell avataan elokuussa 2027.'],
  });
  const before = selectDaycares([crusell], SERVICES, '2027-07-31');
  assert.deepEqual(before.points, []);
  assert.deepEqual(before.notOpen, [{ id: 'a', name: 'Päiväkoti Crusell', opens: '2027-08-01' }]);
  assert.equal(selectDaycares([crusell], SERVICES, '2027-08-01').points.length, 1);
});

test('the opening day of a description', () => {
  assert.equal(openingDay('Kruununhaka on 1.1.2027 avautuva päiväkoti.'), '2027-01-01');
  assert.equal(openingDay('Päiväkoti avautuu Pasilaan 15.8.2027.'), '2027-08-15');
  assert.equal(openingDay('Unikko aukeaa Lystimäkeen elokuussa 2023.'), '2023-08-01');
  assert.equal(openingDay('Ovet avataan klo 7.30. Perustettu 1.8.2005.'), undefined);
  assert.equal(openingDay('Päiväkodissa on 90 lasta.'), undefined);
});

test('a name alone within 75 m of a daycare with a service is the same place', () => {
  const selection = selectDaycares(
    [
      named('a', 'Pilke Laajalahti', { serviceIds: [ORDINARY], addresses: pointAt(0) }),
      named('b', 'Pilke päiväkoti Laajalahti', { addresses: pointAt(74) }),
      named('c', 'Päiväkoti Polku', { addresses: pointAt(76) }),
    ],
    SERVICES,
  );
  assert.equal(selection.points.map((p) => p.id).join(''), 'ac');
  assert.equal(selection.byNameOnly, 1);
});
