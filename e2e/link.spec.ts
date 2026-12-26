// Browser tests of the view kept in the URL hash, against the built site. Every request to another
// host is aborted, as in map.spec.ts.

import { expect, test, type Page } from '@playwright/test';

import {
  card,
  cards,
  colour,
  hash,
  heading as legendHeading,
  openControls,
  PNO,
  toggle,
} from './controls.ts';
import { SOURCE_ID, SOURCE_LAYER } from '../src/map/style.ts';

const VALUE_FILE = /^\/data\/k?m\/.+\.json$/;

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

test('the default view is written into the hash', async ({ page }) => {
  const session = await openMap(page);
  expect(await hash(page)).toMatch(/^#v=3&lvl=kunta&c=price_m2\.all&map=[\d.]+\/[\d.]+\/[\d.]+$/);
  expect(session.errors).toEqual([]);
});

test('Shared link to Jyväskylä: row house prices, area 40100 and its view are restored', async ({
  page,
}) => {
  const link = '#v=3&lvl=pno&c=price_m2.row&pno=40100&map=11/62.2420/25.7470';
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
  expect(await hash(page)).toBe('#v=3&lvl=pno&c=price_m2.row&pno=40100&map=11/62.2420/25.7470');
});

test('Only the linked value file: population is the first and only value file requested', async ({
  page,
}) => {
  const session = await openMap(page, '#m=population&y=2024');
  await expect(legendHeading(page)).toHaveText('Asukkaat, 2024');
  expect(session.valueRequests).toHaveLength(1);
  expect(session.valueRequests[0]).toMatch(/^\/data\/m\/population-2024\.[0-9a-f]{8}\.json$/);
});

test('Version 2 link: the first statistic colours, those with a limit are conditions, and the hash is rewritten', async ({
  page,
}) => {
  await openMap(page, '#v=2&s=price_m2.flat2:-2500,income_median:26606-,population&shops=5');
  await expect(legendHeading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  await expect(cards(page)).toHaveCount(3);
  for (const key of ['price_m2.flat2', 'income_median', 'shops']) {
    await expect(card(page, key)).toHaveCount(1);
  }
  await expect
    .poll(() => hash(page))
    .toMatch(
      /^#v=3&lvl=pno&c=price_m2\.flat2&f=price_m2\.flat2:-2500,income_median:26606-&shops=5&map=/,
    );
});

test('Older link to the municipalities with shops: only the stations stay', async ({ page }) => {
  await openMap(page, '#v=2&lvl=kunta&s=pop_change:0-&shops=5&rail=3&map=7/62.0000/25.0000');
  await expect(cards(page)).toHaveCount(2);
  await expect(card(page, 'rail')).toContainText('alle 3 km');
  await expect
    .poll(() => hash(page))
    .toBe('#v=3&lvl=kunta&c=pop_change&f=pop_change:0-&rail=3&map=7/62.0000/25.0000');
});

test('Distances that are not offered open at the nearest offered one', async ({ page }) => {
  await openMap(page, `${PNO}&shops=15&rail=0.5&map=9/62.2416/25.7473`);
  await expect(card(page, 'shops')).toContainText('alle 10 km');
  await expect(card(page, 'rail')).toContainText('alle 1 km');
  await expect.poll(() => hash(page)).toBe(`${PNO}&shops=10&rail=1&map=9/62.2416/25.7473`);
});

test('Unknown metric: the default statistic is shown, area 40100 is selected and the hash rewritten', async ({
  page,
}) => {
  await openMap(page, '#v=3&lvl=pno&c=rent_yield&f=rent_yield:-5,income_median:26606-&pno=40100');
  await expect(legendHeading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  await expect(page.locator('#area-panel')).toBeVisible();
  await expect.poll(() => selectedState(page, 40100)).toBe(true);
  expect(await hash(page)).toMatch(
    /^#v=3&lvl=pno&c=price_m2\.flat2&f=income_median:26606-&pno=40100&map=/,
  );
});

test('Removed postal code: no area is selected, the rest of the link is restored', async ({
  page,
}) => {
  await openMap(page, '#v=3&lvl=pno&c=population&pno=42720&map=abc');
  await expect(legendHeading(page)).toHaveText('Asukkaat, 2024');
  await expect(page.locator('#area-panel')).toBeHidden();
  const restored = await view(page);
  expect(restored?.zoom).toBeCloseTo(4.3, 1);
  expect(await hash(page)).toMatch(/^#v=3&lvl=pno&c=population&map=[\d.]+\/[\d.]+\/[\d.]+$/);
});

test('Choosing a statistic: the hash is updated without a new history entry', async ({ page }) => {
  await openMap(page, PNO);
  const length = await page.evaluate(() => history.length);
  await openControls(page);
  await colour(page).selectOption('transactions');
  await expect(legendHeading(page)).toHaveText('Kauppojen määrä, kerrostalokaksiot, 2025');
  await expect.poll(() => hash(page)).toMatch(/^#v=3&lvl=pno&c=transactions\.flat2&map=/);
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
  await openMap(page, `${PNO}&pno=40100&map=11/62.2420/25.7470`);
  await expect(page.locator('#area-panel')).toBeVisible();
  expect(await hash(page)).toContain('&pno=40100&');
  await page.locator('#area-panel-close').click();
  await expect(page.locator('#area-panel')).toBeHidden();
  expect(await hash(page)).toBe(`${PNO}&map=11/62.2420/25.7470`);
  expect(await selectedState(page, 40100)).toBe(false);
});

test('Hash edited by hand: the map shows the conditions without a reload', async ({ page }) => {
  const session = await openMap(page, `${PNO}&map=6/62.0000/25.0000`);
  await page.evaluate(() => {
    (window as unknown as { marker: boolean }).marker = true;
  });
  const link = `${PNO}&f=price_m2.flat2.q:-2500,income_median:26606-&pno=40100&map=11/62.2420/25.7470`;
  await page.evaluate((link) => {
    location.hash = link;
  }, link);
  await expect(cards(page)).toHaveCount(2);
  await expect(card(page, 'price_m2.flat2.q')).toContainText(
    /Neliöhinta, kerrostalokaksiot, neljännesvuosittain\s+enintään 2\s500 €\/m²/,
  );
  await expect(legendHeading(page)).toHaveText('Neliöhinta, kerrostalokaksiot, 2025');
  await expect(page.locator('#area-panel')).toBeVisible();
  await expect.poll(() => selectedState(page, 40100)).toBe(true);
  expect((await view(page))?.zoom).toBeCloseTo(11, 2);
  // The same page: no reload happened.
  expect(await page.evaluate(() => (window as unknown as { marker?: boolean }).marker)).toBe(true);
  await expect.poll(() => hash(page)).toBe(link);
  expect(session.errors).toEqual([]);
});
