// Browser tests of the area panel against the built site: key figures with their context and
// warnings, the charts, the phone sheet beside the folded controls, focus handling, on-demand
// loading and accessibility. Every request to another host is aborted, as in map.spec.ts.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const JYVASKYLA_KESKUS: [number, number] = [25.7473, 62.2416];
const PANEL_CHUNK = /^\/assets\/panel-[^/]+\.js$/;
const SERIES_FILE = /^\/data\/s\/\d{2}\.[0-9a-f]{8}\.json$/;

interface PanelMap {
  loaded(): boolean;
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  jumpTo(options: { center: [number, number]; zoom: number }): void;
  project(lngLat: [number, number]): { x: number; y: number };
}

/** The page's window with the map exposed by ?e2e, typed here without redeclaring the global of
 * map.spec.ts. */
type E2eWindow = { __investmap?: { map: PanelMap } };

interface Session {
  errors: string[];
  /** Paths of the panel code and area series files requested. */
  panelRequests: string[];
}

async function openMap(page: Page, hash = ''): Promise<Session> {
  const session: Session = { errors: [], panelRequests: [] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (PANEL_CHUNK.test(path) || SERIES_FILE.test(path)) session.panelRequests.push(path);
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

function waitForIdle(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (window as unknown as E2eWindow).__investmap?.map;
        map?.once('idle', () => {
          resolve();
        });
        map?.triggerRepaint();
      }),
  );
}

/** Centres the map on a point at street level and taps it. */
async function tapAt(page: Page, lngLat: [number, number]): Promise<void> {
  await page.evaluate((center) => {
    (window as unknown as E2eWindow).__investmap?.map.jumpTo({ center, zoom: 12 });
  }, lngLat);
  await waitForIdle(page);
  const point = await page.evaluate(
    (center) => (window as unknown as E2eWindow).__investmap?.map.project(center) ?? { x: 0, y: 0 },
    lngLat,
  );
  await page.touchscreen.tap(point.x, point.y);
}

/** Skips a test of the building figures when the site was built without a building release. */
async function needsBuildings(page: Page): Promise<void> {
  const response = await page.request.get('/data-manifest.json');
  const { metrics } = (await response.json()) as { metrics: Record<string, unknown> };
  test.skip(!('building_year_median' in metrics), 'the site has no building release');
}

const panel = (page: Page) => page.locator('#area-panel');
const body = (page: Page) => page.locator('#area-panel-body');
const expand = (page: Page) => page.locator('#area-panel-expand');
const figures = (page: Page) => page.locator('#area-panel .panel-figures');
const charts = (page: Page) => page.locator('#area-panel .panel-charts');
const link = (pno: string, rest = 's=price_m2.flat2') => `#v=2&${rest}&pno=${pno}`;

/** Expands the phone sheet, so the figures and charts are shown. */
async function expandSheet(page: Page): Promise<void> {
  if (
    (await expand(page).isVisible()) &&
    (await expand(page).getAttribute('aria-expanded')) !== 'true'
  ) {
    await expand(page).click();
  }
  await expect(figures(page)).toBeVisible();
}

/** The figure row of a label, as its text. */
function figure(page: Page, label: string) {
  return figures(page).locator('.figure', { has: page.getByText(label, { exact: true }) });
}

test('Start-up without an area: no panel code or area series file is requested', async ({
  page,
}) => {
  const session = await openMap(page);
  await waitForIdle(page);
  expect(session.panelRequests).toEqual([]);
  await expect(panel(page)).toBeHidden();
});

test('40100: key figures with sources and years, context, and the series loaded once', async ({
  page,
}) => {
  const session = await openMap(page, link('40100'));
  await expect(panel(page)).toBeVisible();
  await expect(page.locator('#area-panel-list')).toContainText('Jyväskylä Keskus');
  await expandSheet(page);

  const price = figure(page, 'Neliöhinta, kerrostalokaksiot').first();
  await expect(price).toContainText('2 716 €/m²');
  await expect(price).toContainText('179 kauppaa');
  await expect(price).toContainText('taulukko 13mu, 2025');
  await expect(price).toContainText(/kunnan mediaani [\d\s]+ €\/m², \d+\. persentiili koko maassa/);
  for (const type of ['kerrostaloyksiöt', 'kerrostalojen kolmiot ja isommat', 'rivitalot']) {
    await expect(figure(page, `Neliöhinta, ${type}`).first()).toContainText('taulukko 13mu, 2025');
  }
  const population = figure(page, 'Asukkaat');
  await expect(population).toContainText('17 067 hlö');
  await expect(population).toContainText('taulukko 12ey, 2024');
  await expect(figure(page, 'Asukasmäärän muutos')).toContainText('laskettu, taulukko 12ey, 2024');

  // Another dwelling type reloads nothing: the prefix's file is fetched once.
  expect(session.panelRequests.filter((p) => SERIES_FILE.test(p))).toHaveLength(1);
  expect(session.errors).toEqual([]);
});

test('40100: building figures with the year ungrouped, and Ryhti as their source', async ({
  page,
}) => {
  await needsBuildings(page);
  const session = await openMap(page, link('40100', 's=building_year_median'));
  await expandSheet(page);
  await expect(figures(page).getByRole('heading', { name: 'Rakennukset' })).toBeVisible();
  await expect(figures(page).getByRole('heading', { name: 'Uudistuotanto' })).toBeVisible();

  const year = figure(page, 'Asuntojen mediaanirakennusvuosi');
  await expect(year).toContainText(/\b(19|20)\d{2}\b/);
  await expect(year).toContainText(/kunnan mediaani (19|20)\d{2}, \d+\. persentiili koko maassa/);
  await expect(year).toContainText(/laskettu, Ryhti, Suomen ympäristökeskus, \d{4}/);
  await expect(year).not.toContainText('taulukko');
  await expect(figure(page, 'Tuleva tarjonta, % asuntokannasta')).toContainText(/\d\s%/);
  await expect(page.locator('#legend-source')).toHaveText(
    /Laskettu rakennustiedoista: Ryhti, Suomen ympäristökeskus, \d{4}, CC BY 4\.0/,
  );
  expect(session.errors).toEqual([]);
});

test('Area-level and preliminary quarter: the Jyväskylä price area is named', async ({ page }) => {
  await openMap(page, link('40100'));
  await expandSheet(page);
  const quarterly = figures(page)
    .locator('dl', { has: page.getByText('taulukko 15is, 2026 Q3') })
    .first();
  const row = quarterly.locator('.figure', {
    has: page.getByText('Neliöhinta, kerrostalokaksiot', { exact: true }),
  });
  await expect(row).toContainText('2 363 €/m²');
  await expect(row).toContainText(/aluetason arvo: Jyväskylä/);
  await expect(row).toContainText('ennakkotieto');
});

test('Few sales: a price based on 6 sales is flagged with the count', async ({ page }) => {
  await openMap(page, link('00340'));
  // The value on the map carries the warning in the collapsed sheet too.
  await expect(page.locator('#area-panel-flags')).toHaveText('vähän kauppoja (6)');
  await expandSheet(page);
  await expect(figure(page, 'Neliöhinta, kerrostalokaksiot').first()).toContainText(
    'vähän kauppoja (6)',
  );
});

test('Outside every price area: the Pirkanmaa value is context, labelled as a region value', async ({
  page,
}) => {
  await openMap(page, link('14960'));
  await expandSheet(page);
  const row = figures(page)
    .locator('dl', { has: page.getByText('taulukko 15is, 2026 Q3') })
    .first()
    .locator('.figure')
    .first();
  await expect(row).toContainText('ei neljännesvuositietoa tällä aluetasolla');
  await expect(row).toContainText(/maakunnan arvo: Pirkanmaa [\d\s]+ €\/m²/);
});

test('Åland: no quarterly data and no region value', async ({ page }) => {
  await openMap(page, link('22100'));
  await expandSheet(page);
  await expect(figures(page)).toContainText('ei neljännesvuositietoa tällä aluetasolla');
  await expect(figures(page)).not.toContainText('maakunnan arvo');
});

test('Gap in prices: the line does not cross the suppressed year, and its table says so', async ({
  page,
}) => {
  // 00130: the two-room flat price of 2015 and 2024 is suppressed.
  await openMap(page, link('00130'));
  await expandSheet(page);
  const chart = charts(page).locator('figure').first();
  await expect(chart.locator('figcaption')).toHaveText('Neliöhinta, kerrostalokaksiot');
  const d = (await chart.locator('path.chart-line').getAttribute('d')) ?? '';
  expect(d.match(/M/g)).toHaveLength(2);
  await chart.locator('summary').click();
  await expect(chart.locator('tr', { hasText: '2015' })).toContainText('ei julkaistu');
});

test('Series break: the sales chart marks 2019', async ({ page }) => {
  await openMap(page, link('40100'));
  await expandSheet(page);
  const sales = charts(page).locator('figure').nth(1);
  await expect(sales.locator('figcaption')).toHaveText('Kauppojen määrä, kerrostalokaksiot');
  await expect(sales.locator('.chart-break')).toContainText('Tilastointimuutos 2019');
  await expect(sales).toContainText('eivät ole täysin vertailukelpoisia');
  await expect(sales.locator('svg')).toHaveAttribute('role', 'img');
});

test('the price chart follows the dwelling type', async ({ page }) => {
  await openMap(page, link('40100', 's=price_m2.studio'));
  await expandSheet(page);
  await expect(charts(page).locator('figcaption').first()).toHaveText(
    'Neliöhinta, kerrostaloyksiöt',
  );
  await expect(charts(page).locator('figcaption').nth(1)).toHaveText(
    'Kauppojen määrä, kerrostaloyksiöt',
  );
});

test('Failed series file: the panel shows the area, its value and an error', async ({ page }) => {
  await page.route(/\/data\/s\/40\./, (route) => route.abort());
  await openMap(page, link('40100'));
  await expect(page.locator('#area-panel-list')).toContainText('40100');
  await expect(page.locator('#area-panel-list')).toContainText('2 716 €/m²');
  await expand(page).click();
  await expect(body(page)).toContainText('Aluetietojen lataus epäonnistui');
});

test('Phone view: the tapped area fits in 40 % of the height above the disclaimer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 839 });
  await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await expect(panel(page)).toBeVisible();
  await expect(page.locator('#area-panel-list')).toHaveText(
    /Postinumero\s*40100\s*Alue\s*Jyväskylä Keskus\s*Kunta\s*Jyväskylä/,
  );
  const sheet = await panel(page).boundingBox();
  const disclaimer = page.locator('#disclaimer');
  await expect(disclaimer).toBeVisible();
  const line = await disclaimer.boundingBox();
  const controls = await page.locator('#panel').boundingBox();
  expect(sheet && line && controls).toBeTruthy();
  if (!sheet || !line || !controls) return;
  expect(sheet.height).toBeLessThanOrEqual(839 * 0.4 + 1);
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(line.y + 1);
  // The folded controls and the collapsed sheet leave at least 35 % of the height to the map.
  expect(sheet.y - (controls.y + controls.height)).toBeGreaterThanOrEqual(839 * 0.35);
  await expect(body(page)).toBeHidden();
});

test('Controls and sheet: opening "Valinnat" collapses the sheet, expanding closes them', async ({
  page,
}) => {
  await openMap(page, link('40100'));
  await expandSheet(page);
  await expect(expand(page)).toHaveAttribute('aria-expanded', 'true');
  const toggle = page.locator('#controls-toggle');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(expand(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(body(page)).toBeHidden();
  await expand(page).click();
  await expect(expand(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('Search then Escape: focus moves to the panel and back to the search box', async ({
  page,
}) => {
  await openMap(page);
  const input = page.locator('#search-input');
  await input.focus();
  await input.pressSequentially('40100');
  await expect(page.locator('#search-list li').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(panel(page)).toBeVisible();
  await expect(page.locator('#area-panel-heading')).toBeFocused();
  await expect(page.locator('#announce')).toHaveText(/40100 Jyväskylä Keskus/);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(input).toBeFocused();
});

test('a tap does not move focus into the panel', async ({ page }) => {
  await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await expect(panel(page)).toBeVisible();
  await expect(page.locator('#area-panel-heading')).not.toBeFocused();
  await expect(page.locator('#announce')).toHaveText(/40100 Jyväskylä Keskus/);
});

test('wide screens: a side panel at the right edge with all figures', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMap(page, link('40100'));
  await expect(figures(page)).toBeVisible();
  await expect(expand(page)).toBeHidden();
  const box = await panel(page).boundingBox();
  expect(box && box.x + box.width).toBeGreaterThan(1280 - 20);
  expect(box && box.x).toBeGreaterThan(640);
});

test('wide screens: a long statistic label wraps and every value stays inside the panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openMap(page, link('40100', 's=rent_m2.flat2.q'));
  const list = page.locator('#area-panel-list');
  await expect(list).toContainText('Vuokra €/m² (vapaarahoitteinen), kerrostalokaksiot');
  const box = await panel(page).boundingBox();
  expect(box).toBeTruthy();
  if (!box) return;
  for (const value of await list.locator('dd').all()) {
    const cell = await value.boundingBox();
    expect(cell && cell.x + cell.width).toBeLessThanOrEqual(box.x + box.width);
  }
  expect(await list.evaluate((dl) => dl.scrollWidth <= dl.clientWidth)).toBe(true);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`Axe check: the panel open and expanded, ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const session = await openMap(page, link('40100'));
    await expandSheet(page);
    await charts(page).locator('summary').first().click();
    const scan = await new AxeBuilder({ page }).include('#area-panel').analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(session.errors).toEqual([]);
  });
}
