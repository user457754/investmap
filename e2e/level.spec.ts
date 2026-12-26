// Browser tests of the tabs "Kunnat" and "Postinumeroalueet", against the built site. Every request
// to another host is aborted, as in map.spec.ts. The tests that show the municipalities are skipped
// when the build has none.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { hash, heading, open, openTab, PNO, SLOW, tab } from './controls.ts';

const KUNTA_CHUNK = /^\/assets\/level-[\w-]+\.js$/;
const KUNTA_INDEX = /^\/data\/kunta\.[0-9a-f]{8}\.json$/;
const KUNTA_TILE = /^\/data\/t-kunta-/;
const KUNTA_VALUES = /^\/data\/km\//;
const PNO_TILE = /^\/t\//;
const PNO_VALUES = /^\/data\/m\//;
const DESKTOP = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};

interface LevelMap {
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
}
type E2eWindow = { __investmap?: { map: LevelMap } };

const count = (paths: readonly string[], kind: RegExp) => paths.filter((p) => kind.test(p)).length;
const announcement = (page: Page) => page.locator('#announce');
const error = (page: Page) => page.locator('#level-error');

const where = (page: Page) =>
  page.evaluate(() => {
    const map = (window as unknown as E2eWindow).__investmap?.map;
    return map && { ...map.getCenter(), zoom: map.getZoom() };
  });

async function expectTab(page: Page, chosen: 'kunta' | 'pno'): Promise<void> {
  const other = chosen === 'kunta' ? 'pno' : 'kunta';
  await expect(tab(page, chosen)).toHaveAttribute('aria-selected', 'true', SLOW);
  await expect(tab(page, other)).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('#tabpanel')).toHaveAttribute('aria-labelledby', `tab-${chosen}`);
}

test.describe('without municipality data', () => {
  test.use(DESKTOP);

  test('"Kunnat" is disabled with a note, and every link opens the postal code areas', async ({
    page,
  }) => {
    await page.route('**/data-manifest.json', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      delete json['kunta'];
      await route.fulfill({ response, json });
    });
    const session = await open(page, '#v=3&lvl=kunta&c=price_m2.flat2&pno=40100');
    await expectTab(page, 'pno');
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('40100');
    await expect.poll(() => hash(page)).toMatch(/^#v=3&lvl=pno&c=price_m2\.flat2&pno=40100&map=/);
    await expect(tab(page, 'kunta')).toBeDisabled();
    await expect(tab(page, 'kunta')).toHaveAccessibleDescription('Kuntatiedot tulossa');
    await expect(page.locator('#level-note')).toHaveText('Kuntatiedot tulossa');
    expect(count(session.requests, KUNTA_INDEX)).toBe(0);
    expect(session.errors).toEqual([]);
    const axe = await new AxeBuilder({ page }).include('#panel').analyze();
    expect(axe.violations).toEqual([]);

    // Without a link, too.
    await page.goto('about:blank');
    await open(page);
    await expectTab(page, 'pno');
    await expect(heading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  });
});

test.describe('the tabs', () => {
  test.use(DESKTOP);

  test.beforeEach(async ({ request }) => {
    const manifest = (await (await request.get('/data-manifest.json')).json()) as object;
    test.skip(!('kunta' in manifest), 'the build has no municipality series');
    test.slow();
  });

  test('Without a link "Kunnat" is chosen, and no postal code tile or value file is requested', async ({
    page,
  }) => {
    const { errors, requests } = await open(page);
    await expectTab(page, 'kunta');
    await expect(page.locator('#tabs [role="tab"]')).toHaveText(['Kunnat', 'Postinumeroalueet']);
    expect(count(requests, KUNTA_TILE)).toBeGreaterThan(0);
    expect(count(requests, KUNTA_VALUES)).toBe(1);
    expect(count(requests, PNO_TILE)).toBe(0);
    expect(count(requests, PNO_VALUES)).toBe(0);
    expect(errors).toEqual([]);
  });

  test('A link to the postal code areas requests nothing of the municipalities', async ({
    page,
  }) => {
    const { errors, requests } = await open(page, PNO);
    await expectTab(page, 'pno');
    expect(count(requests, PNO_TILE)).toBeGreaterThan(0);
    for (const kind of [KUNTA_CHUNK, KUNTA_INDEX, KUNTA_TILE, KUNTA_VALUES]) {
      expect(count(requests, kind)).toBe(0);
    }
    expect(errors).toEqual([]);
  });

  test('Opening "Kunnat": loaded on demand, busy meanwhile, announced, and the map stays', async ({
    page,
  }) => {
    let letThrough = () => {};
    const gate = new Promise<void>((resolve) => (letThrough = resolve));
    await page.route(
      (url) => KUNTA_INDEX.test(url.pathname),
      async (route) => {
        await gate;
        await route.fallback();
      },
    );
    const { errors, requests } = await open(page, `${PNO}&map=9/61.5000/23.8000`);
    const before = await where(page);
    await tab(page, 'kunta').click();
    await expect(tab(page, 'kunta')).toHaveAttribute('aria-busy', 'true');
    letThrough();
    await expect(announcement(page)).toHaveText('Taso: Kunnat', SLOW);
    await expect(tab(page, 'kunta')).not.toHaveAttribute('aria-busy', 'true');
    await expectTab(page, 'kunta');
    expect(count(requests, KUNTA_CHUNK)).toBe(1);

    await openTab(page, 'pno');
    // The code and the index are loaded once.
    await openTab(page, 'kunta');
    expect(count(requests, KUNTA_INDEX)).toBe(1);
    expect(await where(page)).toEqual(before);
    expect(errors).toEqual([]);
  });

  test('Arrow keys move between the tabs, and only the chosen one is in the tab order', async ({
    page,
  }) => {
    const { errors } = await open(page);
    await tab(page, 'kunta').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'pno')).toBeFocused();
    await expect(announcement(page)).toHaveText('Taso: Postinumeroalueet', SLOW);
    await expectTab(page, 'pno');
    await expect(tab(page, 'pno')).toHaveAttribute('tabindex', '0');
    await expect(tab(page, 'kunta')).toHaveAttribute('tabindex', '-1');
    await page.keyboard.press('Home');
    await expect(tab(page, 'kunta')).toBeFocused();
    await expect(announcement(page)).toHaveText('Taso: Kunnat', SLOW);
    expect(errors).toEqual([]);
  });

  for (const [what, file] of [
    ['index', KUNTA_INDEX],
    ['tiles', KUNTA_TILE],
  ] as const) {
    const failing = (page: Page) =>
      page.route(
        (url) => file.test(url.pathname),
        (route) => route.fulfill({ status: 500, body: 'error' }),
      );

    test(`The ${what} fail at start-up: the postal code areas work, with an error note`, async ({
      page,
    }) => {
      await failing(page);
      const { errors } = await open(page);
      await expect(error(page)).toHaveText('Kuntataso ei ole nyt saatavilla.', SLOW);
      await expectTab(page, 'pno');
      await expect(heading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025', SLOW);
      await expect.poll(() => hash(page), SLOW).toMatch(/^#v=3&lvl=pno&/);
      expect(errors).toEqual([]);
    });

    test(`The ${what} fail later: the postal code areas stay, with an error note`, async ({
      page,
    }) => {
      await failing(page);
      const { errors } = await open(page, PNO);
      await tab(page, 'kunta').click();
      await expect(error(page)).toHaveText('Kuntataso ei ole nyt saatavilla.', SLOW);
      await expectTab(page, 'pno');
      await expect(tab(page, 'kunta')).not.toHaveAttribute('aria-busy', 'true');
      expect(errors).toEqual([]);
    });
  }
});
