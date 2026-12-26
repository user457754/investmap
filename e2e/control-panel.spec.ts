// Browser tests of the panel itself, against the built site: what it shows first, folding it away,
// the popup of the sources, and accessibility. Every request to another host is aborted, as in
// map.spec.ts.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import {
  addCondition,
  cards,
  hash,
  heading,
  idle,
  layerIds,
  open,
  openControls,
  PNO,
  setLimit,
  SLOW,
} from './controls.ts';

const DESKTOP = {
  viewport: { width: 1366, height: 768 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};
/** Prices with a limit on them and a shop distance. */
const TWO = `${PNO}&f=price_m2.flat2:-2500&shops=5&map=9/62.2416/25.7473`;

const main = (page: Page) => page.locator('main');
const panel = (page: Page) => page.locator('#panel');
const fold = (page: Page) => page.getByRole('button', { name: 'Piilota paneeli' });
const unfold = (page: Page) => page.getByRole('button', { name: 'Näytä paneeli' });
const infoButton = (page: Page) => page.getByRole('button', { name: 'Tietojen lähteet' });
const popup = (page: Page) => page.getByRole('dialog', { name: 'Lähteet' });

async function expectAccessible(page: Page): Promise<void> {
  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test.describe('on a wide screen', () => {
  test.use(DESKTOP);

  test('First view: tabs, search, statistic, legend, conditions and table without scrolling', async ({
    page,
  }) => {
    const { errors } = await open(page);
    for (const id of ['tabs', 'search', 'colour-metric', 'legend', 'conditions', 'table-open']) {
      await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
    }
    expect(await panel(page).evaluate((p) => p.scrollHeight - p.clientHeight)).toBeLessThan(1);
    await expect(cards(page)).toHaveCount(0);
    await expect(page.locator('#cond-empty')).toBeVisible();
    // No source text in the panel, and the attribution in sight.
    await expect(panel(page)).not.toContainText(/Lähde|Tilastokeskus|CC BY/);
    await expect(page.locator('.maplibregl-ctrl-attrib')).toBeInViewport();
    expect(errors).toEqual([]);
  });

  test('Folding: the strip counts the conditions, the legend moves to the map, and nothing else changes', async ({
    page,
  }) => {
    test.slow();
    const { errors } = await open(page, TWO);
    await expect(cards(page)).toHaveCount(2);
    await expect.poll(() => layerIds(page), SLOW).toContain('shops-cover');
    await idle(page);
    const before = [await hash(page), await heading(page).textContent()];
    const layers = await layerIds(page);
    const legend = page.locator('#legend');
    const inPanel = await legend.innerText();
    await expect(fold(page)).toHaveAttribute('aria-expanded', 'true');

    await fold(page).click();
    await expect(panel(page)).toBeHidden();
    await expect(unfold(page)).toBeFocused();
    await expect(unfold(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#strip-count')).toHaveText('2 ehtoa');
    // At the lower left of the map, beside the strip.
    await expect(page.locator('#map-legend #legend')).toBeInViewport({ ratio: 1 });
    expect(await legend.innerText()).toBe(inPanel);
    const box = await legend.boundingBox();
    expect(box?.x ?? 999).toBeLessThan(200);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(768 / 2);
    await expect(infoButton(page)).toBeVisible();
    await idle(page);
    expect([await hash(page), await heading(page).textContent()]).toEqual(before);
    expect((await layerIds(page)).filter((id) => layers.includes(id))).toEqual(layers);

    await unfold(page).click();
    await expect(fold(page)).toBeFocused();
    await expect(page.locator('#strip')).toBeHidden();
    await expect(page.locator('#panel #legend')).toBeVisible();
    await expect(cards(page)).toHaveCount(2);
    expect(await hash(page)).toBe(before[0]);
    expect(errors).toEqual([]);
  });

  test('The strip follows the conditions, and the panel is open after a reload', async ({
    page,
  }) => {
    await open(page, PNO);
    await fold(page).click();
    await expect(page.locator('#strip-count')).toBeEmpty();
    await unfold(page).click();
    await addCondition(page, 'income_median');
    // Without a limit a condition has no effect.
    await expect(page.locator('#strip-count')).toBeEmpty();
    await setLimit(page, 'income_median', 'min', '26606');
    await fold(page).click();
    await expect(page.locator('#strip-count')).toHaveText('1 ehto');
    await page.reload();
    await expect(cards(page)).toHaveCount(1);
    await expect(panel(page)).toBeVisible();
    await expect(main(page)).not.toHaveClass(/folded/);
  });

  test('Info popup: the sources of every statistic in use, by keyboard, also on the map', async ({
    page,
  }) => {
    const { errors } = await open(page, `${PNO}&f=income_median:26606-,price_m2.flat2:-2500`);
    await infoButton(page).focus();
    await page.keyboard.press('Enter');
    await expect(popup(page)).toBeVisible();
    // Each statistic once, though the price is both on the map and a condition.
    await expect(popup(page).locator('dt')).toHaveText([
      'Neliöhinta, kerrostalokaksiot, 2025',
      'Mediaanitulot, 2024',
    ]);
    for (const text of ['13mu', '12f1', 'Tilastokeskus', 'CC BY 4.0']) {
      await expect(popup(page)).toContainText(text);
    }
    await page.keyboard.press('Escape');
    await expect(popup(page)).toBeHidden();
    await expect(infoButton(page)).toBeFocused();

    await fold(page).click();
    await infoButton(page).click();
    await expect(popup(page)).toBeInViewport({ ratio: 1 });
    // A press on the map closes it.
    await page.mouse.click(900, 200);
    await expect(popup(page)).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('Data error: the info button opens the popup without tables', async ({ page }) => {
    await page.route('**/data-manifest.json', (route) => route.fulfill({ status: 500 }));
    await page.goto('/?e2e');
    await expect(page.locator('#status')).toHaveText(/^Karttatietoja ei voitu ladata/);
    await infoButton(page).click();
    await expect(popup(page)).toBeVisible();
    await expect(popup(page).locator('dt')).toHaveCount(0);
    await page.locator('#about-link').click();
    await expect(page.getByRole('dialog', { name: 'Tietoa aineistosta' })).toBeVisible();
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`No axe violations with the panel open and folded (${colorScheme})`, async ({ page }) => {
      test.slow();
      await page.emulateMedia({ colorScheme });
      await open(page, TWO);
      await expect(cards(page)).toHaveCount(2);
      await page.locator('.card-toggle').first().click();
      await expect(page.locator('.range').first()).toBeVisible();
      await expectAccessible(page);
      await fold(page).click();
      await expectAccessible(page);
      await infoButton(page).click();
      await expectAccessible(page);
    });
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 412, height: 839 } });

  test('The popup opens inside the screen, and a tap outside closes it', async ({ page }) => {
    const { errors } = await open(page, TWO);
    await openControls(page);
    await infoButton(page).tap();
    await expect(popup(page)).toBeInViewport({ ratio: 1 });
    await expectAccessible(page);
    const box = await popup(page).boundingBox();
    const y = (box?.y ?? 0) + (box?.height ?? 0) + 40;
    await page.touchscreen.tap(20, y < 800 ? y : (box?.y ?? 60) - 20);
    await expect(popup(page)).toBeHidden();
    // Only the popup: the controls stay open.
    await expect(page.locator('#controls')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('Folded: a long name is cut, and the number of conditions stays in full', async ({
    page,
  }) => {
    await open(
      page,
      '#v=3&lvl=pno&c=dwellings_built_2000_share&f=income_median:26606-,population:100-,households:50-',
    );
    await expect(page.locator('#summary-count')).toHaveText('3 ehtoa', SLOW);
    await expect(page.locator('#summary-count')).toBeInViewport({ ratio: 1 });
    const name = page.locator('#summary-name');
    await expect(name).toContainText('Vuonna 2000');
    expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    const line = await page.locator('#summary').boundingBox();
    expect(line?.height ?? 99).toBeLessThan(40);
    const folded = await panel(page).boundingBox();
    expect((folded?.y ?? 0) + (folded?.height ?? 0)).toBeLessThanOrEqual(839 * 0.25);
    await expect(page.locator('#strip')).toBeHidden();
  });
});
