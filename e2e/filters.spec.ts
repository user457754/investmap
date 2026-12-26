// Browser tests of the conditions, against the built site. Every request to another host is
// aborted, so the map uses the fallback style. Most tests run on a desktop screen; the
// narrow-layout ones on the default phone project.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { COVER_COLOUR, COVER_OPACITY } from '../src/distance-layers/style.ts';
import { FILL_LAYER, NO_DATA_LAYER } from '../src/map/style.ts';
import {
  addCondition,
  card,
  cards,
  cardToggle,
  closeControls,
  colour,
  dwelling,
  hash,
  heading,
  idle,
  layerIds,
  limit,
  open,
  openCard,
  openControls,
  PNO,
  removeButton,
  setLimit,
  SLOW,
} from './controls.ts';

const CONDITIONS_CHUNK = /\/assets\/conditions-view-[\w-]+\.js$/;
const DESKTOP = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};
const JYVASKYLA = 'map=11.3/62.2350/25.7600';
/** Two-room flats at most 2 500 €/m² and median income at least 26 606 €. */
const PRICE_INCOME = `${PNO}&f=price_m2.flat2:-2500,income_median:26606-`;
const SIX =
  `${PNO}&f=price_m2.flat2:-2500,rent_m2.all.q:-20,population:500-,income_median:26606-,` +
  `households_children_share:22.2-,dwellings:200-&${JYVASKYLA}`;

interface FilterMap {
  getFilter(id: string): unknown;
  getPaintProperty(id: string, name: string): unknown;
}
type E2eWindow = { __investmap?: { map: FilterMap; timing: { lastApplyMs: number } } };

const empty = (page: Page) => page.locator('#cond-empty');
const count = (page: Page) => page.locator('#cond-count');
const legendItems = (page: Page) => page.locator('#legend-classes li');
const paint = (page: Page, layer: string, name: string) =>
  page.evaluate(
    ([l, n]) =>
      (window as unknown as E2eWindow).__investmap?.map.getPaintProperty(l as string, n as string),
    [layer, name],
  );
/** The feature ids that the cover over the areas that miss a statistic is drawn on. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const filter = (window as unknown as E2eWindow).__investmap?.map.getFilter('cond-cover');
    return Array.isArray(filter) ? (filter[2] as number[]) : [];
  });
const headings = (page: Page) =>
  page
    .locator('#cond-add optgroup')
    .evaluateAll((groups) => groups.map((g) => (g as HTMLOptGroupElement).label));
/** The entries under one heading of the menu. */
const under = (page: Page, label: string) =>
  page.locator(`#cond-add optgroup[label="${label}"] option`);

async function needsBuildings(page: Page): Promise<void> {
  const response = await page.request.get('/data-manifest.json');
  const { metrics } = (await response.json()) as { metrics: Record<string, unknown> };
  test.skip(!('building_year_median' in metrics), 'the site has no building release');
}

test.describe('conditions on a desktop', () => {
  test.use(DESKTOP);

  test('No conditions: only the menu and what it does, and no conditions code', async ({
    page,
  }) => {
    const session = await open(page);
    await expect(cards(page)).toHaveCount(0);
    await expect(empty(page)).toBeVisible();
    await expect(count(page)).toBeEmpty();
    expect(session.requests.filter((p) => CONDITIONS_CHUNK.test(p))).toEqual([]);
    expect(await layerIds(page)).not.toContain('cond-cover');
    expect(session.errors).toEqual([]);
  });

  test('The menus: every heading in order, and the distance layers only among the conditions', async ({
    page,
  }) => {
    await open(page);
    expect(await headings(page)).toEqual([
      'Hinnat ja vuokrat',
      'Kysyntä',
      'Julkinen liikenne',
      'Turvallisuus',
    ]);
    await expect(under(page, 'Julkinen liikenne')).toHaveText(['Juna-asemat']);

    await page.goto('about:blank');
    await open(page, PNO);
    expect(await headings(page)).toEqual([
      'Hinnat ja vuokrat',
      'Kysyntä',
      'Asunnot ja rakentaminen',
      'Palvelut',
      'Julkinen liikenne',
    ]);
    await expect(under(page, 'Palvelut')).toHaveText([
      'Ruokakaupat',
      'Peruskoulut',
      'Lukiot',
      'Päiväkodit',
    ]);
    await expect(under(page, 'Julkinen liikenne')).toHaveText([
      'Juna-asemat',
      'Metroasemat',
      'Raitiovaunupysäkit',
      'Bussipysäkit',
    ]);
    await expect(colour(page).locator('option[value="shops"]')).toHaveCount(0);
  });

  test('Adding: the condition opens with the focus and changes nothing before it has a limit', async ({
    page,
  }) => {
    const session = await open(page, `${PNO}&${JYVASKYLA}`);
    await addCondition(page, 'income_median');
    await expect(cardToggle(page, 'income_median')).toBeFocused();
    await expect(card(page, 'income_median')).toContainText('ei rajaa');
    await expect(card(page, 'income_median')).toContainText('Uusin tieto: 2024');
    await expect(limit(page, 'income_median', 'min')).toHaveValue('');
    await expect(empty(page)).toBeHidden();
    await idle(page);
    expect(await layerIds(page)).not.toContain('cond-cover');
    await expect(legendItems(page)).toHaveCount(6);
    await expect(count(page)).toBeEmpty();
    await expect.poll(() => hash(page)).toContain('&f=income_median&');

    await setLimit(page, 'income_median', 'min', '26606');
    await expect(cardToggle(page, 'income_median')).toHaveText(
      /Mediaanitulot\s+vähintään 26\s606 €\/v/,
    );
    // The statistic on the map stays, and so do its classes; two entries explain the rest.
    await expect(heading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
    await expect(legendItems(page)).toHaveCount(8);
    await expect(legendItems(page).nth(6)).toHaveText('Haalea: jokin ehto ei täyty');
    await expect(legendItems(page).nth(7)).toHaveText('Reunaviiva: kaikki ehdot täyttyvät');
    await expect(count(page)).toHaveText(/^[\d\s]+ \/ 3\s\d{3} aluetta täyttää ehdot$/);
    await expect.poll(() => hash(page)).toContain('&f=income_median:26606-&');
    expect(session.requests.some((p) => CONDITIONS_CHUNK.test(p))).toBe(true);
    expect(session.errors).toEqual([]);
  });

  test('Two of one group, one open at a time, and each removed on its own', async ({ page }) => {
    await open(page, `${PNO}&${JYVASKYLA}`);
    await addCondition(page, 'income_mean');
    await setLimit(page, 'income_mean', 'min', '25000');
    await addCondition(page, 'income_median');
    await setLimit(page, 'income_median', 'min', '24000');
    await addCondition(page, 'population_change');
    await expect(cards(page)).toHaveCount(3);
    await expect(cardToggle(page, 'income_mean')).toHaveAttribute('aria-expanded', 'false');
    await expect(cardToggle(page, 'income_median')).toHaveAttribute('aria-expanded', 'false');
    await expect
      .poll(() => hash(page))
      .toContain('&f=income_mean:25000-,income_median:24000-,population_change&');

    const both = (await covered(page)).length;
    // The focus goes to the next condition, and after the last one to the menu.
    await removeButton(page, 'income_mean').click();
    await expect(cardToggle(page, 'income_median')).toBeFocused();
    await expect.poll(async () => (await covered(page)).length).toBeLessThan(both);
    await removeButton(page, 'income_median').click();
    await removeButton(page, 'population_change').click();
    await expect(page.locator('#cond-add')).toBeFocused();
    await expect(cards(page)).toHaveCount(0);
    await expect(legendItems(page)).toHaveCount(6);
    await idle(page);
    expect(await layerIds(page)).not.toContain('cond-cover');
    await expect.poll(() => hash(page)).toBe(`${PNO}&${JYVASKYLA}`);
  });

  test('The same statistic twice: only with another dwelling type', async ({ page }) => {
    await open(page, `${PNO}&${JYVASKYLA}`);
    await addCondition(page, 'price_m2', 'price_m2.flat2');
    await setLimit(page, 'price_m2.flat2', 'max', '4500');
    await page.locator('#cond-add').selectOption('price_m2');
    await expect(cards(page)).toHaveCount(2);
    const second = cards(page).nth(1);
    await expect(second).not.toHaveAttribute('data-key', 'price_m2.flat2');
    // The type that the first condition has cannot be chosen for the second.
    await expect(second.locator('select option[value="flat2"]')).toBeDisabled();
  });

  test('Changing the colour keeps the conditions, and the same areas fade', async ({ page }) => {
    await open(page, `${PRICE_INCOME}&${JYVASKYLA}`);
    await expect.poll(async () => (await covered(page)).length, SLOW).toBeGreaterThan(0);
    const before = await covered(page);
    await colour(page).selectOption('population');
    await expect(heading(page)).toHaveText('Asukkaat, 2024');
    await expect(cards(page)).toHaveCount(2);
    expect(await covered(page)).toEqual(before);
    await expect
      .poll(() => hash(page))
      .toContain('&c=population&f=price_m2.flat2:-2500,income_median:26606-&');
  });

  test('Keyboard range: the left arrow lowers the upper limit by a step, read with €/m²', async ({
    page,
  }) => {
    await open(page, `${PNO}&f=price_m2.flat2&${JYVASKYLA}`);
    const key = 'price_m2.flat2';
    await openCard(page, key);
    const upper = limit(page, key, 'upper');
    const top = Number(await upper.getAttribute('max'));
    const step = Number(await upper.getAttribute('step'));
    await upper.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(upper).toHaveValue(String(top - step));
    await expect(upper).toHaveAttribute('aria-valuetext', /€\/m²$/);
    await expect(upper).toBeFocused();
    // The field shows the limit in Finnish format, e.g. 8 100.
    await expect(limit(page, key, 'max')).toHaveValue(
      new Intl.NumberFormat('fi-FI').format(top - step),
    );
    await expect(card(page, key).locator('.srange-count')).toHaveText(/^\d+ \/ 455 aluetta$/);
    await expect.poll(() => hash(page)).toContain(`f=price_m2.flat2:-${String(top - step)}&`);
  });

  test('Setting a maximum price: typed in Finnish format, the count and the announcement follow', async ({
    page,
  }) => {
    await open(page, `${PNO}&f=price_m2.flat2&${JYVASKYLA}`);
    const key = 'price_m2.flat2';
    await openCard(page, key);
    await expect(card(page, key).getByLabel('Enintään, €/m²')).toBeVisible();
    await setLimit(page, key, 'max', '2 500');
    const within = card(page, key).locator('.srange-count');
    await expect(within).toHaveText(/^\d+ \/ 455 aluetta$/);
    const n = Number((await within.textContent())?.split(' ')[0]);
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(455);
    await expect(card(page, key).locator('.range [aria-live]')).toHaveText(
      `Rajojen sisällä ${String(n)} aluetta 455 alueesta`,
    );
    // An area without a price misses the condition, so only those within the range match.
    await expect(count(page)).toHaveText(new RegExp(`^${String(n)} / 3\\s\\d{3} aluetta`));
    await expect.poll(() => hash(page)).toContain('f=price_m2.flat2:-2500&');
    // A new dwelling type resets the range, and leaves the colour as it is.
    await card(page, key).locator('select').selectOption('row');
    await expect(limit(page, 'price_m2.row', 'max')).toHaveValue('');
    await expect(cardToggle(page, 'price_m2.row')).toHaveAttribute('aria-expanded', 'true');
    await expect(dwelling(page)).toHaveValue('flat2');
    await expect.poll(() => hash(page)).toContain('c=price_m2.flat2&f=price_m2.row&');
  });

  test('Price, income and shops: one cover below the borders, the class colours as they were', async ({
    page,
  }) => {
    const session = await open(page, `${PNO}&${JYVASKYLA}`);
    const colours = await paint(page, FILL_LAYER, 'fill-color');
    await page.goto('about:blank');
    await open(page, `${PRICE_INCOME}&shops=5&${JYVASKYLA}`);
    await expect(cards(page)).toHaveCount(3);
    await expect(card(page, 'shops')).toHaveText(/Ruokakauppa\s+alle 5 km tietä pitkin/);
    await expect(count(page)).toHaveText(
      /aluetta täyttää tilastoehdot \(etäisyydet eivät ole mukana luvussa\)$/,
      SLOW,
    );
    await expect.poll(() => layerIds(page), SLOW).toContain('cond-edge');
    const ids = await layerIds(page);
    const at = (id: string) => ids.indexOf(id);
    expect(at(FILL_LAYER)).toBeGreaterThan(-1);
    expect(at(NO_DATA_LAYER)).toBeGreaterThan(at(FILL_LAYER));
    for (const cover of ['cond-cover', 'shops-cover']) {
      expect(at(cover)).toBeGreaterThan(at(NO_DATA_LAYER));
      expect(at('pno-line')).toBeGreaterThan(at(cover));
      expect(await paint(page, cover, 'fill-color')).toBe(COVER_COLOUR);
      expect(await paint(page, cover, 'fill-opacity')).toBe(COVER_OPACITY);
    }
    expect(at('cond-edge')).toBeGreaterThan(at('pno-line'));
    expect(at('shops-dot')).toBeGreaterThan(at('cond-edge'));
    expect(await paint(page, FILL_LAYER, 'fill-color')).toEqual(colours);

    // Without the shops the outline is on the areas themselves.
    await removeButton(page, 'shops').click();
    await idle(page);
    await expect.poll(() => layerIds(page)).toContain('cond-outline');
    expect(await layerIds(page)).not.toContain('cond-edge');
    expect(session.errors).toEqual([]);
  });

  test('An area that misses three limits is under one cover, like one that misses one', async ({
    page,
  }) => {
    await open(
      page,
      `${PNO}&f=population:20000-,income_median:90000-,dwellings:20000-&${JYVASKYLA}`,
    );
    await expect.poll(async () => (await covered(page)).length, SLOW).toBeGreaterThan(2900);
    const ids = await covered(page);
    expect(new Set(ids).size).toBe(ids.length);
    expect((await layerIds(page)).filter((id) => /cover/.test(id))).toEqual(['cond-cover']);
  });

  test('Six conditions: a range change redraws the map in under 300 ms', async ({ page }) => {
    await open(page, SIX);
    await expect(cards(page)).toHaveCount(6);
    await expect(page.locator('#cond-list > li[aria-busy]')).toHaveCount(0, SLOW);
    await openCard(page, 'price_m2.flat2');
    await limit(page, 'price_m2.flat2', 'upper').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(cardToggle(page, 'price_m2.flat2')).not.toHaveText(/2\s500/);
    await idle(page);
    const ms = await page.evaluate(
      () => (window as unknown as E2eWindow).__investmap?.timing.lastApplyMs,
    );
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThan(300);
  });

  test('Conditions in the area panel: 40270 Palokka with price, income and shops', async ({
    page,
  }) => {
    await open(
      page,
      `${PNO}&f=price_m2.flat2:-1857,income_median:26606-,population:1-&shops=5&pno=40270`,
    );
    const list = page.locator('#area-panel-list');
    await expect(list).toContainText('40270');
    // First the value on the map, then every condition.
    await expect(list).toHaveText(
      /Neliöhinta, kerrostalokaksiot, 2025\s*1\s970 €\/m²\s*Neliöhinta, kerrostalokaksiot, 2025: enintään 1\s857 €\/m²\s*ei täyty \(1\s970 €\/m²\)\s*Mediaanitulot, 2024: vähintään 26\s606 €\/v\s*täyttyy \([\d\s]+ €\/v\)\s*Asukkaat, 2024: vähintään 1 hlö\s*täyttyy \([\d\s]+ hlö\)\s*Ruokakauppa alle 5 km tietä pitkin\s*kartalla/,
      SLOW,
    );
    // The key figures follow.
    await expect(page.locator('#area-panel')).toContainText('Asukkaat');
  });

  test('Building year and supply: two conditions with their limits, and Ryhti as the source', async ({
    page,
  }) => {
    // Three redraws take about 30 s on a slow machine.
    test.setTimeout(60_000);
    await needsBuildings(page);
    const session = await open(page, `#v=3&lvl=pno&c=supply_share&${JYVASKYLA}`);
    await addCondition(page, 'building_year_median');
    await setLimit(page, 'building_year_median', 'min', '1990');
    // A year has no thousands separator.
    await expect(limit(page, 'building_year_median', 'min')).toHaveValue('1990');
    await expect(cardToggle(page, 'building_year_median')).toHaveText(
      /Asuntojen mediaanirakennusvuosi\s+vähintään 1990/,
    );
    await addCondition(page, 'supply_share');
    await setLimit(page, 'supply_share', 'min', '3');
    await expect(cardToggle(page, 'supply_share')).toHaveText(
      /Tuleva tarjonta, % asuntokannasta\s+vähintään 3\s%/,
    );
    const within = await card(page, 'supply_share').locator('.srange-count').textContent();
    const [met = 0, total = 0] = (within ?? '')
      .split('/')
      .map((part) => Number(part.replace(/\D/g, '')));
    expect(met).toBeGreaterThan(0);
    expect(met).toBeLessThan(total);
    await expect.poll(() => hash(page)).toContain('f=building_year_median:1990-,supply_share:3-&');

    // The popup has each statistic once.
    await page.locator('#info-open').click();
    await expect(page.locator('#info dt')).toHaveCount(2);
    await expect(page.locator('#info dd').first()).toContainText('Ryhti, Suomen ympäristökeskus');
    expect(session.errors).toEqual([]);
  });

  test('Failed value file: its condition shows an error, and the other one is applied', async ({
    page,
  }) => {
    let fail = true;
    await page.route('**/data/m/income_median-*', (route) =>
      fail ? route.fulfill({ status: 500 }) : route.fallback(),
    );
    const session = await open(page, `${PRICE_INCOME}&${JYVASKYLA}`);
    await expect(card(page, 'income_median').getByRole('alert')).toContainText('epäonnistui');
    await expect(card(page, 'price_m2.flat2').getByRole('alert')).toBeHidden();
    await expect.poll(async () => (await covered(page)).length).toBeGreaterThan(0);
    const one = (await covered(page)).length;

    // Opening it tries again.
    fail = false;
    await openCard(page, 'income_median');
    await expect(card(page, 'income_median').getByRole('alert')).toBeHidden();
    await expect.poll(async () => (await covered(page)).length).toBeGreaterThan(one);
    expect(session.errors).toEqual([]);
  });

  test('A quarterly condition beside a yearly colour', async ({ page }) => {
    await open(page, `${PNO}&f=price_m2.flat2&${JYVASKYLA}`);
    await openCard(page, 'price_m2.flat2');
    await card(page, 'price_m2.flat2').locator('input[value="quarter"]').check();
    const key = 'price_m2.flat2.q';
    await expect(card(page, key)).toContainText('Uusin tieto: 2026 Q3 (ennakko)');
    await expect(cardToggle(page, key)).toContainText('neljännesvuosittain');
    await expect(heading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`a panel with conditions passes the accessibility scan (${colorScheme})`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await page.emulateMedia({ colorScheme });
      await open(page, `${PRICE_INCOME}&shops=5&${JYVASKYLA}`);
      await openCard(page, 'income_median');
      await expect(limit(page, 'income_median', 'min')).toBeVisible();
      await idle(page);
      const scan = await new AxeBuilder({ page }).analyze();
      expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });
  }
});

test.describe('conditions on a phone', () => {
  test.use({ viewport: { width: 412, height: 839 } });

  test('Conditions on a phone: the bar keeps the price and adds 1 ehto, and leaves 75 % to the map', async ({
    page,
  }) => {
    await open(page, `${PNO}&${JYVASKYLA}`);
    await openControls(page);
    await addCondition(page, 'income_median');
    await setLimit(page, 'income_median', 'min', '26606');
    await closeControls(page);
    await expect(page.locator('#controls')).toBeHidden();
    await expect(page.locator('#summary-name')).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
    await expect(page.locator('#summary-count')).toHaveText('1 ehto');
    await expect(page.locator('#strip-swatches span')).toHaveCount(5);
    const panel = await page.locator('#panel').boundingBox();
    expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThanOrEqual(839 * 0.25);
  });

  test('The longest name is cut, and the number of conditions stays in sight', async ({ page }) => {
    await open(
      page,
      '#v=3&lvl=kunta&c=crime_rate&f=pop_change:0-,crime_rate:-80,price_m2.all:-3000',
    );
    const chosen = page.locator('#summary-count');
    await expect(chosen).toHaveText('3 ehtoa', SLOW);
    // The longest title of the municipalities' statistics.
    const cut = await page.locator('#summary-name').evaluate((name) => {
      name.textContent =
        'Vuokra €/m² (vapaarahoitteinen), kerrostalojen kolmiot ja isommat, 2026 Q3';
      return name.scrollWidth > name.clientWidth;
    });
    expect(cut).toBe(true);
    await expect(chosen).toBeInViewport({ ratio: 1 });
    const box = await chosen.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 999)).toBeLessThanOrEqual(412);
  });
});
