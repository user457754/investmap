// Browser tests of the table view of all areas, against the built site. Every request to another
// host is aborted, as in map.spec.ts. Most tests run on a desktop screen; one group runs on the
// default phone project.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import {
  addCondition,
  colour,
  dwelling,
  open,
  openControls,
  openTab,
  PNO,
  setLimit,
} from './controls.ts';
import { SOURCE_ID, SOURCE_LAYER } from '../src/map/style.ts';

const TABLE_CHUNK = /\/assets\/view-[\w-]+\.js$/;
const DESKTOP = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};

interface TableMap {
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getFeatureState(feature: { source: string; sourceLayer: string; id: number }): {
    selected?: boolean;
  };
}

type E2eWindow = {
  __investmap?: { map: TableMap; timing: { lastTableMs: number } };
};

interface Session {
  errors: string[];
  tableRequests: () => string[];
}

async function openMap(page: Page, link = PNO): Promise<Session> {
  const { errors, requests } = await open(page, link);
  return { errors, tableRequests: () => requests.filter((path) => TABLE_CHUNK.test(path)) };
}

const tableButton = (page: Page) => page.getByRole('button', { name: 'Taulukko', exact: true });
const mapButton = (page: Page) => page.getByRole('button', { name: 'Näytä kartta' });
const tableView = (page: Page) => page.locator('#table-view');
const heading = (page: Page) => page.locator('#table-heading');
const rows = (page: Page) => page.locator('#table-view tbody tr');
const header = (page: Page, name: string) =>
  page
    .locator('#table-view thead th')
    .filter({ has: page.getByRole('button', { name, exact: true }) });
const sortButton = (page: Page, name: string) =>
  page.locator('#table-view thead').getByRole('button', { name, exact: true });
const hash = (page: Page) => page.evaluate(() => location.hash);
/** The cells of one row as text, by its postal code. */
const row = (page: Page, code: string) =>
  page.locator('#table-view tbody tr').filter({ has: page.locator(`button[data-code="${code}"]`) });

function selectedOnMap(page: Page, id: number): Promise<boolean> {
  return page.evaluate(
    ({ id, source, sourceLayer }) =>
      (window as unknown as E2eWindow).__investmap?.map.getFeatureState({ source, sourceLayer, id })
        .selected === true,
    { id, source: SOURCE_ID, sourceLayer: SOURCE_LAYER },
  );
}

async function openTable(page: Page): Promise<void> {
  await tableButton(page).click();
  await expect(tableView(page)).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
}

/** Chooses quarterly data with the keyboard: the arrow key moves from the yearly radio button. */
async function chooseQuarterly(page: Page): Promise<void> {
  const frequency = page.locator('#controls .frequency');
  await frequency.locator('input[value="year"]').focus();
  await page.keyboard.press('ArrowRight');
  await expect(frequency.locator('input[value="quarter"]')).toBeChecked();
}

test.describe('table on a desktop', () => {
  test.use(DESKTOP);

  test('Start-up does not load the table; opening it lists every area and focuses its heading', async ({
    page,
  }) => {
    const session = await openMap(page);
    expect(session.tableRequests()).toEqual([]);
    await openTable(page);
    expect(session.tableRequests()).toHaveLength(1);
    await expect(heading(page)).toBeFocused();
    await expect(page.locator('#map')).toBeHidden();
    const total = await page.evaluate(
      () => document.querySelectorAll('#table-view tbody tr').length,
    );
    expect(total).toBeGreaterThan(3000);
    await expect(page.locator('#table-view caption')).toContainText(
      'Neliöhinta, kerrostalokaksiot, 2025',
    );
    const n = new Intl.NumberFormat('fi-FI').format(total);
    await expect(page.locator('#table-view .table-count')).toHaveText(`${n} / ${n} aluetta`);
    // Opens sorted by postal code, ascending.
    await expect(header(page, 'Postinumero')).toHaveAttribute('aria-sort', 'ascending');
    await expect(rows(page).first().locator('th')).toHaveText('00100');
    expect(
      await page.evaluate(() => (window as unknown as E2eWindow).__investmap?.timing.lastTableMs),
    ).toBeLessThan(300);
    expect(session.errors).toEqual([]);
  });

  test('Back to the map: same position, focus on the Taulukko button, hash without view', async ({
    page,
  }) => {
    await openMap(page, `${PNO}&map=11/62.2420/25.7470`);
    const before = await hash(page);
    const length = await page.evaluate(() => history.length);
    await openTable(page);
    expect(await hash(page)).toContain('view=table');
    await mapButton(page).click();
    await expect(page.locator('#map')).toBeVisible();
    await expect(tableView(page)).toBeHidden();
    await expect(tableButton(page)).toBeFocused();
    expect(await hash(page)).toBe(before);
    expect(await page.evaluate(() => history.length)).toBe(length);
  });

  test('Price not published: "Ei julkaistu" with the transactions count; a missing price "Ei tietoa"', async ({
    page,
  }) => {
    await openMap(page);
    await openTable(page);
    await expect(header(page, 'Kauppoja')).toBeVisible();
    await expect(row(page, '00310').locator('td').nth(2)).toHaveText('Ei julkaistu');
    await expect(row(page, '00310').locator('td').nth(3)).toHaveText('3 kpl');
    await expect(row(page, '40100').locator('td').nth(2)).toHaveText('2 716 €/m²');
    await expect(row(page, '40100').locator('td').nth(3)).toHaveText('179 kpl');
    // Population has no transactions column, and a value of every area.
    await colour(page).selectOption('population');
    await expect(page.locator('#table-view caption')).toContainText('Asukkaat');
    await expect(header(page, 'Kauppoja')).toHaveCount(0);
  });

  test('The table shows the statistic on the map, and conditions leave out no row', async ({
    page,
  }) => {
    test.slow();
    await openMap(page, `${PNO}&f=income_median:26606-&view=table`);
    const caption = page.locator('#table-view caption');
    const count = page.locator('#table-view .table-count');
    await expect(caption).toContainText('Neliöhinta, kerrostalokaksiot, 2025');
    const all = (await count.textContent()) ?? '';
    expect(all).toMatch(/^(\d\s\d{3}) \/ \1 aluetta$/);
    await addCondition(page, 'population');
    await setLimit(page, 'population', 'min', '5000');
    await expect(caption).toContainText('Neliöhinta, kerrostalokaksiot, 2025');
    await expect(count).toHaveText(all);
    await colour(page).selectOption('income_median');
    await expect(caption).toContainText('Mediaanitulot, 2024');
    await expect(count).toHaveText(all);
  });

  test('Another tab: the open table lists its areas', async ({ page }) => {
    const manifest = (await (await page.request.get('/data-manifest.json')).json()) as object;
    test.skip(!('kunta' in manifest), 'the build has no municipality series');
    test.slow();
    await openMap(page, '');
    await openTable(page);
    await expect(header(page, 'Kuntanumero')).toHaveAttribute('aria-sort', 'ascending');
    await openTab(page, 'pno');
    await expect(header(page, 'Postinumero')).toHaveAttribute('aria-sort', 'ascending');
    await expect(rows(page).first().locator('th')).toHaveText('00100');
  });

  test('The table follows the dwelling type and the quarterly period, without closing', async ({
    page,
  }) => {
    // Three selection changes, each refilling about 3,000 rows.
    test.slow();
    await openMap(page);
    await openTable(page);
    await dwelling(page).selectOption('row');
    await expect(page.locator('#table-view caption')).toContainText('Neliöhinta, rivitalot, 2025');
    await expect(tableView(page)).toBeVisible();

    await dwelling(page).selectOption('flat2');
    await chooseQuarterly(page);
    await expect(page.locator('#table-view caption')).toContainText('2026 Q3 (ennakko)');
    await expect(header(page, 'Hinta-alue')).toBeVisible();
    const jkl = row(page, '40100');
    await expect(jkl.locator('td').nth(2)).toHaveText('Jyväskylä 1');
    await expect(jkl.locator('td').nth(3)).toContainText('(alueen arvo, ennakkotieto)');
    // A rural area lies outside every price area.
    await page.locator('#table-filter').fill('99800');
    await expect(rows(page)).toHaveCount(1);
    await expect(row(page, '99800').locator('td').nth(3)).toHaveText('Ei hinta-alueella');
  });

  test('Sorting: the most expensive first, rows without a price last; names in Finnish order', async ({
    page,
  }) => {
    await openMap(page);
    await openTable(page);
    const price = sortButton(page, 'Neliöhinta');
    await price.click();
    await expect(header(page, 'Neliöhinta')).toHaveAttribute('aria-sort', 'ascending');
    expect(await header(page, 'Postinumero').getAttribute('aria-sort')).toBeNull();
    await price.click();
    await expect(header(page, 'Neliöhinta')).toHaveAttribute('aria-sort', 'descending');
    await expect(price).toBeFocused();
    await expect(rows(page).first().locator('th')).toHaveText('00140');
    await expect(rows(page).last().locator('td').nth(2)).toHaveText(/^Ei (tietoa|julkaistu)$/);

    await sortButton(page, 'Alue').click();
    const names = await page.evaluate(() =>
      [...document.querySelectorAll('#table-view tbody tr td:first-of-type')].map(
        (td) => td.textContent ?? '',
      ),
    );
    const firstUmlaut = names.findIndex((n) => /^[ÄÖÅ]/.test(n));
    const lastY = names.findLastIndex((n) => /^[YZ]/.test(n));
    expect(lastY).toBeGreaterThan(0);
    expect(firstUmlaut).toBeGreaterThan(lastY);
  });

  test('Filtering: by folded municipality with a count, and an empty result', async ({ page }) => {
    await openMap(page);
    await openTable(page);
    await page.locator('#table-filter').fill('jyvaskyla');
    await expect(page.locator('#table-view .table-count')).toHaveText(/^36 \/ \d[\d\s]* aluetta$/);
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll('#table-view tbody tr td:nth-of-type(2)')].every(
          (td) => td.textContent === 'Jyväskylä',
        ),
      ),
    ).toBe(true);
    // Filtering keeps the chosen sort.
    await sortButton(page, 'Postinumero').click();
    await expect(rows(page).first().locator('th')).not.toHaveText('40100');
    await page.locator('#table-filter').fill('zzzz');
    await expect(rows(page)).toHaveCount(0);
    await expect(page.locator('#table-view .table-empty')).toBeVisible();
    await expect(page.locator('#table-view .table-count')).toHaveText(/^0 \//);
  });

  test('Selecting 40100: the panel opens, the row is marked, pno is linked, and the map highlights it', async ({
    page,
  }) => {
    await openMap(page);
    await openTable(page);
    await page.locator('#table-filter').fill('40100');
    await page.getByRole('button', { name: 'Valitse 40100 Jyväskylä Keskus, Jyväskylä' }).click();
    await expect(page.locator('#area-panel-list')).toContainText('Jyväskylä Keskus');
    await expect(row(page, '40100')).toHaveAttribute('aria-current', 'true');
    await expect(tableView(page)).toBeVisible();
    expect(await hash(page)).toContain('pno=40100');
    await mapButton(page).click();
    await expect.poll(() => selectedOnMap(page, 40100)).toBe(true);
  });

  test('Keyboard only: open, sort and select an area with Enter', async ({ page }) => {
    await openMap(page);
    await tableButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(heading(page)).toBeFocused();
    await sortButton(page, 'Kunta').focus();
    await page.keyboard.press('Enter');
    await expect(header(page, 'Kunta')).toHaveAttribute('aria-sort', 'ascending');
    await page.locator('#table-filter').focus();
    await page.keyboard.type('40100');
    await expect(rows(page)).toHaveCount(1);
    const select = page.getByRole('button', { name: /^Valitse 40100 / });
    // From the filter past the column headers to the row's button.
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Tab');
      if (await select.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(select).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#area-panel-list')).toContainText('40100');
  });

  test('A link with view=table opens the table; another view value is ignored', async ({
    page,
  }) => {
    const session = await openMap(page, '#v=3&lvl=pno&c=population&view=table&map=8/62.2/25.7');
    await expect(tableView(page)).toBeVisible();
    await expect(page.locator('#map')).toBeHidden();
    await expect(page.locator('#table-view caption')).toContainText('Asukkaat, 2024');
    await expect(header(page, 'Postinumero')).toHaveAttribute('aria-sort', 'ascending');
    await expect
      .poll(() => hash(page))
      .toBe('#v=3&lvl=pno&c=population&view=table&map=8/62.2000/25.7000');
    expect(session.errors).toEqual([]);

    await page.goto('about:blank');
    await openMap(page, '#v=3&lvl=pno&c=population&view=chart');
    await expect(page.locator('#map')).toBeVisible();
    await expect(tableView(page)).toBeHidden();
    expect(await hash(page)).not.toContain('view');
  });

  test('A failed load keeps the map and shows an error beside the button', async ({ page }) => {
    await page.route(TABLE_CHUNK, (route) => route.abort());
    await openMap(page);
    await tableButton(page).click();
    await expect(page.locator('#table-error')).toHaveText(
      'Taulukkoa ei voitu ladata. Yritä uudelleen.',
    );
    await expect(page.locator('#map')).toBeVisible();
    await expect(tableView(page)).toBeHidden();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`No axe violations with the table open (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await openMap(page);
      await openTable(page);
      await page.locator('#table-filter').fill('jyväskylä');
      await expect(rows(page)).toHaveCount(36);
      const scan = await new AxeBuilder({ page }).analyze();
      expect(scan.violations).toEqual([]);
    });
  }
});

test.describe('table on a phone', () => {
  test('Opening from Valinnat folds the panel; the table fills the space below it', async ({
    page,
  }) => {
    await openMap(page);
    await openControls(page);
    await tableButton(page).click();
    await expect(tableView(page)).toBeVisible();
    await expect(page.locator('#controls-toggle')).toHaveAttribute('aria-expanded', 'false');
    await expect(mapButton(page)).toBeInViewport({ ratio: 1 });
    await expect(heading(page)).toBeFocused();
    const panel = await page.locator('#panel').boundingBox();
    const view = await tableView(page).boundingBox();
    expect(view?.y ?? 0).toBeGreaterThanOrEqual((panel?.y ?? 0) + (panel?.height ?? 0) - 1);

    // Back on the map, focus goes to the Valinnat button, since Taulukko is folded away.
    await mapButton(page).click();
    await expect(page.locator('#map')).toBeVisible();
    await expect(page.locator('#controls-toggle')).toBeFocused();
  });

  test('No axe violations with the table open on a phone', async ({ page }) => {
    await openMap(page);
    await openControls(page);
    await openTable(page);
    await page.locator('#table-filter').fill('40100');
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations).toEqual([]);
  });
});
