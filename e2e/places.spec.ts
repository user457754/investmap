// Browser tests of the school, daycare, station and stop layers, against the built site. Each layer's test is
// skipped when the site was built from a release without that layer; without its data the layer's
// switch is hidden, which a test of its own checks. Every request to another host is aborted.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** Kuokkala in Jyväskylä, with schools and daycares in view. */
const KUOKKALA = '#v=2&map=13/62.2187/25.7174';
/** Kuokkala has no upper secondary school in view; the centre of Jyväskylä has several. */
const CENTRE = '#v=2&map=13/62.2461/25.7264';

/** Central Helsinki, with places of all four kinds of public transport in view. */
const HELSINKI = '#v=2&map=13/60.1750/24.9410';

const LAYERS = [
  {
    id: 'school',
    view: KUOKKALA,
    name: 'Peruskoulut',
    km: 3,
    legend: 'Kirkas alue: peruskoulu alle 3 km tietä pitkin',
    list: /^Näkyvät peruskoulut \(\d+\)$/,
    kind: /peruskoulu|perus- ja lukioasteen koulu/,
    source: /Tilastokeskus$/,
  },
  {
    id: 'upper',
    view: CENTRE,
    name: 'Lukiot',
    km: 10,
    legend: 'Kirkas alue: lukio alle 10 km tietä pitkin',
    list: /^Näkyvät lukiot \(\d+\)$/,
    kind: /lukio|perus- ja lukioasteen koulu/,
    source: /Tilastokeskus$/,
  },
  {
    id: 'daycare',
    view: KUOKKALA,
    name: 'Päiväkodit',
    km: 3,
    legend: 'Kirkas alue: päiväkoti alle 3 km tietä pitkin',
    list: /^Näkyvät päiväkodit \(\d+\)$/,
    kind: /päiväkoti/,
    source: /(Suomi\.fi-palvelutietovaranto|© OpenStreetMap contributors)$/,
  },
  {
    id: 'rail',
    view: HELSINKI,
    name: 'Juna-asemat',
    km: 5,
    legend: 'Kirkas alue: juna-asema alle 5 km tietä pitkin',
    list: /^Näkyvät juna-asemat \(\d+\)$/,
    kind: /^juna-asema$/,
    source: /Fintraffic \/ digitraffic\.fi$/,
  },
  {
    id: 'metro',
    view: HELSINKI,
    name: 'Metroasemat',
    km: 1,
    legend: 'Kirkas alue: metroasema alle 1 km tietä pitkin',
    list: /^Näkyvät metroasemat \(\d+\)$/,
    kind: /^metroasema$/,
    source: /^HSL$/,
  },
  {
    id: 'tram',
    view: HELSINKI,
    name: 'Raitiovaunupysäkit',
    km: 1,
    legend: 'Kirkas alue: raitiovaunupysäkki alle 1 km tietä pitkin',
    list: /^Näkyvät raitiovaunupysäkit \(\d+\)$/,
    kind: /^raitiovaunupysäkki$/,
    source: /^HSL$/,
  },
  {
    id: 'bus',
    view: HELSINKI,
    name: 'Bussipysäkit',
    km: 0.5,
    legend: 'Kirkas alue: bussipysäkki alle 500 m tietä pitkin',
    list: /^Näkyvät bussipysäkit \(\d+\)$/,
    kind: /^bussipysäkki$/,
    source: /^Fintraffic$/,
  },
] as const;

/** The switches of the public transport section, in order. */
const TRANSIT = LAYERS.filter(({ id }) => ['rail', 'metro', 'tram', 'bus'].includes(id));

interface PlaceMap {
  loaded(): boolean;
  getFilter(id: string): unknown;
  getStyle(): { layers: { id: string }[] };
  project(lngLat: [number, number]): { x: number; y: number };
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  queryRenderedFeatures(options: { layers: string[] }): {
    properties: Record<string, unknown>;
    geometry: { coordinates: [number, number] };
  }[];
}

type E2eWindow = { __investmap?: { map: PlaceMap } };

async function openMap(page: Page, hash: string): Promise<{ errors: string[]; tiles: string[] }> {
  const session = { errors: [] as string[], tiles: [] as string[] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/k/')) session.tiles.push(path);
  });
  await page.route('**/*', (route) =>
    new URL(route.request().url()).host === local ? route.fallback() : route.abort(),
  );
  await page.goto(`/?e2e${hash}`);
  await page.waitForFunction(
    () => (window as unknown as E2eWindow).__investmap?.map.loaded() === true,
  );
  return session;
}

async function builtLayers(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get('/data-manifest.json');
  return (await response.json()) as Record<string, unknown>;
}

const waitForIdle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (window as unknown as E2eWindow).__investmap?.map;
        if (!map) return resolve();
        map.once('idle', () => resolve());
        map.triggerRepaint();
      }),
  );

const layerIds = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as E2eWindow).__investmap?.map.getStyle().layers.map((l) => l.id) ?? [],
  );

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
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  for (const layer of LAYERS) {
    test(`${layer.name}: on with its default distance, dots and list, a dot's details, and off`, async ({
      page,
    }) => {
      test.skip(!(layer.id in (await builtLayers(page))), 'the release has no such layer');
      // The first draw of a layer takes over 5 s on a slow machine.
      test.setTimeout(60_000);
      const session = await openMap(page, layer.view);
      const toggle = page.getByRole('switch', { name: layer.name });
      await expect(toggle).not.toBeChecked();
      expect(session.tiles).toEqual([]);

      await toggle.check();
      await expect(toggle).not.toHaveAttribute('aria-busy', 'true', { timeout: 30_000 });
      await expect(page.locator(`#${layer.id}-km-out`)).toHaveText(
        layer.km < 1 ? `${layer.km * 1000} m` : `${layer.km} km`,
      );
      await expect(page.locator(`#${layer.id}-legend`)).toHaveText(layer.legend);
      const filter = await page.evaluate(
        (id) => (window as unknown as E2eWindow).__investmap?.map.getFilter(id),
        `${layer.id}-dim`,
      );
      expect(filter).toEqual(['>', ['get', 'km'], layer.km]);
      expect(session.tiles.length).toBeGreaterThan(0);
      await expect(page.getByRole('switch', { name: 'Ruokakaupat' })).not.toBeChecked();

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

      await toggle.uncheck();
      await expect(page.locator(`#${layer.id}-controls`)).toBeHidden();
      await expect(popup).toHaveCount(0);
      const ids = await layerIds(page);
      expect(ids).not.toContain(`${layer.id}-dim`);
      expect(ids).not.toContain(`${layer.id}-dot`);
      expect(session.errors).toEqual([]);
    });
  }

  test('Overlap: two layers at once, one sentence for both, a list for each, without axe violations', async ({
    page,
  }) => {
    test.skip(!('daycare' in (await builtLayers(page))), 'the release has no daycares');
    // Two layers are drawn, and the page is scanned.
    test.setTimeout(90_000);
    const session = await openMap(page, KUOKKALA);
    const shops = page.getByRole('switch', { name: 'Ruokakaupat' });
    const daycares = page.getByRole('switch', { name: 'Päiväkodit' });
    for (const toggle of [daycares, shops]) {
      await toggle.focus();
      await page.keyboard.press('Space');
      await expect(toggle).not.toHaveAttribute('aria-busy', 'true', { timeout: 30_000 });
    }
    await page.locator('#daycare-km').focus();
    await page.keyboard.press('ArrowLeft');

    // Shops come first whichever was turned on first, and no layer keeps a sentence of its own.
    const sentence = page.locator('#layers-legend');
    await expect(sentence).toHaveText(
      'Kirkas alue: ruokakauppa alle 5 km ja päiväkoti alle 2 km tietä pitkin',
    );
    await expect(page.locator('#shops-legend')).toBeHidden();
    await expect(page.locator('#daycare-legend')).toBeHidden();
    const ids = await layerIds(page);
    expect(ids).toContain('shops-dim');
    expect(ids).toContain('daycare-dim');

    for (const id of ['shops', 'daycare']) {
      await page.locator(`#${id}-list summary`).focus();
      await page.keyboard.press('Enter');
      const places = page.locator(`#${id}-list li button`);
      await expect(places.first()).toBeVisible({ timeout: 20_000 });
      expect(await places.count()).toBeLessThanOrEqual(50);
    }
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    // A place of the other layer replaces the open popup.
    const popup = page.locator('.place-popup:visible');
    await page.locator('#daycare-list li button').first().press('Enter');
    await expect(popup.locator('span')).toHaveText('päiväkoti');
    await waitForIdle(page);
    await page.locator('#shops-list li button').first().press('Enter');
    await expect(popup).toHaveCount(1);
    await expect(popup).toHaveAttribute('aria-labelledby', 'shops-popup-name');

    // With a statistic ticked the zones are conditions: nothing is dimmed, so no sentence.
    await page.locator('#g-prices-on').check();
    await expect(page.locator('#legend-heading')).toHaveText('3 ehtoa');
    await expect(page.locator('#legend-note')).toContainText(
      /Ruokakauppa alle 5 km tietä pitkin\s+Päiväkoti alle 2 km tietä pitkin/,
    );
    await expect(sentence).toBeHidden();
    await page.locator('#g-prices-on').uncheck();
    await expect(sentence).toBeVisible();

    await shops.uncheck();
    await expect(sentence).toBeHidden();
    await expect(page.locator('#daycare-legend')).toHaveText(
      'Kirkas alue: päiväkoti alle 2 km tietä pitkin',
    );
    expect(session.errors).toEqual([]);
  });

  test('Public transport: a section of its own, four layers by keyboard, without axe violations', async ({
    page,
  }) => {
    const built = await builtLayers(page);
    test.skip(!TRANSIT.every(({ id }) => id in built), 'the release lacks a kind of transport');
    test.setTimeout(120_000);
    const session = await openMap(page, HELSINKI);
    const section = page.getByRole('group', { name: 'Julkinen liikenne' });
    const switches = section.getByRole('switch');
    await expect(switches).toHaveCount(4);
    for (const [i, { name }] of TRANSIT.entries()) {
      await expect(switches.nth(i)).toHaveAccessibleName(name);
      await switches.nth(i).focus();
      await page.keyboard.press('Space');
      await expect(switches.nth(i)).not.toHaveAttribute('aria-busy', 'true', { timeout: 30_000 });
    }
    await page.locator('#bus-km').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#bus-km-out')).toHaveText('250 m');
    await expect(page.locator('#layers-legend')).toHaveText(
      'Kirkas alue: juna-asema alle 5 km, metroasema alle 1 km, raitiovaunupysäkki alle 1 km ja bussipysäkki alle 250 m tietä pitkin',
    );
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
      await page.locator(`#${id}-list summary`).focus();
      await page.keyboard.press('Enter');
      const places = page.locator(`#${id}-list li button`);
      await expect(places.first()).toBeVisible({ timeout: 20_000 });
      expect(await places.count()).toBeLessThanOrEqual(50);
    }
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    // The longest distance of these layers is 5 km.
    await page.locator('#rail-km').focus();
    await page.keyboard.press('End');
    await expect(page.locator('#rail-km-out')).toHaveText('5 km');
    expect(session.errors).toEqual([]);
  });

  test('Metro within 1 km and a bus stop within 250 m: in value mode and as conditions', async ({
    page,
  }) => {
    const built = await builtLayers(page);
    test.skip(!('metro' in built && 'bus' in built), 'the release has no metro or bus stops');
    test.setTimeout(90_000);
    const session = await openMap(page, HELSINKI.replace('&map', '&metro=1&bus=0.25&map'));
    const sentence = page.locator('#layers-legend');
    await expect(sentence).toHaveText(
      'Kirkas alue: metroasema alle 1 km ja bussipysäkki alle 250 m tietä pitkin',
      { timeout: 30_000 },
    );
    const ids = await layerIds(page);
    expect(ids).toContain('metro-dim');
    expect(ids).toContain('bus-dim');

    // With a statistic ticked each kind is a condition of its own, and nothing is dimmed.
    await page.locator('#g-prices-on').check();
    await expect(page.locator('#legend-heading')).toHaveText('3 ehtoa');
    await expect(page.locator('#legend-note')).toContainText(
      /Metroasema alle 1 km tietä pitkin\s+Bussipysäkki alle 250 m tietä pitkin/,
    );
    await expect(sentence).toBeHidden();
    await expect(page.locator('#bus-legend')).toBeHidden();
    await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/&metro=1&bus=0\.25&map=/);
    expect(session.errors).toEqual([]);
  });

  test('Bus stops: a hint instead of the list when zoomed out, and the list closer in', async ({
    page,
  }) => {
    test.skip(!('bus' in (await builtLayers(page))), 'the release has no bus stops');
    test.setTimeout(60_000);
    const session = await openMap(page, '#v=2&bus=0.5&map=10.5/60.1750/24.9410');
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

  test('Public transport section: shows the kinds the build has, and is hidden without any', async ({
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
    const section = page.locator('#transit-layers');
    let session = await openMap(page, HELSINKI);
    await expect(section.getByRole('switch')).toHaveCount(1);
    await section.getByRole('switch', { name: 'Juna-asemat' }).check();
    await expect(page.locator('#rail-legend')).toBeVisible({ timeout: 30_000 });
    expect(session.errors).toEqual([]);

    left = [];
    await page.goto('about:blank');
    session = await openMap(page, HELSINKI);
    await expect(section).toBeHidden();
    await expect(page.getByRole('switch', { name: 'Ruokakaupat' })).toBeVisible();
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
    await expect(page.locator('#school-km-out')).toHaveText('2 km', { timeout: 30_000 });
    await expect(page.getByRole('switch', { name: 'Ruokakaupat' })).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Lukiot' })).not.toBeChecked();
    await expect
      .poll(() => page.evaluate(() => location.hash))
      .toMatch(/^#v=2&shops=5&school=2&map=/);
    expect(session.errors).toEqual([]);
  });

  test('Every layer on: the credits take several lines and leave the disclaimer in sight', async ({
    page,
  }) => {
    test.skip(!('daycare' in (await builtLayers(page))), 'the release has no daycares');
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1000, height: 800 });
    const layers = '&s=price_m2.flat2&shops=5&school=3&upper=10&daycare=3&map';
    await openMap(page, KUOKKALA.replace('&map', layers));
    const credits = page.locator('.maplibregl-ctrl-attrib');
    await expect(credits).toContainText('Koulut: Tilastokeskus', { timeout: 30_000 });
    await expect(credits).toContainText('Suomi.fi-palvelutietovaranto', { timeout: 30_000 });
    const box = async (selector: string) => {
      const b = await page.locator(selector).boundingBox();
      return { top: b?.y ?? 0, bottom: (b?.y ?? 0) + (b?.height ?? 0) };
    };
    await expect
      .poll(
        async () => (await box('#disclaimer')).bottom - (await box('.maplibregl-ctrl-attrib')).top,
      )
      .toBeLessThanOrEqual(1);
    expect((await box('#legend')).bottom).toBeLessThanOrEqual((await box('#disclaimer')).top);
    expect((await box('#panel')).bottom).toBeLessThanOrEqual((await box('#legend')).top);
  });

  test('Build without a layer: its switch is not shown and the others work', async ({ page }) => {
    await page.route('**/data-manifest.json', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...json, daycare: undefined } });
    });
    const session = await openMap(page, KUOKKALA);
    await expect(page.getByRole('switch', { name: 'Päiväkodit' })).toHaveCount(0);
    const shops = page.getByRole('switch', { name: 'Ruokakaupat' });
    await shops.check();
    await expect(shops).not.toHaveAttribute('aria-busy', 'true', { timeout: 20_000 });
    await expect(page.locator('#shops-legend')).toBeVisible();
    expect(session.errors).toEqual([]);
  });
});

test.describe('public transport on a phone', () => {
  test('The section opens with the controls, and a layer turns on by a tap', async ({ page }) => {
    const built = await builtLayers(page);
    test.skip(!('rail' in built), 'the release has no public transport');
    test.setTimeout(90_000);
    const session = await openMap(page, HELSINKI);
    const section = page.getByRole('group', { name: 'Julkinen liikenne' });
    if (!(await section.isVisible())) await page.locator('#controls-toggle').tap();
    const toggle = section.getByRole('switch', {
      name: 'bus' in built ? 'Bussipysäkit' : 'Juna-asemat',
    });
    await toggle.scrollIntoViewIfNeeded();
    await toggle.tap();
    await expect(toggle).toBeChecked();
    await expect(toggle).not.toHaveAttribute('aria-busy', 'true', { timeout: 30_000 });
    // Nothing in the section is wider than the screen.
    const over = await section.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(session.errors).toEqual([]);
  });
});
