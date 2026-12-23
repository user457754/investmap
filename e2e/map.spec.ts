// Browser tests of the built site. Every request to another host is aborted, so the basemap is
// never loaded here and the map runs on its fallback style.

import AxeBuilder from '@axe-core/playwright';
import { chromium, expect, test, type Page } from '@playwright/test';

import { FILL_LAYER, NO_DATA_LAYER, SOURCE_ID, SOURCE_LAYER } from '../src/map/style.ts';

const JYVASKYLA_KESKUS: [number, number] = [25.7473, 62.2416];
const HELSINKI_KESKUSTA: [number, number] = [24.9414, 60.1719];
const IVALO: [number, number] = [27.5407, 68.6573];
const BASEMAP_HOST = 'tiles.openfreemap.org';

interface MapHandle {
  loaded(): boolean;
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  jumpTo(options: { center: [number, number]; zoom: number }): void;
  easeTo(options: {
    center: [number, number];
    zoom: number;
    offset: [number, number];
    duration: number;
  }): void;
  project(lngLat: [number, number]): { x: number; y: number };
  queryRenderedFeatures(options: { layers: string[] }): { properties: { posti_alue: string } }[];
  getFeatureState(feature: { source: string; sourceLayer: string; id: number }): {
    selected?: boolean;
  };
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getPaintProperty(layer: string, name: string): unknown;
}

declare global {
  interface Window {
    __investmap?: { map: MapHandle; basemap: boolean; timing: { lastApplyMs: number } };
    __cspViolations: string[];
  }
}

interface Session {
  hosts: Set<string>;
  errors: string[];
}

async function openMap(page: Page): Promise<Session> {
  const session: Session = { hosts: new Set(), errors: [] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  page.on('pageerror', (error) => session.errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    session.hosts.add(url.host);
    return url.host === local ? route.continue() : route.abort();
  });
  await page.goto('/?e2e');
  await page.waitForFunction(() => window.__investmap?.map.loaded() === true);
  await waitForIdle(page);
  return session;
}

/** Waits until the map has rendered and has nothing left to load. The repaint makes MapLibre
 * fire `idle` again even when it was already idle. */
function waitForIdle(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = window.__investmap?.map;
        map?.once('idle', () => {
          resolve();
        });
        map?.triggerRepaint();
      }),
  );
}

async function renderedAreaCount(page: Page, layer = FILL_LAYER): Promise<number> {
  return page.evaluate(
    (layer) =>
      new Set(
        window.__investmap?.map
          .queryRenderedFeatures({ layers: [layer] })
          .map((f) => f.properties.posti_alue),
      ).size,
    layer,
  );
}

/** Rendered areas with a value colour: every rendered area minus those with the no-data hatch.
 * At the country view a few small areas are not drawn, so this is a little below the total. */
async function renderedValueAreaCount(page: Page): Promise<number> {
  return (await renderedAreaCount(page)) - (await renderedAreaCount(page, NO_DATA_LAYER));
}

/** Areas given a value colour by the fill layer's colour expression. */
function valueAreaCount(page: Page): Promise<number> {
  return page.evaluate((layer) => {
    const colour = window.__investmap?.map.getPaintProperty(layer, 'fill-color');
    if (!Array.isArray(colour)) return 0;
    const labels = colour.slice(2, -1).filter((_, i) => i % 2 === 0) as unknown[][];
    return labels.reduce((n, ids) => n + ids.length, 0);
  }, FILL_LAYER);
}

const legendHeading = (page: Page) => page.locator('#legend-heading');
const toggle = (page: Page) => page.locator('#controls-toggle');

/** Opens the controls folded away on a narrow screen; on a wide screen they are always shown. */
async function openControls(page: Page): Promise<void> {
  if (
    (await toggle(page).isVisible()) &&
    (await toggle(page).getAttribute('aria-expanded')) !== 'true'
  ) {
    await toggle(page).click();
  }
  await expect(page.locator('#controls')).toBeVisible();
}

/** A statistic group's fieldset, e.g. `group(page, 'prices')` for Asuntokaupat. */
const group = (page: Page, id: string) =>
  page.locator('.sgroup', { has: page.locator(`#g-${id}-on`) });

/** Ticks only the given group, so that its first statistic is shown alone. */
async function only(page: Page, id: string): Promise<void> {
  for (const box of await page.locator('#controls .sgroup > legend input:checked').all()) {
    if ((await box.getAttribute('id')) !== `g-${id}-on`) await box.uncheck();
  }
  await page.locator(`#g-${id}-on`).check();
}

/** Folds the controls away again, so that the map is free to tap. */
async function closeControls(page: Page): Promise<void> {
  if ((await toggle(page).getAttribute('aria-expanded')) === 'true') await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
}

/** MapLibre reads two taps at the same spot within 500 ms as a double-tap zoom, and tapAt always
 * taps the centre of the map, so taps on one page are kept further apart than that. */
const DOUBLE_TAP_MS = 600;
const lastTap = new WeakMap<Page, number>();

/** Centres the map on a point at street level and taps it. */
async function tapAt(page: Page, lngLat: [number, number]): Promise<void> {
  await page.evaluate((center) => {
    window.__investmap?.map.jumpTo({ center, zoom: 12 });
  }, lngLat);
  await waitForIdle(page);
  const point = await page.evaluate(
    (center) => window.__investmap?.map.project(center) ?? { x: 0, y: 0 },
    lngLat,
  );
  // The tap must land on the map itself, not on a panel drawn over it.
  expect(
    await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('#map') !== null,
      point,
    ),
  ).toBe(true);
  const wait = (lastTap.get(page) ?? 0) + DOUBLE_TAP_MS - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  await page.touchscreen.tap(point.x, point.y);
  lastTap.set(page, Date.now());
}

function selectedState(page: Page, id: number): Promise<boolean> {
  return page.evaluate(
    ({ id, source, sourceLayer }) =>
      window.__investmap?.map.getFeatureState({ source, sourceLayer, id }).selected === true,
    { id, source: SOURCE_ID, sourceLayer: SOURCE_LAYER },
  );
}

test('the whole country renders without the basemap, with a note and the attribution', async ({
  page,
}) => {
  const session = await openMap(page);
  expect(await renderedAreaCount(page)).toBeGreaterThanOrEqual(2900);
  expect(await page.evaluate(() => window.__investmap?.basemap)).toBe(false);
  await expect(page.locator('#status')).toContainText(
    'Taustakartta ei ole juuri nyt käytettävissä',
  );
  const attribution = page.locator('.maplibregl-ctrl-attrib');
  await expect(attribution).toBeVisible();
  await expect(attribution).toContainText('Tilastokeskus');
  await expect(attribution).toContainText('2026');
  expect(session.errors).toEqual([]);
});

test('tapping 40100 shows and highlights Jyväskylä Keskus, and Escape closes it', async ({
  page,
}) => {
  await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  const details = page.locator('#area-panel');
  await expect(details).toBeVisible();
  await expect(page.locator('#area-panel-list')).toHaveText(
    /Postinumero\s*40100\s*Alue\s*Jyväskylä Keskus\s*Kunta\s*Jyväskylä/,
  );
  expect(await selectedState(page, 40100)).toBe(true);

  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  expect(await selectedState(page, 40100)).toBe(false);
});

test('the close button clears the details and the highlight', async ({ page }) => {
  await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await page.locator('#area-panel-close').click();
  await expect(page.locator('#area-panel')).toBeHidden();
  expect(await selectedState(page, 40100)).toBe(false);
});

test('changing the area is announced through the live region', async ({ page }) => {
  await openMap(page);
  const announce = page.locator('#announce');
  await expect(announce).toHaveAttribute('aria-live', /polite|assertive/);
  await tapAt(page, JYVASKYLA_KESKUS);
  await expect(announce).toHaveText('40100 Jyväskylä Keskus, Jyväskylä');
  await tapAt(page, HELSINKI_KESKUSTA);
  await expect(announce).toHaveText('00100 Helsinki keskusta - Etu-Töölö, Helsinki');
  expect(await selectedState(page, 40100)).toBe(false);
  expect(await selectedState(page, 100)).toBe(true);
});

test('using the map causes no CSP violation and has no accessibility violations', async ({
  page,
}) => {
  const session = await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await expect(page.locator('#area-panel')).toBeVisible();
  expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);

  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  expect(session.errors).toEqual([]);
});

test('a session only contacts the site and the basemap host, and sets no cookie', async ({
  page,
  context,
}) => {
  const session = await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await page.evaluate(() => {
    window.__investmap?.map.jumpTo({ center: [24.94, 60.17], zoom: 9 });
  });
  await waitForIdle(page);
  await tapAt(page, HELSINKI_KESKUSTA);
  await expect(page.locator('#announce')).toContainText('00100');

  const local = new URL(test.info().project.use.baseURL ?? '').host;
  const others = [...session.hosts].filter((host) => host !== local && host !== BASEMAP_HOST);
  expect(others).toEqual([]);
  expect(await context.cookies()).toEqual([]);
});

test('without WebGL the page explains that the map is unavailable', async ({ baseURL }) => {
  const browser = await chromium.launch({ args: ['--disable-3d-apis'] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) =>
      new URL(route.request().url()).host === new URL(baseURL ?? '').host
        ? route.continue()
        : route.abort(),
    );
    await page.goto(`${baseURL ?? ''}/`);
    await expect(page.locator('#status')).toContainText('WebGL');
    await expect(page.locator('#map')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});

test('First view in December 2026: two-room flat prices in 2025 colour 455 areas', async ({
  page,
}) => {
  const session = await openMap(page);
  await expect(page.locator('#g-prices-on')).toBeChecked();
  await expect(page.locator('#controls .sgroup > legend input:checked')).toHaveCount(1);
  await expect(page.locator('#g-prices-metric')).toHaveValue('price_m2');
  await expect(page.locator('#g-prices-dwelling')).toHaveValue('flat2');
  await expect(group(page, 'prices').locator('.sgroup-period')).toHaveText('Uusin tieto: 2025');
  expect(await renderedAreaCount(page)).toBeGreaterThanOrEqual(2900);
  expect(await valueAreaCount(page)).toBe(455);
  expect(await renderedValueAreaCount(page)).toBeGreaterThan(400);
  await expect(legendHeading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  const items = page.locator('#legend-classes li');
  await expect(items).toHaveCount(6);
  await expect(items.first()).toContainText('€/m²');
  // Rounded boundaries: open ends, and classes that touch.
  const labels = await items.allTextContents();
  expect(labels[0]).toMatch(/^alle [\d\s]+ €\/m²$/);
  expect(labels[4]).toMatch(/^vähintään [\d\s]+ €\/m²$/);
  const bound = (text: string | undefined, pattern: RegExp) =>
    (pattern.exec(text ?? '')?.[1] ?? '').replace(/\s/g, '');
  for (let k = 1; k <= 3; k++) expect(labels[k]).toMatch(/^[\d\s]+–[\d\s]+ €\/m²$/);
  for (let k = 0; k <= 3; k++) {
    const upper = bound(labels[k], /([\d\s]+) €\/m²$/);
    const lower = bound(labels[k + 1], /^(?:vähintään )?([\d\s]+?)(?:–| €)/);
    expect(lower, `class ${k + 1} starts where class ${k} ends`).toBe(upper);
    // Two significant figures (or more only when needed): the bound ends in zeros.
    expect(upper).toMatch(/^\d{2,3}0+$/);
  }
  await expect(items.last()).toHaveText(/^Ei tietoa \(2\s563 aluetta\)$/);
  await expect(page.locator('#legend-source')).toContainText('Tilastokeskus');
  await expect(page.locator('#legend-source')).toContainText('CC BY 4.0');
  expect(session.errors).toEqual([]);
});

test('Switch after the map has loaded: recolours in under 300 ms without tiles or moving', async ({
  page,
}) => {
  await openMap(page);
  await openControls(page);
  const view = () =>
    page.evaluate(() => {
      const map = window.__investmap?.map;
      return { center: map?.getCenter(), zoom: map?.getZoom() };
    });
  const before = await view();
  const tiles: string[] = [];
  page.on('request', (r) => {
    if (/\/t\/[0-9a-f]{8}\//.test(r.url())) tiles.push(r.url());
  });
  await page.locator('#g-prices-metric').selectOption('transactions');
  await expect(legendHeading(page)).toHaveText('Kauppojen määrä, kerrostalokaksiot, 2025');
  await expect(page.locator('#legend-classes li').first()).toContainText('kpl');
  await waitForIdle(page);
  expect(await page.evaluate(() => window.__investmap?.timing.lastApplyMs)).toBeLessThan(300);
  expect(tiles).toEqual([]);
  expect(await view()).toEqual(before);
});

test('Dwelling type kept: row houses stay when switching to the number of transactions', async ({
  page,
}) => {
  await openMap(page);
  await openControls(page);
  await page.locator('#g-prices-dwelling').selectOption('row');
  await expect(legendHeading(page)).toHaveText('Neliöhinta, rivitalot, 2025');
  await page.locator('#g-prices-metric').selectOption('transactions');
  await expect(page.locator('#g-prices-dwelling')).toHaveValue('row');
  await expect(legendHeading(page)).toHaveText('Kauppojen määrä, rivitalot, 2025');
});

test('Latest year per statistic: population ends in 2024, and the dwelling type is hidden', async ({
  page,
}) => {
  await openMap(page);
  await openControls(page);
  await only(page, 'population');
  await expect(group(page, 'population').locator('.sgroup-period')).toHaveText('Uusin tieto: 2024');
  await expect(legendHeading(page)).toHaveText('Asukkaat, 2024');
  await expect(page.locator('#g-population-dwelling')).toBeHidden();
  await expect(page.locator('#g-prices-metric')).toBeHidden();
  await expect(page.locator('#legend-classes li').first()).toContainText('hlö');
});

test('Jyväskylä city centre: the details show the 2025 price of two-room flats', async ({
  page,
}) => {
  await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  const list = page.locator('#area-panel-list');
  await expect(list).toContainText('Neliöhinta, kerrostalokaksiot, 2025');
  await expect(list).toHaveText(/Neliöhinta, kerrostalokaksiot, 2025\s*[\d\s]+ €\/m²/);
  await openControls(page);
  await only(page, 'population');
  await expect(list).toHaveText(/Asukkaat, 2024\s*[\d\s]+ hlö/);
});

test('Keyboard use: Valinnat opens the controls, price change is chosen and announced, and Escape folds them', async ({
  page,
}) => {
  await openMap(page);
  await page.locator('body').focus();
  async function tabTo(id: string): Promise<void> {
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      if (await page.evaluate((id) => document.activeElement?.id === id, id)) break;
    }
    await expect(page.locator(`#${id}`)).toBeFocused();
  }
  if (await toggle(page).isVisible()) {
    await tabTo('controls-toggle');
    await page.keyboard.press('Enter');
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#controls')).toBeVisible();
  }
  await tabTo('g-prices-metric');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#g-prices-metric')).toHaveValue('price_change');
  const title = 'Neliöhinnan muutos, kerrostalokaksiot, 2025';
  await expect(legendHeading(page)).toHaveText(title);
  await expect(page.locator('#announce')).toHaveText(title);
  // A keyboard choice keeps the controls open and the focus where it is.
  await expect(page.locator('#g-prices-metric')).toBeFocused();
  await expect(page.locator('#controls')).toBeVisible();

  if (await toggle(page).isVisible()) {
    await page.keyboard.press('Escape');
    await expect(page.locator('#controls')).toBeHidden();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle(page)).toBeFocused();
    await expect(page.locator('#summary')).toHaveText(title);
  }
});

test('Value file unavailable: the previous metric stays, a note is shown, and choosing again works', async ({
  page,
}) => {
  const session = await openMap(page);
  await openControls(page);
  await page.route('**/data/m/transactions-*', (route) => route.fulfill({ status: 500 }));
  await page.locator('#g-prices-metric').selectOption('transactions');
  const error = group(page, 'prices').locator('.sgroup-error');
  await expect(error).toBeVisible();
  await expect(error).toContainText('epäonnistui');
  await expect(page.locator('#g-prices-metric')).toHaveValue('price_m2');
  await expect(legendHeading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  expect(await valueAreaCount(page)).toBe(455);

  await page.locator('#g-prices-metric').selectOption('price_change');
  await expect(legendHeading(page)).toHaveText('Neliöhinnan muutos, kerrostalokaksiot, 2025');
  await expect(error).toBeHidden();
  expect(session.errors).toEqual([]);
});

test('the selectors and legend pass the accessibility scan for every kind of metric', async ({
  page,
}) => {
  // Four full scans take about 38 s locally.
  test.setTimeout(60_000);
  await openMap(page);
  await openControls(page);
  await expect(page.locator('#legend')).toBeVisible();
  for (const [id, metric] of [
    ['prices', 'price_m2'],
    ['population', 'population'],
    ['prices', 'price_change'],
    ['households', 'households_rented_share'],
  ] as const) {
    await only(page, id);
    await page.locator(`#g-${id}-metric`).selectOption(metric);
    await waitForIdle(page);
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  }
  expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
});

test('Start-up does not load reference data, and population change % recolours the map', async ({
  page,
}) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(new URL(r.url()).pathname));
  const session = await openMap(page);
  const panelData = () => requested.filter((path) => /^\/data\/[rp]\//.test(path));
  expect(panelData()).toEqual([]);

  await openControls(page);
  await only(page, 'population');
  await page.locator('#g-population-metric').selectOption('population_change');
  await expect(legendHeading(page)).toHaveText('Asukasmäärän muutos, 2024');
  await expect(page.locator('#legend-source')).toContainText('Laskettu Tilastokeskuksen tiedoista');
  await expect(page.locator('#legend-classes li').first()).toContainText('%');
  // The neutral middle runs from −M to M around 0, with a spaced dash for the negative bound.
  await expect(page.locator('#legend-classes li').nth(2)).toHaveText(/^−([\d,]+) – ([\d,]+) %$/);
  const middle = /^−([\d,]+) – ([\d,]+) %$/.exec(
    (await page.locator('#legend-classes li').nth(2).textContent()) ?? '',
  );
  expect(middle?.[1]).toBe(middle?.[2]);
  await waitForIdle(page);
  expect(await valueAreaCount(page)).toBeGreaterThan(2900);
  // Falls and rises get the two ends of the diverging palette.
  const colours = await page.evaluate((layer) => {
    const colour = window.__investmap?.map.getPaintProperty(layer, 'fill-color');
    const parts: unknown[] = Array.isArray(colour) ? colour : [];
    return parts.slice(2, -1).filter((_, i) => i % 2 === 1);
  }, FILL_LAYER);
  expect(colours).toContain('#e66101');
  expect(colours).toContain('#5e3c99');
  expect(panelData()).toEqual([]);
  expect(session.errors).toEqual([]);
});

test('the statistics are in groups by subject, and price change keeps the dwelling type', async ({
  page,
}) => {
  await openMap(page);
  await openControls(page);
  // The two building groups are there only when the site was built with a building release.
  const response = await page.request.get('/data-manifest.json');
  const { metrics } = (await response.json()) as { metrics: Record<string, unknown> };
  const buildings = 'building_year_median' in metrics ? ['Rakennukset', 'Uudistuotanto'] : [];
  await expect(page.locator('#controls .sgroup > legend label')).toHaveText([
    'Asuntokaupat',
    'Vuokrat',
    'Väestö',
    'Tulot',
    'Kotitaloudet',
    'Asunnot',
    ...buildings,
  ]);
  await page.locator('#g-prices-dwelling').selectOption('row');
  await page.locator('#g-prices-metric').selectOption('price_change');
  await expect(page.locator('#g-prices-dwelling')).toHaveValue('row');
  await expect(legendHeading(page)).toHaveText('Neliöhinnan muutos, rivitalot, 2025');
});

test.describe('quarterly data', () => {
  /** Chooses quarterly data with the keyboard: the arrow key moves from the yearly radio button. */
  async function chooseQuarterly(page: Page): Promise<void> {
    await openControls(page);
    const frequency = group(page, 'prices').locator('.sgroup-frequency');
    await frequency.locator('input[value="year"]').focus();
    await page.keyboard.press('ArrowRight');
    await expect(frequency.locator('input[value="quarter"]')).toBeChecked();
  }

  test('Frequency by keyboard: the latest quarter is shown, preliminary, without tile requests', async ({
    page,
  }) => {
    const requested: string[] = [];
    page.on('request', (r) => requested.push(new URL(r.url()).pathname));
    const session = await openMap(page);
    const zoneFiles = () => requested.filter((path) => path.startsWith('/data/z/'));
    expect(zoneFiles()).toEqual([]);
    const tiles = () => requested.filter((path) => /^\/t\/[0-9a-f]{8}\//.test(path));
    const tilesBefore = tiles().length;

    await chooseQuarterly(page);
    const title = 'Neliöhinta, kerrostalokaksiot, 2026 Q3 (ennakko)';
    await expect(legendHeading(page)).toHaveText(title);
    await expect(page.locator('#announce')).toHaveText(title);
    await expect(group(page, 'prices').locator('.sgroup-period')).toHaveText(
      'Uusin tieto: 2026 Q3 (ennakko)',
    );
    await expect(page.locator('#legend-classes li').last()).toHaveText(
      /^Ei neljännesvuositietoa tällä aluetasolla \(2\s155 aluetta\)$/,
    );
    await expect(page.locator('#legend-note')).toContainText('hinta- tai vuokra-alueiden');
    await expect(page.locator('#legend-source')).toContainText('taulukko 15is, 2026 Q3');
    await waitForIdle(page);
    expect(tiles().length).toBe(tilesBefore);
    expect(zoneFiles()).toHaveLength(1);

    // Back to yearly: the latest year.
    await group(page, 'prices').locator('.sgroup-frequency input[value="year"]').check();
    await expect(legendHeading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
    await expect(page.locator('#legend-note')).toBeHidden();
    expect(session.errors).toEqual([]);
  });

  test('Choosing rents: the rent room types, quarterly only, in their latest quarter', async ({
    page,
  }) => {
    await openMap(page);
    await openControls(page);
    await only(page, 'rents');
    await expect(page.locator('#g-rents-metric')).toHaveValue('rent_m2');
    await expect(page.locator('#g-rents-dwelling')).toHaveValue('all');
    await expect(page.locator('#g-rents-dwelling option')).toHaveText([
      'Kaikki',
      'Kerrostaloyksiöt',
      'Kerrostalokaksiot',
      'Kerrostalojen kolmiot ja isommat',
    ]);
    await expect(group(page, 'rents').locator('.sgroup-frequency')).toBeHidden();
    await expect(group(page, 'rents').locator('.sgroup-period')).toContainText('Q');
    await expect(legendHeading(page)).toContainText('Vuokra €/m² (vapaarahoitteinen), kaikki');
    await expect(page.locator('#legend-source')).toContainText('taulukko 15fa');
  });

  test('Area in a city price area: 40100 shows the value of its price area', async ({ page }) => {
    await openMap(page);
    await chooseQuarterly(page);
    await expect(legendHeading(page)).toContainText('2026 Q3');
    await closeControls(page);
    await tapAt(page, JYVASKYLA_KESKUS);
    const list = page.locator('#area-panel-list');
    await expect(list).toContainText('40100');
    await expect(list).toHaveText(/[\d\s]+ €\/m² \(alueen arvo, ennakkotieto\)/);
    await expect(list).toContainText('Hinta-alue');
    await expect(list).toContainText('Jyväskylä 1');
  });

  test('Rural postal code area: no quarterly data at this area level', async ({ page }) => {
    await openMap(page);
    await chooseQuarterly(page);
    await expect(legendHeading(page)).toContainText('2026 Q3');
    await closeControls(page);
    await tapAt(page, IVALO);
    const list = page.locator('#area-panel-list');
    await expect(list).toContainText('99800');
    await expect(list).toContainText('Ei neljännesvuositietoa tällä aluetasolla');
    await expect(list).not.toContainText('Hinta-alue');
  });

  test('quarterly data passes the accessibility scan', async ({ page }) => {
    await openMap(page);
    await chooseQuarterly(page);
    await expect(page.locator('#legend-note')).toBeVisible();
    await waitForIdle(page);
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
  });
});

test.describe('narrow screen', () => {
  test('the folded controls cover at most a quarter of the screen and name the selection', async ({
    page,
  }) => {
    await openMap(page);
    await expect(page.locator('#summary')).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
    await expect(page.locator('#legend-strip')).toBeVisible();
    await expect(page.locator('#legend-strip')).toContainText('€/m²');
    expect(await page.locator('#legend-strip .strip-swatches span').count()).toBeGreaterThan(1);
    await expect(page.locator('#search-input')).toBeVisible();
    await expect(page.locator('#controls')).toBeHidden();
    await expect(page.locator('#legend')).toBeHidden();
    await expect(toggle(page)).toHaveText('Valinnat');
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle(page)).toHaveAttribute('aria-controls', 'fold');

    const height = page.viewportSize()?.height ?? 0;
    const folded = await page.locator('#panel').boundingBox();
    expect(folded).not.toBeNull();
    const foldedBottom = (folded?.y ?? 0) + (folded?.height ?? 0);
    expect(foldedBottom).toBeLessThanOrEqual(height * 0.25);

    await openControls(page);
    await expect(page.locator('#legend')).toBeVisible();
    const open = await page.locator('#panel').boundingBox();
    const openBottom = (open?.y ?? 0) + (open?.height ?? 0);
    expect(openBottom).toBeLessThanOrEqual(height);
    test.info().annotations.push({
      type: 'panel',
      description: `folded ${String(Math.round(foldedBottom))} px, open ${String(Math.round(openBottom))} px of ${String(height)} px`,
    });
  });

  test('changing the statistic through Valinnat: the controls stay open until closed', async ({
    page,
  }) => {
    await openMap(page);
    await openControls(page);
    const metric = page.locator('#g-prices-metric');
    await metric.tap();
    await metric.selectOption('transactions');
    await expect(page.locator('#controls')).toBeVisible();
    await closeControls(page);
    await expect(page.locator('#controls')).toBeHidden();
    await expect(page.locator('#summary')).toHaveText('Kauppojen määrä, kerrostalokaksiot, 2025');
    await expect(page.locator('#legend-strip')).toContainText('kpl');
    await expect(legendHeading(page)).toHaveText('Kauppojen määrä, kerrostalokaksiot, 2025');
  });

  test('a quarterly choice shows the quarter and the preliminary mark in the bar', async ({
    page,
  }) => {
    await openMap(page);
    await openControls(page);
    await group(page, 'prices').locator('.sgroup-frequency input[value="quarter"]').check();
    await closeControls(page);
    await expect(page.locator('#summary')).toHaveText(
      'Neliöhinta, kerrostalokaksiot, 2026 Q3 (ennakko)',
    );
  });
});
