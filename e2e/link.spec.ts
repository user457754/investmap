// Browser tests of the view kept in the URL hash, against the built site. Every request to another
// host is aborted, as in map.spec.ts.

import { expect, test, type Page } from '@playwright/test';

import { SOURCE_ID, SOURCE_LAYER } from '../src/map/style.ts';

const VALUE_FILE = /^\/data\/m\/.+\.json$/;

interface LinkMap {
  loaded(): boolean;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getFeatureState(feature: { source: string; sourceLayer: string; id: number }): {
    selected?: boolean;
  };
  jumpTo(options: { center: [number, number]; zoom: number }): void;
}

/** The page's window with the map exposed by ?e2e, typed here without redeclaring the global of
 * map.spec.ts. */
type E2eWindow = { __investmap?: { map: LinkMap } };

interface Session {
  errors: string[];
  valueRequests: string[];
}

async function openMap(page: Page, hash = ''): Promise<Session> {
  const session: Session = { errors: [], valueRequests: [] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (VALUE_FILE.test(path)) session.valueRequests.push(path);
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

const hash = (page: Page) => page.evaluate(() => location.hash);
const legendHeading = (page: Page) => page.locator('#legend-heading');
const toggle = (page: Page) => page.locator('#controls-toggle');

function selectedState(page: Page, id: number): Promise<boolean> {
  return page.evaluate(
    ({ id, source, sourceLayer }) =>
      (window as unknown as E2eWindow).__investmap?.map.getFeatureState({ source, sourceLayer, id })
        .selected === true,
    { id, source: SOURCE_ID, sourceLayer: SOURCE_LAYER },
  );
}

function view(page: Page): Promise<{ zoom: number; lat: number; lon: number } | undefined> {
  return page.evaluate(() => {
    const map = (window as unknown as E2eWindow).__investmap?.map;
    if (!map) return undefined;
    const { lng, lat } = map.getCenter();
    return { zoom: map.getZoom(), lat, lon: lng };
  });
}

async function openControls(page: Page): Promise<void> {
  if (
    (await toggle(page).isVisible()) &&
    (await toggle(page).getAttribute('aria-expanded')) !== 'true'
  ) {
    await toggle(page).click();
  }
  await expect(page.locator('#controls')).toBeVisible();
}

test('the default view is written into the hash', async ({ page }) => {
  const session = await openMap(page);
  expect(await hash(page)).toMatch(/^#v=2&s=price_m2\.flat2&map=[\d.]+\/[\d.]+\/[\d.]+$/);
  expect(session.errors).toEqual([]);
});

test('Shared link to Jyväskylä: row house prices, area 40100 and its view are restored', async ({
  page,
}) => {
  const link = '#v=2&s=price_m2.row&pno=40100&map=11/62.2420/25.7470';
  const session = await openMap(page, link);
  await expect(legendHeading(page)).toHaveText('Neliöhinta, rivitalot, 2025');
  await expect(page.locator('#area-panel')).toBeVisible();
  await expect(page.locator('#area-panel-list')).toContainText('Neliöhinta, rivitalot, 2025');
  await expect.poll(() => selectedState(page, 40100)).toBe(true);
  const restored = await view(page);
  expect(restored?.zoom).toBeCloseTo(11, 2);
  expect(restored?.lat).toBeCloseTo(62.242, 3);
  expect(restored?.lon).toBeCloseTo(25.747, 3);
  expect(await hash(page)).toBe(link);
  // Restoring a link leaves the controls folded away on a phone.
  if (await toggle(page).isVisible()) {
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  }
  expect(session.errors).toEqual([]);
});

test('Version 1 link: one statistic without a limit, in its latest period, and the hash rewritten', async ({
  page,
}) => {
  await openMap(page, '#v=1&m=price_m2&dt=row&y=2020&pno=40100&map=11/62.2420/25.7470');
  await expect(legendHeading(page)).toHaveText('Neliöhinta, rivitalot, 2025');
  await expect.poll(() => selectedState(page, 40100)).toBe(true);
  expect(await hash(page)).toBe('#v=2&s=price_m2.row&pno=40100&map=11/62.2420/25.7470');
});

test('Only the linked value file: population is the first and only value file requested', async ({
  page,
}) => {
  const session = await openMap(page, '#m=population&y=2024');
  await expect(legendHeading(page)).toHaveText('Asukkaat, 2024');
  expect(session.valueRequests).toHaveLength(1);
  expect(session.valueRequests[0]).toMatch(/^\/data\/m\/population-2024\.[0-9a-f]{8}\.json$/);
});

test('Unknown metric: the default statistic is shown, area 40100 is selected and the hash rewritten', async ({
  page,
}) => {
  await openMap(page, '#v=2&s=rent_yield&pno=40100');
  await expect(legendHeading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  await expect(page.locator('#area-panel')).toBeVisible();
  await expect.poll(() => selectedState(page, 40100)).toBe(true);
  expect(await hash(page)).toMatch(/^#v=2&s=price_m2\.flat2&pno=40100&map=/);
});

test('Nothing ticked: the link keeps no statistic, and the map shows only the outlines', async ({
  page,
}) => {
  await openMap(page, '#v=2&map=6/62.0000/25.0000');
  await expect(page.locator('#controls .sgroup > legend input:checked')).toHaveCount(0);
  await expect(page.locator('#legend')).toBeHidden();
  expect(await hash(page)).toBe('#v=2&map=6/62.0000/25.0000');
});

test('Removed postal code: no area is selected, the rest of the link is restored', async ({
  page,
}) => {
  await openMap(page, '#v=2&s=population&pno=42720&map=abc');
  await expect(legendHeading(page)).toHaveText('Asukkaat, 2024');
  await expect(page.locator('#area-panel')).toBeHidden();
  const restored = await view(page);
  expect(restored?.zoom).toBeCloseTo(4.3, 1);
  expect(await hash(page)).toMatch(/^#v=2&s=population&map=[\d.]+\/[\d.]+\/[\d.]+$/);
});

test('Choosing a statistic: the hash is updated without a new history entry', async ({ page }) => {
  await openMap(page);
  const length = await page.evaluate(() => history.length);
  await openControls(page);
  await page.locator('#g-prices-metric').selectOption('transactions');
  await expect(legendHeading(page)).toHaveText('Kauppojen määrä, kerrostalokaksiot, 2025');
  await expect.poll(() => hash(page)).toMatch(/^#v=2&s=transactions\.flat2&map=/);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test('Moving the map: the view in the hash follows', async ({ page }) => {
  await openMap(page);
  await page.evaluate(() =>
    (window as unknown as E2eWindow).__investmap?.map.jumpTo({
      center: [24.9384, 60.1699],
      zoom: 9,
    }),
  );
  await expect.poll(() => hash(page)).toMatch(/&map=9\/60\.1699\/24\.9384$/);
});

test('Closing the details: pno is removed from the hash', async ({ page }) => {
  await openMap(page, '#v=2&s=price_m2.flat2&pno=40100&map=11/62.2420/25.7470');
  await expect(page.locator('#area-panel')).toBeVisible();
  expect(await hash(page)).toContain('&pno=40100&');
  await page.locator('#area-panel-close').click();
  await expect(page.locator('#area-panel')).toBeHidden();
  expect(await hash(page)).toBe('#v=2&s=price_m2.flat2&map=11/62.2420/25.7470');
  expect(await selectedState(page, 40100)).toBe(false);
});

test('Hash edited by hand: the map shows the conditions without a reload', async ({ page }) => {
  const session = await openMap(page, '#v=2&s=price_m2.flat2&map=6/62.0000/25.0000');
  await page.evaluate(() => {
    (window as unknown as { marker: boolean }).marker = true;
  });
  const link =
    '#v=2&s=price_m2.flat2.q:-2500,income_median:26606-&pno=40100&map=11/62.2420/25.7470';
  await page.evaluate((link) => {
    location.hash = link;
  }, link);
  await expect(legendHeading(page)).toHaveText('2 ehtoa');
  await expect(page.locator('#legend-note')).toContainText('2026 Q3');
  await expect(page.locator('#legend-note')).toContainText('enintään 2');
  await expect(page.locator('#area-panel')).toBeVisible();
  await expect.poll(() => selectedState(page, 40100)).toBe(true);
  expect((await view(page))?.zoom).toBeCloseTo(11, 2);
  // The same page: no reload happened.
  expect(await page.evaluate(() => (window as unknown as { marker?: boolean }).marker)).toBe(true);
  await expect.poll(() => hash(page)).toBe(link);
  expect(session.errors).toEqual([]);
});
