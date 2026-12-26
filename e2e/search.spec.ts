// Browser tests of the area search box, against the built site. Every request to another host is
// aborted, as in map.spec.ts. The default project is a phone; one test runs on a desktop screen.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { idle, open, PNO } from './controls.ts';
import { SOURCE_ID, SOURCE_LAYER } from '../src/map/style.ts';

const JYVASKYLA_KESKUS: [number, number] = [25.7473, 62.2416];
const SEARCH_FILE = /\/data\/search\.[0-9a-f]{8}\.json$/;

interface SearchMap {
  isMoving(): boolean;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getBounds(): { contains(lngLat: [number, number]): boolean };
  getFeatureState(feature: { source: string; sourceLayer: string; id: number }): {
    selected?: boolean;
  };
}

/** The page's window with the map exposed by ?e2e, typed here without redeclaring the global of
 * map.spec.ts. */
type E2eWindow = { __investmap?: { map: SearchMap } };

interface Session {
  errors: string[];
  searchRequests: () => string[];
}

async function openMap(page: Page, link = PNO): Promise<Session> {
  const { errors, requests } = await open(page, link);
  return { errors, searchRequests: () => requests.filter((path) => SEARCH_FILE.test(path)) };
}

function selectedState(page: Page, id: number): Promise<boolean> {
  return page.evaluate(
    ({ id, source, sourceLayer }) =>
      (window as unknown as E2eWindow).__investmap?.map.getFeatureState({ source, sourceLayer, id })
        .selected === true,
    { id, source: SOURCE_ID, sourceLayer: SOURCE_LAYER },
  );
}

function center(page: Page): Promise<{ lng: number; lat: number } | undefined> {
  return page.evaluate(() => {
    const c = (window as unknown as E2eWindow).__investmap?.map.getCenter();
    return c && { lng: c.lng, lat: c.lat };
  });
}

const input = (page: Page) => page.getByRole('combobox', { name: 'Hae aluetta' });
const options = (page: Page) => page.getByRole('listbox').getByRole('option');

test('the search file loads on first focus, and choosing 40100 shows and frames the area', async ({
  page,
}) => {
  const session = await openMap(page);
  await expect(input(page)).toBeVisible();
  expect(session.searchRequests()).toEqual([]);

  await input(page).focus();
  await expect.poll(() => session.searchRequests().length).toBe(1);
  await input(page).fill('40100');
  await expect(options(page).first()).toHaveText('40100 Jyväskylä Keskus, Jyväskylä');
  await expect(input(page)).toHaveAttribute('aria-expanded', 'true');

  await options(page).first().click();
  await expect(input(page)).toHaveValue('40100 Jyväskylä Keskus');
  await expect(input(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#area-panel-list')).toHaveText(
    /Postinumero\s*40100\s*Alue\s*Jyväskylä Keskus\s*Kunta\s*Jyväskylä/,
  );
  expect(await selectedState(page, 40100)).toBe(true);
  await expect
    .poll(() =>
      page.evaluate((point) => {
        const map = (window as unknown as E2eWindow).__investmap?.map;
        return map !== undefined && !map.isMoving() && map.getBounds().contains(point);
      }, JYVASKYLA_KESKUS),
    )
    .toBe(true);
  expect(
    await page.evaluate(() => (window as unknown as E2eWindow).__investmap?.map.getZoom()),
  ).toBeLessThanOrEqual(12);
  expect(session.searchRequests()).toHaveLength(1);
  expect(session.errors).toEqual([]);
});

test('keyboard: 001, two arrow presses and Enter choose the second suggestion', async ({
  page,
}) => {
  await openMap(page);
  // 001 has nine areas (00100–00190), so the list is full.
  await input(page).fill('001');
  await expect(options(page)).toHaveCount(8);
  const second = (await options(page).nth(1).textContent()) ?? '';
  const code = second.slice(0, 5);
  expect(code).toBe('00120');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(input(page)).toHaveAttribute('aria-activedescendant', /-1$/);
  await page.keyboard.press('Enter');

  await expect(page.locator('#area-panel-list')).toContainText(`Postinumero${code}`);
  expect(await selectedState(page, Number(code))).toBe(true);

  // The choice moves focus to the area panel; Escape closes it and returns focus to the search
  // box. A second Escape there, with text and no list, clears the text.
  await expect(page.locator('#area-panel-heading')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#area-panel')).toBeHidden();
  await expect(input(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input(page)).toHaveValue('');
});

test('Escape closes the list first, then clears the text', async ({ page }) => {
  await openMap(page);
  await input(page).fill('jyväskylä');
  await expect(options(page).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toBeHidden();
  await expect(input(page)).toHaveValue('jyväskylä');
  await page.keyboard.press('Escape');
  await expect(input(page)).toHaveValue('');
});

test('a text that matches nothing says so, and the count is announced', async ({ page }) => {
  await openMap(page);
  await input(page).fill('qqq');
  await expect(page.getByText('Aluetta ei löytynyt.').first()).toBeVisible();
  await expect(page.getByRole('listbox')).toBeHidden();

  await input(page).fill('40100');
  await expect(page.locator('.search-announce')).toHaveText('1 hakutulos.');
});

test('the Swedish name finds 00100, and is shown under the Finnish one', async ({ page }) => {
  await openMap(page);
  await input(page).focus();
  await input(page).fill('helsingfors centrum');
  const first = options(page).first();
  await expect(first).toContainText('00100 Helsinki keskusta - Etu-Töölö, Helsinki');
  await expect(first.locator('[lang="sv"]')).toHaveText('Helsingfors centrum - Främre Tölö');
});

test('the open list passes the accessibility scan and fits the phone screen', async ({ page }) => {
  const session = await openMap(page);
  await input(page).fill('helsinki');
  await expect(options(page)).toHaveCount(8);
  await page.keyboard.press('ArrowDown');

  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  const box = await page.getByRole('listbox').boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.height).toBeLessThanOrEqual(viewport.height / 2 + 1);
  }
  expect(session.errors).toEqual([]);
});

test('without the search file, search still finds codes and chooses without moving the map', async ({
  page,
}) => {
  let fail = true;
  await page.route(SEARCH_FILE, (route) => (fail ? route.abort() : route.fallback()));
  await openMap(page);
  await input(page).focus();
  await expect(page.getByText('Ruotsinkieliset nimet eivät ole nyt haettavissa.')).toBeVisible();

  await input(page).fill('helsingfors');
  await expect(page.getByText('Aluetta ei löytynyt.').first()).toBeVisible();
  await input(page).fill('40100');
  const before = await center(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('#area-panel-list')).toContainText('Jyväskylä Keskus');
  expect(await center(page)).toEqual(before);

  // The next focus tries again.
  fail = false;
  await input(page).blur();
  await input(page).focus();
  await input(page).fill('helsingfors centrum');
  await expect(options(page).first()).toContainText('00100');
  await expect(page.getByText('Ruotsinkieliset nimet eivät ole nyt haettavissa.')).toBeHidden();
});

test('in the tab "Kunnat" a name, a postal code and a place name suggest their municipality once', async ({
  page,
}) => {
  const manifest = (await (await page.request.get('/data-manifest.json')).json()) as object;
  test.skip(!('kunta' in manifest), 'the build has no municipality series');
  const session = await openMap(page, '');
  await input(page).fill('jyväs');
  await expect(options(page).filter({ hasText: 'Jyväskylä' })).toHaveCount(1);
  await expect(options(page).first()).toHaveText('Jyväskylä');
  await input(page).fill('tikkakoski');
  await expect(options(page).first()).toContainText('Jyväskylä');
  await expect(options(page).first()).toContainText('Tikkakoski');
  await input(page).fill('40100');
  await expect(options(page)).toHaveCount(1);
  await options(page).first().click();
  await expect(page.locator('#area-panel-list')).toContainText('Jyväskylä (179)');
  // The map moves to the whole municipality.
  await idle(page);
  const zoom = await page.evaluate(() =>
    (window as unknown as E2eWindow).__investmap?.map.getZoom(),
  );
  expect(zoom).toBeGreaterThan(6);
  expect(zoom).toBeLessThan(10);
  expect(session.errors).toEqual([]);
});

test.describe('on a desktop screen', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });

  test('the search box sits above the controls and a click chooses', async ({ page }) => {
    await openMap(page);
    const searchBox = await page.locator('#search').boundingBox();
    const controls = await page.locator('#controls').boundingBox();
    expect(searchBox && controls && searchBox.y < controls.y).toBe(true);

    await input(page).fill('jyväskylä keskus');
    await options(page).first().click();
    await expect(page.locator('#area-panel-list')).toContainText('40100');
  });
});
