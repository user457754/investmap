// Browser tests of the school, daycare, station and stop layers, against the built site. Each layer's test is
// skipped when the site was built from a release without that layer; without its data the layer
// is not in the menu, which a test of its own checks. Every request to another host is aborted.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import {
  addCondition,
  card,
  cards,
  cardToggle,
  hash,
  idle as waitForIdle,
  layerIds,
  open,
  openCard,
  openControls,
  PNO,
  removeButton,
  SLOW,
} from './controls.ts';

/** Kuokkala in Jyväskylä, with schools and daycares in view. */
const KUOKKALA = `${PNO}&map=13/62.2187/25.7174`;
/** Kuokkala has no upper secondary school in view; the centre of Jyväskylä has several. */
const CENTRE = `${PNO}&map=13/62.2461/25.7264`;

/** Central Helsinki, with places of all four kinds of public transport in view. */
const HELSINKI = `${PNO}&map=13/60.1750/24.9410`;

const LAYERS = [
  {
    id: 'school',
    view: KUOKKALA,
    name: 'Peruskoulut',
    km: 3,
    line: 'Peruskoulu alle 3 km tietä pitkin',
    list: /^Näkyvät peruskoulut \(\d+\)$/,
    kind: /peruskoulu|perus- ja lukioasteen koulu/,
    source: /Tilastokeskus$/,
  },
  {
    id: 'upper',
    view: CENTRE,
    name: 'Lukiot',
    km: 10,
    line: 'Lukio alle 10 km tietä pitkin',
    list: /^Näkyvät lukiot \(\d+\)$/,
    kind: /lukio|perus- ja lukioasteen koulu/,
    source: /Tilastokeskus$/,
  },
  {
    id: 'daycare',
    view: KUOKKALA,
    name: 'Päiväkodit',
    km: 3,
    line: 'Päiväkoti alle 3 km tietä pitkin',
    list: /^Näkyvät päiväkodit \(\d+\)$/,
    kind: /päiväkoti/,
    source: /(Suomi\.fi-palvelutietovaranto|© OpenStreetMap contributors)$/,
  },
  {
    id: 'rail',
    view: HELSINKI,
    name: 'Juna-asemat',
    km: 5,
    line: 'Juna-asema alle 5 km tietä pitkin',
    list: /^Näkyvät juna-asemat \(\d+\)$/,
    kind: /^juna-asema$/,
    source: /Fintraffic \/ digitraffic\.fi$/,
  },
  {
    id: 'metro',
    view: HELSINKI,
    name: 'Metroasemat',
    km: 1,
    line: 'Metroasema alle 1 km tietä pitkin',
    list: /^Näkyvät metroasemat \(\d+\)$/,
    kind: /^metroasema$/,
    source: /^HSL$/,
  },
  {
    id: 'tram',
    view: HELSINKI,
    name: 'Raitiovaunupysäkit',
    km: 1,
    line: 'Raitiovaunupysäkki alle 1 km tietä pitkin',
    list: /^Näkyvät raitiovaunupysäkit \(\d+\)$/,
    kind: /^raitiovaunupysäkki$/,
    source: /^HSL$/,
  },
  {
    id: 'bus',
    view: HELSINKI,
    name: 'Bussipysäkit',
    km: 0.5,
    line: 'Bussipysäkki alle 500 m tietä pitkin',
    list: /^Näkyvät bussipysäkit \(\d+\)$/,
    kind: /^bussipysäkki$/,
    source: /^Fintraffic$/,
  },
] as const;

/** The entries of the menu's public transport heading, in order. */
const TRANSIT = LAYERS.filter(({ id }) => ['rail', 'metro', 'tram', 'bus'].includes(id));

interface PlaceMap {
  getFilter(id: string): unknown;
  project(lngLat: [number, number]): { x: number; y: number };
  queryRenderedFeatures(options: { layers: string[] }): {
    properties: Record<string, unknown>;
    geometry: { coordinates: [number, number] };
  }[];
}

type E2eWindow = { __investmap?: { map: PlaceMap } };

/** Opens the page and collects the requests for the distance layers' tiles. */
async function openMap(page: Page, link: string) {
  const { errors, requests } = await open(page, link);
  return { errors, tiles: () => requests.filter((path) => path.startsWith('/k/')) };
}

/** The menu's entries, by their heading or all of them. */
const entries = (page: Page, heading?: string) =>
  page.locator(`#cond-add ${heading ? `optgroup[label="${heading}"] ` : ''}option`);

async function builtLayers(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/data-manifest.json');
  return (await response.json()) as Record<string, unknown>;
}

/** The page point of the drawn dot nearest the map's centre, and its place's name. */
const nearestDot = (page: Page, layer: string) =>
  page.evaluate((id) => {
    const map = (window as unknown as E2eWindow).__investmap?.map;
    const box = document.querySelector('#map canvas')?.getBoundingClientRect();
    if (!map || !box) return null;
    const dots = map.queryRenderedFeatures({ layers: [id] }).map((f) => {
      const p = map.project(f.geometry.coordinates);
      const d = (p.x - box.width / 2) ** 2 + (p.y - box.height / 2) ** 2;
      return { x: p.x + box.left, y: p.y + box.top, name: String(f.properties['name']), d };
    });
    return dots.sort((a, b) => a.d - b.d)[0] ?? null;
  }, layer);

test.describe('layers of places', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });

  for (const layer of LAYERS) {
    test(`${layer.name}: on with its default distance, dots and list, a dot's details, and off`, async ({
      page,
    }) => {
      test.skip(!(layer.id in (await builtLayers(page))), 'the release has no such layer');
      // The first draw of a layer takes over 5 s on a slow machine.
      test.setTimeout(60_000);
      const session = await openMap(page, layer.view);
      await expect(cards(page)).toHaveCount(0);
      expect(session.tiles()).toEqual([]);

      await expect(entries(page).filter({ hasText: layer.name })).toHaveCount(1);
      await addCondition(page, layer.id);
      await expect(page.locator(`#${layer.id}-km-out`)).toHaveText(
        layer.km < 1 ? `${layer.km * 1000} m` : `${layer.km} km`,
      );
      await expect(cardToggle(page, layer.id)).toHaveText(layer.line);
      await expect(page.locator('#legend-heading')).toHaveText(
        'Neliöhinta, kerrostalokaksiot, 2025',
      );
      const filter = await page.evaluate(
        (id) => (window as unknown as E2eWindow).__investmap?.map.getFilter(id),
        `${layer.id}-cover`,
      );
      expect(filter).toEqual(['>', ['get', 'km'], layer.km]);
      expect(session.tiles().length).toBeGreaterThan(0);
      await expect(cards(page)).toHaveCount(1);

      await waitForIdle(page);
      const summary = page.locator(`#${layer.id}-list summary`);
      await expect(summary).toHaveText(layer.list);
      await summary.click();
      await expect(page.locator(`#${layer.id}-list li button`).first()).toBeVisible();

      const dot = await nearestDot(page, `${layer.id}-dot`);
      expect(dot).not.toBeNull();
      if (!dot) return;
      await page.mouse.click(dot.x, dot.y);
      const popup = page.locator('.place-popup:visible');
      await expect(popup.locator('strong')).toHaveText(dot.name);
      await expect(popup.locator('span')).toHaveText(layer.kind);
      await expect(popup.locator('small')).toHaveText(layer.source);
      await expect(page.locator('#area-panel')).toBeHidden();

      await removeButton(page, layer.id).click();
      await expect(cards(page)).toHaveCount(0);
      await expect(popup).toHaveCount(0);
      const ids = await layerIds(page);
      expect(ids.filter((id) => id.startsWith(`${layer.id}-`))).toEqual([]);
      expect(session.errors).toEqual([]);
    });
  }

  test('Overlap: two layers at once, each fades the map and has its own list, without axe violations', async ({
    page,
  }) => {
    test.skip(!('daycare' in (await builtLayers(page))), 'the release has no daycares');
    // Two layers are drawn, and the page is scanned.
    test.setTimeout(90_000);
    const session = await openMap(page, KUOKKALA);
    await addCondition(page, 'daycare');
    await addCondition(page, 'shops');
    // Shops come first whichever was added first; opening one closed the other.
    await expect(cards(page)).toHaveText([/^Ruokakauppa/, /^Päiväkoti/]);
    await expect(cardToggle(page, 'daycare')).toHaveAttribute('aria-expanded', 'false');
    await openCard(page, 'daycare');
    await page.locator('#daycare-km').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(cardToggle(page, 'daycare')).toHaveText('Päiväkoti alle 2 km tietä pitkin');
    await expect(cardToggle(page, 'shops')).toHaveText('Ruokakauppa alle 5 km tietä pitkin');
    const ids = await layerIds(page);
    expect(ids).toContain('shops-cover');
    expect(ids).toContain('daycare-cover');
    // Without a statistic condition no number of areas is shown.
    await expect(page.locator('#cond-count')).toBeEmpty();

    // A place of the other layer replaces the open popup.
    const popup = page.locator('.place-popup:visible');
    for (const [id, kind] of [
      ['daycare', 'päiväkoti'],
      ['shops', ''],
    ] as const) {
      await openCard(page, id);
      await waitForIdle(page);
      await page.locator(`#${id}-list summary`).focus();
      await page.keyboard.press('Enter');
      const places = page.locator(`#${id}-list li button`);
      await expect(places.first()).toBeVisible({ timeout: 20_000 });
      expect(await places.count()).toBeLessThanOrEqual(50);
      await places.first().press('Enter');
      await expect(popup).toHaveCount(1);
      await expect(popup).toHaveAttribute('aria-labelledby', `${id}-popup-name`);
      if (kind) await expect(popup.locator('span')).toHaveText(kind);
    }
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    await removeButton(page, 'shops').click();
    await expect(cards(page)).toHaveCount(1);
    expect(await layerIds(page)).toContain('daycare-cover');
    expect(session.errors).toEqual([]);
  });

  test('Data with the shared distances: eight in every layer, and six for railway stations', async ({
    page,
  }) => {
    const built = await builtLayers(page);
    const ids = ['shops', 'school', 'upper', 'daycare', 'rail', 'metro', 'tram', 'bus'];
    test.skip(!ids.every((id) => id in built), 'the release lacks a layer');
    test.setTimeout(120_000);
    // The distances such a release has, whichever release the site was built with.
    await page.route('**/data-manifest.json', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, object>;
      for (const id of ids)
        Object.assign(json[id]!, { minKm: id === 'rail' ? 1 : 0.25, maxKm: 10 });
      await route.fulfill({ response, json });
    });
    // The distances are the same everywhere, and this map in Lapland is quick to draw.
    await openMap(page, `${PNO}&map=12/68.4000/27.4000`);
    const kilometres = ['1 km', '2 km', '3 km', '4 km', '5 km', '10 km'];
    for (const id of ids) {
      await addCondition(page, id);
      // Every position of the slider in one go: as separate key presses this takes minutes.
      const offered = await page.locator(`#${id}-km`).evaluate((slider: HTMLInputElement) => {
        const texts: (string | null | undefined)[] = [];
        for (let at = Number(slider.min); at <= Number(slider.max); at++) {
          slider.value = String(at);
          slider.dispatchEvent(new Event('input', { bubbles: true }));
          texts.push(document.getElementById(`${slider.id}-out`)?.textContent);
        }
        return texts;
      });
      expect(offered, id).toEqual(id === 'rail' ? kilometres : ['250 m', '500 m', ...kilometres]);
      await removeButton(page, id).click();
    }
  });

  test('Public transport: a heading of its own, four layers at once, without axe violations', async ({
    page,
  }) => {
    const built = await builtLayers(page);
    test.skip(!TRANSIT.every(({ id }) => id in built), 'the release lacks a kind of transport');
    test.setTimeout(120_000);
    const session = await openMap(page, HELSINKI);
    await expect(entries(page, 'Julkinen liikenne')).toHaveText(TRANSIT.map(({ name }) => name));
    for (const { id, line } of TRANSIT) {
      await addCondition(page, id);
      await expect(cardToggle(page, id)).toHaveText(line);
      await expect(entries(page).and(page.locator(`[value="${id}"]`))).toBeDisabled();
    }
    await page.locator('#bus-km').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#bus-km-out')).toHaveText('250 m');
    await expect(cardToggle(page, 'bus')).toHaveText('Bussipysäkki alle 250 m tietä pitkin');
    const credits = page.locator('.maplibregl-ctrl-attrib');
    for (const credit of [
      'Juna-asemat: Fintraffic / digitraffic.fi, CC BY 4.0',
      'Metroasemat: HSL, CC BY 4.0',
      'Raitiovaunupysäkit: HSL, Tampereen kaupunki, CC BY 4.0',
      'Bussipysäkit: Fintraffic, CC BY 4.0',
      'OpenStreetMap contributors',
    ]) {
      await expect(credits).toContainText(credit);
    }
    for (const { id } of TRANSIT) {
      await openCard(page, id);
      await page.locator(`#${id}-list summary`).focus();
      await page.keyboard.press('Enter');
      const places = page.locator(`#${id}-list li button`);
      await expect(places.first()).toBeVisible({ timeout: 20_000 });
      expect(await places.count()).toBeLessThanOrEqual(50);
    }
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    // Stations start at 1 km, whatever the data has.
    await openCard(page, 'rail');
    await page.locator('#rail-km').focus();
    await page.keyboard.press('Home');
    await expect(page.locator('#rail-km-out')).toHaveText('1 km');
    expect(session.errors).toEqual([]);
  });

  test('Metro within 1 km and a bus stop within 250 m, from a link', async ({ page }) => {
    const built = await builtLayers(page);
    test.skip(!('metro' in built && 'bus' in built), 'the release has no metro or bus stops');
    test.setTimeout(90_000);
    const session = await openMap(page, HELSINKI.replace('&map', '&metro=1&bus=0.25&map'));
    await expect(cardToggle(page, 'metro')).toHaveText('Metroasema alle 1 km tietä pitkin', SLOW);
    await expect(cardToggle(page, 'bus')).toHaveText('Bussipysäkki alle 250 m tietä pitkin');
    await expect.poll(() => layerIds(page), SLOW).toContain('metro-cover');
    await expect.poll(() => layerIds(page), SLOW).toContain('bus-cover');
    await expect.poll(() => hash(page)).toMatch(/&metro=1&bus=0\.25&map=/);
    expect(session.errors).toEqual([]);
  });

  test('Bus stops: a hint instead of the list when zoomed out, and the list closer in', async ({
    page,
  }) => {
    test.skip(!('bus' in (await builtLayers(page))), 'the release has no bus stops');
    test.setTimeout(60_000);
    const session = await openMap(page, `${PNO}&bus=0.5&map=10.5/60.1750/24.9410`);
    await openCard(page, 'bus');
    const list = page.locator('#bus-list');
    await expect(list).toContainText('Lähennä nähdäksesi bussipysäkit', { timeout: 30_000 });
    await expect(list.locator('li')).toHaveCount(0);
    await page.locator('#map canvas').press('+');
    await expect(list.locator('summary')).toHaveText(/^Näkyvät bussipysäkit \(\d+\)$/, {
      timeout: 20_000,
    });
    await list.locator('summary').click();
    await expect(list.locator('li button').first()).toBeVisible();
    await expect(list).not.toContainText('Lähennä nähdäksesi');
    expect(session.errors).toEqual([]);
  });

  test('Public transport heading: the kinds the build has, and no heading without any', async ({
    page,
  }) => {
    const built = await builtLayers(page);
    test.skip(!('rail' in built), 'the release has no public transport');
    let left: readonly string[] = ['rail'];
    await page.route('**/data-manifest.json', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      for (const { id } of TRANSIT) if (!left.includes(id)) delete json[id];
      await route.fulfill({ response, json });
    });
    let session = await openMap(page, HELSINKI);
    await expect(entries(page, 'Julkinen liikenne')).toHaveText(['Juna-asemat']);
    await addCondition(page, 'rail');
    expect(session.errors).toEqual([]);

    left = [];
    await page.goto('about:blank');
    session = await openMap(page, HELSINKI);
    await expect(page.locator('#cond-add optgroup[label="Julkinen liikenne"]')).toHaveCount(0);
    await expect(entries(page, 'Palvelut').first()).toHaveText('Ruokakaupat');
    expect(session.errors).toEqual([]);
  });

  test('Link: school and daycare open at their distances, and a bad value is dropped', async ({
    page,
  }) => {
    test.skip(!('school' in (await builtLayers(page))), 'the release has no schools');
    test.setTimeout(60_000);
    const session = await openMap(
      page,
      `${KUOKKALA.replace('&map', '&shops=5&school=2&upper=0&map')}`,
    );
    await expect(cards(page)).toHaveCount(2);
    await expect(card(page, 'school')).toContainText('alle 2 km', SLOW);
    await expect(card(page, 'shops')).toContainText('alle 5 km');
    await expect
      .poll(() => hash(page))
      .toMatch(/^#v=3&lvl=pno&c=price_m2\.flat2&shops=5&school=2&map=/);
    expect(session.errors).toEqual([]);
  });

  test('Every layer on: the credits take several lines beside the panel, and stay in sight', async ({
    page,
  }) => {
    test.skip(!('daycare' in (await builtLayers(page))), 'the release has no daycares');
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1000, height: 800 });
    const layers = '&shops=5&school=3&upper=10&daycare=3&map';
    await openMap(page, KUOKKALA.replace('&map', layers));
    const credits = page.locator('.maplibregl-ctrl-attrib');
    await expect(credits).toContainText('Koulut: Tilastokeskus', { timeout: 30_000 });
    await expect(credits).toContainText('Suomi.fi-palvelutietovaranto', { timeout: 30_000 });
    const box = await credits.boundingBox();
    const panel = await page.locator('#panel').boundingBox();
    expect(box?.x ?? 0).toBeGreaterThanOrEqual((panel?.x ?? 0) + (panel?.width ?? 999) - 1);
    expect((box?.y ?? 0) + (box?.height ?? 999)).toBeLessThanOrEqual(801);
    expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(1001);
  });

  test('Build without a layer: it is not in the menu and the others work', async ({ page }) => {
    await page.route('**/data-manifest.json', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...json, daycare: undefined } });
    });
    const session = await openMap(page, KUOKKALA);
    await expect(entries(page).filter({ hasText: 'Päiväkodit' })).toHaveCount(0);
    await addCondition(page, 'shops');
    expect(await layerIds(page)).toContain('shops-cover');
    expect(session.errors).toEqual([]);
  });
});

test.describe('public transport on a phone', () => {
  test('A stop layer is added from the open controls, and nothing is wider than the screen', async ({
    page,
  }) => {
    const built = await builtLayers(page);
    test.skip(!('rail' in built), 'the release has no public transport');
    test.setTimeout(90_000);
    const session = await openMap(page, HELSINKI);
    await openControls(page);
    await addCondition(page, 'bus' in built ? 'bus' : 'rail');
    const panel = page.locator('#panel');
    const over = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(session.errors).toEqual([]);
  });
});
