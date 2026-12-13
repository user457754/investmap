// Browser tests of the built site. Every request to another host is aborted, so the basemap is
// never loaded here and the map runs on its fallback style.

import AxeBuilder from '@axe-core/playwright';
import { chromium, expect, test, type Page } from '@playwright/test';

import { FILL_LAYER, SOURCE_ID, SOURCE_LAYER } from '../src/map/style.ts';

const JYVASKYLA_KESKUS: [number, number] = [25.7473, 62.2416];
const HELSINKI_KESKUSTA: [number, number] = [24.9414, 60.1719];
const BASEMAP_HOST = 'tiles.openfreemap.org';

interface MapHandle {
  loaded(): boolean;
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  jumpTo(options: { center: [number, number]; zoom: number }): void;
  project(lngLat: [number, number]): { x: number; y: number };
  queryRenderedFeatures(options: { layers: string[] }): { properties: { posti_alue: string } }[];
  getFeatureState(feature: { source: string; sourceLayer: string; id: number }): {
    selected?: boolean;
  };
}

declare global {
  interface Window {
    __investmap?: { map: MapHandle; basemap: boolean };
    __cspViolations: string[];
  }
}

interface Session {
  hosts: Set<string>;
  errors: string[];
}

async function openMap(page: Page): Promise<Session> {
  const session: Session = { hosts: new Set(), errors: [] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  page.on('pageerror', (error) => session.errors.push(error.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    session.hosts.add(url.host);
    return url.host === local ? route.continue() : route.abort();
  });
  await page.goto('/?e2e');
  await page.waitForFunction(() => window.__investmap?.map.loaded() === true);
  await waitForIdle(page);
  return session;
}

/** Waits until the map has rendered and has nothing left to load. The repaint makes MapLibre
 * fire `idle` again even when it was already idle. */
function waitForIdle(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = window.__investmap?.map;
        map?.once('idle', () => {
          resolve();
        });
        map?.triggerRepaint();
      }),
  );
}

async function renderedAreaCount(page: Page): Promise<number> {
  return page.evaluate(
    (layer) =>
      new Set(
        window.__investmap?.map
          .queryRenderedFeatures({ layers: [layer] })
          .map((f) => f.properties.posti_alue),
      ).size,
    FILL_LAYER,
  );
}

/** MapLibre reads two taps at the same spot within 500 ms as a double-tap zoom, and tapAt always
 * taps the centre of the map, so taps on one page are kept further apart than that. */
const DOUBLE_TAP_MS = 600;
const lastTap = new WeakMap<Page, number>();

/** Centres the map on a point at street level and taps it. */
async function tapAt(page: Page, lngLat: [number, number]): Promise<void> {
  await page.evaluate((center) => {
    window.__investmap?.map.jumpTo({ center, zoom: 12 });
  }, lngLat);
  await waitForIdle(page);
  const point = await page.evaluate(
    (center) => window.__investmap?.map.project(center) ?? { x: 0, y: 0 },
    lngLat,
  );
  const wait = (lastTap.get(page) ?? 0) + DOUBLE_TAP_MS - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  await page.touchscreen.tap(point.x, point.y);
  lastTap.set(page, Date.now());
}

function selectedState(page: Page, id: number): Promise<boolean> {
  return page.evaluate(
    ({ id, source, sourceLayer }) =>
      window.__investmap?.map.getFeatureState({ source, sourceLayer, id }).selected === true,
    { id, source: SOURCE_ID, sourceLayer: SOURCE_LAYER },
  );
}

test('the whole country renders without the basemap, with a note and the attribution', async ({
  page,
}) => {
  const session = await openMap(page);
  expect(await renderedAreaCount(page)).toBeGreaterThanOrEqual(2900);
  expect(await page.evaluate(() => window.__investmap?.basemap)).toBe(false);
  await expect(page.locator('#status')).toContainText(
    'Taustakartta ei ole juuri nyt käytettävissä',
  );
  const attribution = page.locator('.maplibregl-ctrl-attrib');
  await expect(attribution).toBeVisible();
  await expect(attribution).toContainText('Tilastokeskus');
  await expect(attribution).toContainText('2026');
  expect(session.errors).toEqual([]);
});

test('tapping 40100 shows and highlights Jyväskylä Keskus, and Escape closes it', async ({
  page,
}) => {
  await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  const details = page.locator('#details');
  await expect(details).toBeVisible();
  await expect(page.locator('#details-list')).toHaveText(
    /Postinumero\s*40100\s*Alue\s*Jyväskylä Keskus\s*Kunta\s*Jyväskylä/,
  );
  expect(await selectedState(page, 40100)).toBe(true);

  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  expect(await selectedState(page, 40100)).toBe(false);
});

test('the close button clears the details and the highlight', async ({ page }) => {
  await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await page.locator('#details-close').click();
  await expect(page.locator('#details')).toBeHidden();
  expect(await selectedState(page, 40100)).toBe(false);
});

test('changing the area is announced through the live region', async ({ page }) => {
  await openMap(page);
  const announce = page.locator('#announce');
  await expect(announce).toHaveAttribute('aria-live', /polite|assertive/);
  await tapAt(page, JYVASKYLA_KESKUS);
  await expect(announce).toHaveText('40100 Jyväskylä Keskus, Jyväskylä');
  await tapAt(page, HELSINKI_KESKUSTA);
  await expect(announce).toHaveText('00100 Helsinki keskusta - Etu-Töölö, Helsinki');
  expect(await selectedState(page, 40100)).toBe(false);
  expect(await selectedState(page, 100)).toBe(true);
});

test('using the map causes no CSP violation and has no accessibility violations', async ({
  page,
}) => {
  const session = await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await expect(page.locator('#details')).toBeVisible();
  expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);

  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  expect(session.errors).toEqual([]);
});

test('a session only contacts the site and the basemap host, and sets no cookie', async ({
  page,
  context,
}) => {
  const session = await openMap(page);
  await tapAt(page, JYVASKYLA_KESKUS);
  await page.evaluate(() => {
    window.__investmap?.map.jumpTo({ center: [24.94, 60.17], zoom: 9 });
  });
  await waitForIdle(page);
  await tapAt(page, HELSINKI_KESKUSTA);
  await expect(page.locator('#announce')).toContainText('00100');

  const local = new URL(test.info().project.use.baseURL ?? '').host;
  const others = [...session.hosts].filter((host) => host !== local && host !== BASEMAP_HOST);
  expect(others).toEqual([]);
  expect(await context.cookies()).toEqual([]);
});

test('without WebGL the page explains that the map is unavailable', async ({ baseURL }) => {
  const browser = await chromium.launch({ args: ['--disable-3d-apis'] });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) =>
      new URL(route.request().url()).host === new URL(baseURL ?? '').host
        ? route.continue()
        : route.abort(),
    );
    await page.goto(`${baseURL ?? ''}/`);
    await expect(page.locator('#status')).toContainText('WebGL');
    await expect(page.locator('#map')).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
});
