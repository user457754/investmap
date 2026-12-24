// Browser tests of the statistic groups, their ranges and conditions mode, against the built site.
// Every request to another host is aborted, as in map.spec.ts, so the map uses the fallback style.
// Most tests run on a desktop screen; the narrow-layout ones on the default phone project.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { COUNT_COLOUR } from '../src/distance-layers/style.ts';
import { FILL_LAYER, NO_DATA_LAYER } from '../src/map/style.ts';

const CONDITIONS_CHUNK = /\/assets\/conditions-[\w-]+\.js$/;
const DESKTOP = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false };
const JYVASKYLA = 'map=11.3/62.2350/25.7600';
/** Two-room flats at most 2 500 €/m² and median income at least 26 606 €. */
const PRICE_INCOME = 'v=2&s=price_m2.flat2:-2500,income_median:26606-';
/** Every group ticked with a limit. */
const SIX =
  'v=2&s=price_m2.flat2:-2500,rent_m2.all.q:-20,population:500-,income_median:26606-,' +
  `households_children_share:22.2-,dwellings:200-&${JYVASKYLA}`;

interface FilterMap {
  loaded(): boolean;
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  getFilter(id: string): unknown;
  getPaintProperty(id: string, name: string): unknown;
  getStyle(): { layers: { id: string; type: string }[] };
  jumpTo(options: { center?: [number, number]; zoom?: number }): void;
  project(lngLat: [number, number]): { x: number; y: number };
}

type E2eWindow = { __investmap?: { map: FilterMap; timing: { lastApplyMs: number } } };

interface Session {
  errors: string[];
  requests: string[];
}

async function openMap(page: Page, hash = ''): Promise<Session> {
  const session: Session = { errors: [], requests: [] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => session.requests.push(new URL(request.url()).pathname));
  await page.route('**/*', (route) =>
    new URL(route.request().url()).host === local ? route.fallback() : route.abort(),
  );
  await page.goto(`/?e2e${hash ? `#${hash}` : ''}`);
  await page.waitForFunction(
    () => (window as unknown as E2eWindow).__investmap?.map.loaded() === true,
  );
  await waitForIdle(page);
  return session;
}

function waitForIdle(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (window as unknown as E2eWindow).__investmap?.map;
        if (!map) return resolve();
        map.once('idle', () => resolve());
        map.triggerRepaint();
      }),
  );
}

/** Skips a test of the building figures when the site was built without a building release. */
async function needsBuildings(page: Page): Promise<void> {
  const response = await page.request.get('/data-manifest.json');
  const { metrics } = (await response.json()) as { metrics: Record<string, unknown> };
  test.skip(!('building_year_median' in metrics), 'the site has no building release');
}

const hash = (page: Page) => page.evaluate(() => location.hash);
const heading = (page: Page) => page.locator('#legend-heading');
const ticked = (page: Page) => page.locator('#controls .sgroup > legend input:checked');
const group = (page: Page, id: string) =>
  page.locator('.sgroup', { has: page.locator(`#g-${id}-on`) });
const layerIds = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as E2eWindow).__investmap?.map.getStyle().layers.map((l) => l.id) ?? [],
  );
const shopSwitch = (page: Page) => page.getByRole('switch', { name: 'Ruokakaupat' });

test.describe('statistic groups on a desktop', () => {
  test.use(DESKTOP);

  test('Default view: one ticked group, the others only their heading, no conditions code', async ({
    page,
  }) => {
    const session = await openMap(page);
    await expect(ticked(page)).toHaveCount(1);
    await expect(group(page, 'prices').locator('.sgroup-body')).toBeVisible();
    for (const id of ['rents', 'population', 'income', 'households', 'dwellings']) {
      await expect(group(page, id).locator('.sgroup-body')).toBeHidden();
    }
    await expect(page.locator('#g-prices-metric option')).toHaveText([
      'Neliöhinta',
      'Neliöhinnan muutos',
      'Kauppojen määrä',
    ]);
    await expect(page.locator('#g-prices-range .srange-count')).toHaveText('455 / 455 aluetta');
    await waitForIdle(page);
    expect(session.requests.filter((p) => CONDITIONS_CHUNK.test(p))).toEqual([]);
    expect(session.errors).toEqual([]);
  });

  test('Ticking Tulot: its statistics and a range with no limit, two conditions, then back', async ({
    page,
  }) => {
    const session = await openMap(page);
    await page.locator('#g-income-on').check();
    await expect(page.locator('#g-income-metric option')).toHaveText([
      'Keskitulot',
      'Mediaanitulot',
    ]);
    await expect(group(page, 'income').locator('.sgroup-period')).toHaveText('Uusin tieto: 2024');
    await expect(group(page, 'prices').locator('.sgroup-period')).toHaveText('Uusin tieto: 2025');
    await expect(page.locator('#g-income-range-min')).toHaveValue('');
    await expect(heading(page)).toHaveText('2 ehtoa');
    await expect.poll(() => hash(page)).toMatch(/^#v=2&s=price_m2\.flat2,income_mean&map=/);
    expect(session.requests.some((p) => CONDITIONS_CHUNK.test(p))).toBe(true);

    await page.locator('#g-prices-on').uncheck();
    await expect(heading(page)).toHaveText('Keskitulot, 2024');
    await page.locator('#g-income-on').uncheck();
    await expect(ticked(page)).toHaveCount(0);
    await expect(page.locator('#legend')).toBeHidden();
    await waitForIdle(page);
    expect(await layerIds(page)).not.toContain('cond-0');
    await expect.poll(() => hash(page)).toMatch(/^#v=2&map=/);
    expect(session.errors).toEqual([]);
  });

  test('Keyboard range: the left arrow lowers the upper limit by a step, read with €/m²', async ({
    page,
  }) => {
    await openMap(page, JYVASKYLA);
    const upper = page.locator('#g-prices-range-upper');
    const top = Number(await upper.getAttribute('max'));
    const step = Number(await upper.getAttribute('step'));
    await upper.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(upper).toHaveValue(String(top - step));
    await expect(upper).toHaveAttribute('aria-valuetext', /€\/m²$/);
    // The field shows the limit in Finnish format, e.g. 8 100.
    await expect(page.locator('#g-prices-range-max')).toHaveValue(
      new Intl.NumberFormat('fi-FI').format(top - step),
    );
    await expect(page.locator('#g-prices-range .srange-count')).toHaveText(/^\d+ \/ 455 aluetta$/);
    // One condition: conditions mode, and the link gets the limit.
    await expect(heading(page)).toHaveText('1 ehto');
    await expect.poll(() => hash(page)).toContain(`s=price_m2.flat2:-${String(top - step)}&`);
  });

  test('Setting a maximum price: typed in Finnish format, the count and the announcement follow', async ({
    page,
  }) => {
    await openMap(page, JYVASKYLA);
    await expect(group(page, 'prices').getByLabel('Enintään, €/m²')).toBeVisible();
    await page.locator('#g-prices-range-max').fill('2 500');
    await page.locator('#g-prices-range-max').press('Enter');
    const count = page.locator('#g-prices-range .srange-count');
    await expect(count).toHaveText(/^\d+ \/ 455 aluetta$/);
    const n = Number((await count.textContent())?.split(' ')[0]);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(455);
    await expect(page.locator('#g-prices-range [aria-live]')).toHaveText(
      `Rajojen sisällä ${String(n)} aluetta 455 alueesta`,
    );
    await expect.poll(() => hash(page)).toContain('s=price_m2.flat2:-2500&');
    // A new dwelling type resets the range.
    await page.locator('#g-prices-dwelling').selectOption('row');
    await expect(page.locator('#g-prices-range-max')).toHaveValue('');
    await expect.poll(() => hash(page)).toContain('s=price_m2.row&');
  });

  test('Price, income and shops: purple layers under the hatching, no grey, and an outline', async ({
    page,
  }) => {
    const session = await openMap(page, `${PRICE_INCOME}&shops=5&${JYVASKYLA}`);
    await expect(shopSwitch(page)).toBeChecked();
    await expect(heading(page)).toHaveText('3 ehtoa');
    await expect(page.locator('#legend-classes li')).toHaveText([
      '3/3 ehtoa täyttyy',
      '2/3 ehtoa täyttyy',
      '1/3 ehtoa täyttyy',
      '0/3: pohjakartta',
      'Reunaviiva: kaikki ehdot täyttyvät',
      /^Viivoitus: ei tietoa jostakin ehdosta/,
    ]);
    await expect(page.locator('#legend-note')).toHaveText(
      /Neliöhinta, kerrostalokaksiot, 2025: enintään 2\s500 €\/m²\s+Mediaanitulot, 2024: vähintään 26\s606 €\/v\s+Ruokakauppa alle 5 km tietä pitkin/,
    );
    await expect(page.locator('#shops-legend')).toBeHidden();
    await waitForIdle(page);
    const ids = await layerIds(page);
    const at = (id: string) => ids.indexOf(id);
    expect(at('cond-0')).toBeGreaterThan(-1);
    expect(at('cond-1')).toBeGreaterThan(at('cond-0'));
    expect(at('shops-dim')).toBeGreaterThan(at('cond-1'));
    expect(at(NO_DATA_LAYER)).toBeGreaterThan(at('shops-dim'));
    expect(at('pno-line')).toBeGreaterThan(at(NO_DATA_LAYER));
    expect(at('cond-edge')).toBeGreaterThan(at('pno-line'));
    expect(at('shops-dot')).toBeGreaterThan(at('cond-edge'));
    const paint = await page.evaluate((fill) => {
      const map = (window as unknown as E2eWindow).__investmap?.map;
      return {
        fill: map?.getPaintProperty(fill, 'fill-opacity'),
        colour: map?.getPaintProperty('shops-dim', 'fill-color'),
        opacity: map?.getPaintProperty('shops-dim', 'fill-opacity'),
        filter: map?.getFilter('shops-dim'),
        cond: map?.getPaintProperty('cond-0', 'fill-opacity'),
      };
    }, FILL_LAYER);
    expect(paint.fill).toBe(0);
    expect(paint.colour).toBe(COUNT_COLOUR);
    expect(paint.filter).toEqual(['<=', ['get', 'km'], 5]);
    expect(paint.opacity).toBeCloseTo(1 - 0.15 ** (1 / 3), 6);
    expect(paint.cond).toBe(paint.opacity);

    // The shops off: two conditions, the outline on the areas themselves.
    await shopSwitch(page).uncheck();
    await expect(heading(page)).toHaveText('2 ehtoa');
    await waitForIdle(page);
    expect(await layerIds(page)).toContain('cond-outline');
    expect(await layerIds(page)).not.toContain('cond-edge');
    expect(session.errors).toEqual([]);
  });

  test('Six conditions: a range change recolours the map in under 300 ms', async ({ page }) => {
    await openMap(page, SIX);
    await expect(heading(page)).toHaveText('6 ehtoa');
    await expect(ticked(page)).toHaveCount(6);
    await page.locator('#g-prices-range-upper').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#g-prices-range-max')).not.toHaveValue('2500');
    await waitForIdle(page);
    const ms = await page.evaluate(
      () => (window as unknown as E2eWindow).__investmap?.timing.lastApplyMs,
    );
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThan(300);
  });

  test('Conditions in the panel: 40270 Palokka with price, income and shops', async ({ page }) => {
    await openMap(page, `v=2&s=price_m2.flat2:-1857,income_median:26606-&shops=5&pno=40270`);
    const list = page.locator('#area-panel-list');
    await expect(list).toContainText('40270');
    await expect(list).toHaveText(
      /Neliöhinta, kerrostalokaksiot, 2025\s*ei täyty \(1\s970 €\/m²\)\s*Mediaanitulot, 2024\s*täyttyy \([\d\s]+ €\/v\)\s*Ruokakauppa alle 5 km tietä pitkin\s*kartalla/,
    );
    // The key figures follow.
    await expect(page.locator('#area-panel')).toContainText('Asukkaat');
  });

  test('Building year and supply: two conditions with their limits, and Ryhti as the source', async ({
    page,
  }) => {
    // Three recolourings take about 30 s on a slow machine.
    test.setTimeout(60_000);
    await needsBuildings(page);
    const session = await openMap(page, JYVASKYLA);
    await page.locator('#g-prices-on').uncheck();
    await expect(ticked(page)).toHaveCount(0);

    await page.locator('#g-buildings-on').check();
    await page.locator('#g-buildings-metric').selectOption('building_year_median');
    await page.locator('#g-buildings-range-min').fill('1990');
    await page.locator('#g-buildings-range-min').press('Enter');
    // A year has no thousands separator.
    await expect(page.locator('#g-buildings-range-min')).toHaveValue('1990');
    await page.locator('#g-supply-on').check();
    await page.locator('#g-supply-metric').selectOption('supply_share');
    await page.locator('#g-supply-range-min').fill('3');
    await page.locator('#g-supply-range-min').press('Enter');

    for (const id of ['buildings', 'supply']) {
      const count = await page.locator(`#g-${id}-range .srange-count`).textContent();
      const [within = 0, total = 0] = (count ?? '')
        .split('/')
        .map((part) => Number(part.replace(/\D/g, '')));
      expect(within).toBeGreaterThan(0);
      expect(within).toBeLessThan(total);
    }
    await expect(heading(page)).toHaveText('2 ehtoa');
    await expect(page.locator('#legend-classes li').first()).toHaveText('2/2 ehtoa täyttyy');
    await expect(page.locator('#legend-note')).toHaveText(
      /Asuntojen mediaanirakennusvuosi, \d{4}: vähintään 1990\s+Tuleva tarjonta, % asuntokannasta, \d{4}: vähintään 3\s%/,
    );
    await expect(page.locator('#legend-source')).toHaveText(
      'Rakennustiedot: Ryhti, Suomen ympäristökeskus, CC BY 4.0',
    );
    await expect.poll(() => hash(page)).toContain('s=building_year_median:1990-,supply_share:3-&');
    // With a Statistics Finland figure too, both sources are named.
    await page.locator('#g-income-on').check();
    await expect(page.locator('#legend-source')).toHaveText(
      /Tilastokeskus, taulukot 12f1, CC BY 4\.0\. Rakennustiedot: Ryhti/,
    );
    expect(session.errors).toEqual([]);
  });

  test('Failed value file: the Tulot group shows an error, the other condition is counted', async ({
    page,
  }) => {
    await page.route('**/data/m/income_median-*', (route) => route.fulfill({ status: 500 }));
    const session = await openMap(page, `${PRICE_INCOME}&${JYVASKYLA}`);
    await expect(group(page, 'income').locator('.sgroup-error')).toBeVisible();
    await expect(group(page, 'prices').locator('.sgroup-error')).toBeHidden();
    await expect(heading(page)).toHaveText('1 ehto');
    expect(session.errors).toEqual([]);
  });

  test('conditions mode passes the accessibility scan', async ({ page }) => {
    await openMap(page, `${PRICE_INCOME}&shops=5&${JYVASKYLA}`);
    await expect(heading(page)).toHaveText('3 ehtoa');
    await waitForIdle(page);
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

test.describe('conditions on a phone', () => {
  test('Conditions on a phone: the bar says 2 ehtoa with the steps, and leaves 75 % to the map', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 412, height: 839 });
    await openMap(page, JYVASKYLA);
    await page.locator('#controls-toggle').click();
    await page.locator('#g-income-on').check();
    await page.locator('#g-income-range-min').fill('26606');
    await page.locator('#g-income-range-min').press('Enter');
    await page.locator('#controls-toggle').click();
    await expect(page.locator('#controls')).toBeHidden();
    await expect(page.locator('#summary')).toHaveText('2 ehtoa');
    await expect(page.locator('#legend-strip .strip-swatches span')).toHaveCount(4);
    const panel = await page.locator('#panel').boundingBox();
    expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThanOrEqual(839 * 0.25);
  });
});
