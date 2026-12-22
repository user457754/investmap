// Browser tests of the "Taso" level switch, against the built site. Every request to another host
// is aborted, as in map.spec.ts. Until the statistics release has municipality series, the build
// has no Kunta level, so the tests that choose it add a Kunta section to the data manifest.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const KUNTA_CHUNK = /\/assets\/level-[\w-]+\.js$/;
const KUNTA_INDEX = 'data/kunta.0a1b2c3d.json';
const DESKTOP = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false };

type E2eWindow = { __investmap?: { map: { loaded(): boolean } } };

interface Session {
  errors: string[];
  /** Requests for the Kunta level's code or data. */
  kuntaRequests: string[];
}

async function openMap(page: Page, hash = ''): Promise<Session> {
  const session: Session = { errors: [], kuntaRequests: [] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (KUNTA_CHUNK.test(path) || /\/data\/(kunta\.|km\/|t-kunta-)/.test(path)) {
      session.kuntaRequests.push(path);
    }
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

/**
 * Serves the data manifest with a Kunta section, and the municipality index after `gate`
 * resolves, or an error when `fail` is set. Call before openMap, whose route falls back to it.
 */
async function withKunta(
  page: Page,
  { gate = Promise.resolve(), fail = false }: { gate?: Promise<void>; fail?: boolean } = {},
): Promise<void> {
  await page.route('**/data-manifest.json', async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as Record<string, unknown>;
    json['kunta'] = {
      areas: KUNTA_INDEX,
      tiles: 'data/t-kunta-0a1b2c3d/{z}/{x}/{y}.pbf',
      series: { '1': 'data/ks/1.0a1b2c3d.json' },
      metrics: {},
    };
    await route.fulfill({ response, json });
  });
  // An empty tile is a valid tile without features.
  await page.route('**/data/t-kunta-0a1b2c3d/**', (route) => route.fulfill({ body: '' }));
  await page.route(`**/${KUNTA_INDEX}`, async (route) => {
    await gate;
    if (fail) return route.fulfill({ status: 500, body: 'error' });
    return route.fulfill({
      json: { vintage: 2026, codes: ['091', '179'], names: ['Helsinki', 'Jyväskylä'] },
    });
  });
}

const level = (page: Page) => page.getByRole('group', { name: 'Taso' });
const pno = (page: Page) => page.getByRole('radio', { name: 'Postinumeroalue' });
const kunta = (page: Page) => page.getByRole('radio', { name: 'Kunta' });
const announcement = (page: Page) => page.locator('#announce');

test.describe('level switch', () => {
  test.use(DESKTOP);

  test('Default level: Postinumeroalue is chosen and nothing municipal is requested', async ({
    page,
  }) => {
    const session = await openMap(page);
    await expect(pno(page)).toBeChecked();
    await expect(page.locator('#controls > *').first()).toHaveId('level');
    expect(session.kuntaRequests).toEqual([]);
    expect(session.errors).toEqual([]);
  });

  test('No municipality data yet: Kunta is disabled with a note', async ({ page }) => {
    await page.route('**/data-manifest.json', async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      delete json['kunta'];
      await route.fulfill({ response, json });
    });
    // A link to the Kunta level opens at the postal code level.
    const session = await openMap(page, '#v=2&lvl=kunta&s=price_m2.flat2&pno=40100');
    await expect(pno(page)).toBeChecked();
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('40100');
    await expect
      .poll(() => page.evaluate(() => location.hash))
      .toMatch(/^#v=2&s=price_m2\.flat2&pno=40100&map=/);
    await expect(kunta(page)).toBeDisabled();
    await expect(kunta(page)).toHaveAccessibleDescription('Kuntatiedot tulossa');
    await expect(page.locator('#level-note')).toHaveText('Kuntatiedot tulossa');
    // Above the statistic groups.
    const first = page.locator('#controls > *').first();
    await expect(first).toHaveId('level');
    expect(session.kuntaRequests).toEqual([]);
    expect(session.errors).toEqual([]);
    const axe = await new AxeBuilder({ page }).include('#controls').analyze();
    expect(axe.violations).toEqual([]);
  });

  test('Switching to municipalities: the code loads on demand, busy meanwhile, and the level is announced', async ({
    page,
  }) => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    await withKunta(page, { gate });
    const session = await openMap(page);
    await expect(kunta(page)).toBeEnabled();
    await expect(page.locator('#level-note')).toBeHidden();
    expect(session.kuntaRequests).toEqual([]);

    await kunta(page).check();
    await expect(level(page)).toHaveAttribute('aria-busy', 'true');
    open();
    await expect(level(page)).not.toHaveAttribute('aria-busy', 'true');
    await expect(kunta(page)).toBeChecked();
    await expect(announcement(page)).toHaveText('Taso: Kunta');
    expect(session.kuntaRequests.some((p) => KUNTA_CHUNK.test(p))).toBe(true);
    expect(session.kuntaRequests).toContain(`/${KUNTA_INDEX}`);

    await pno(page).check();
    await expect(announcement(page)).toHaveText('Taso: Postinumeroalue');
    // The code and the index are loaded once.
    await kunta(page).check();
    await expect(announcement(page)).toHaveText('Taso: Kunta');
    expect(session.kuntaRequests.filter((p) => p === `/${KUNTA_INDEX}`)).toHaveLength(1);
    expect(session.errors).toEqual([]);
  });

  test('Failed load: the postal code level stays with a Finnish error note', async ({ page }) => {
    await withKunta(page, { fail: true });
    const session = await openMap(page);
    await kunta(page).check();
    const error = page.getByRole('alert').filter({ hasText: 'Kuntataso' });
    await expect(error).toHaveText('Kuntataso ei ole nyt saatavilla.');
    await expect(pno(page)).toBeChecked();
    await expect(level(page)).not.toHaveAttribute('aria-busy', 'true');
    expect(session.errors).toEqual([]);
  });

  test('Failed tile load: the postal code level stays with the same error note', async ({
    page,
  }) => {
    await withKunta(page);
    // Registered last, so it overrides the empty tiles of withKunta.
    await page.route('**/data/t-kunta-0a1b2c3d/**', (route) =>
      route.fulfill({ status: 500, body: 'error' }),
    );
    const session = await openMap(page);
    await kunta(page).check();
    const error = page.getByRole('alert').filter({ hasText: 'Kuntataso' });
    await expect(error).toHaveText('Kuntataso ei ole nyt saatavilla.');
    await expect(pno(page)).toBeChecked();
    await expect(level(page)).not.toHaveAttribute('aria-busy', 'true');
    expect(session.errors).toEqual([]);
  });
});
