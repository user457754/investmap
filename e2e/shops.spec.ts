// Browser tests of the "Ruokakaupat" grocery shop overlay, against the built site. Every request
// to another host is aborted, as in map.spec.ts, so the map always uses the fallback style. Most
// tests run on a desktop screen; one group runs on the default phone project.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { SOURCE_ID, SOURCE_LAYER } from '../src/map/style.ts';
import { DIM_COLOUR, DIM_OPACITY } from '../src/distance-layers/style.ts';

/** The shop layer's map layers: the dimming beyond the distance, and the dots. */
const DIM_LAYER = 'shops-dim';
const DOT_LAYER = 'shops-dot';

const OVERLAY_CHUNK = /\/assets\/overlay-[\w-]+\.(js|css)$/;
const SHOP_TILE = /\/k\/[0-9a-f]{8}\/\d+\/\d+\/\d+\.pbf$/;
const DESKTOP = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false };
/** Kuokkala in Jyväskylä, with its shops in view, while the city centre's 40100 is selected. */
const KUOKKALA = '#v=2&s=price_m2.flat2&pno=40100&shops=5&map=14/62.2187/25.7174';

interface ShopMap {
  loaded(): boolean;
  getZoom(): number;
  getLayer(id: string): unknown;
  getFilter(id: string): unknown;
  getPaintProperty(id: string, name: string): unknown;
  getStyle(): { layers: { id: string; type: string; source?: string }[] };
  jumpTo(options: { center?: [number, number]; zoom?: number }): void;
  project(lngLat: [number, number]): { x: number; y: number };
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  queryRenderedFeatures(options: { layers: string[] }): {
    properties: Record<string, unknown>;
    geometry: { coordinates: [number, number] };
  }[];
  getFeatureState(feature: { source: string; sourceLayer: string; id: number }): {
    selected?: boolean;
  };
}

type E2eWindow = { __investmap?: { map: ShopMap } };

interface Session {
  errors: string[];
  shopRequests: string[];
}

async function openMap(page: Page, hash = ''): Promise<Session> {
  const session: Session = { errors: [], shopRequests: [] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (SHOP_TILE.test(path) || OVERLAY_CHUNK.test(path)) session.shopRequests.push(path);
  });
  await page.route('**/*', (route) =>
    // fallback() lets a test's own earlier route (failing tiles) see the request.
    new URL(route.request().url()).host === local ? route.fallback() : route.abort(),
  );
  await page.goto(`/?e2e${hash}`);
  await page.waitForFunction(
    () => (window as unknown as E2eWindow).__investmap?.map.loaded() === true,
  );
  return session;
}

const shopSwitch = (page: Page) => page.getByRole('switch', { name: 'Ruokakaupat' });
const distance = (page: Page) => page.getByRole('slider', { name: 'Etäisyys tietä pitkin' });
const distanceText = (page: Page) => page.locator('#shops-km-out');
const legend = (page: Page) => page.locator('#shops-legend');
const list = (page: Page) => page.locator('#shops-list');
const popup = (page: Page) => page.locator('.place-popup');
const hash = (page: Page) => page.evaluate(() => location.hash);

/**
 * Serves the data manifest with the shop release's shortest distance set to `minKm`, so a test
 * does not depend on which release is locked. Call before openMap, whose route falls back to it.
 */
async function withMinKm(page: Page, minKm: number): Promise<void> {
  await page.route('**/data-manifest.json', async (route) => {
    const response = await route.fetch();
    const json = (await response.json()) as { shops?: Record<string, unknown> };
    if (json.shops) json.shops['minKm'] = minKm;
    await route.fulfill({ response, json });
  });
}

function waitForIdle(page: Page): Promise<void> {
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

async function turnOn(page: Page): Promise<void> {
  await shopSwitch(page).check();
  await expect(distance(page)).toBeVisible();
  await expect(shopSwitch(page)).not.toHaveAttribute('aria-busy', 'true');
}

function zoneFilter(page: Page): Promise<unknown> {
  return page.evaluate(
    (id) => (window as unknown as E2eWindow).__investmap?.map.getFilter(id),
    DIM_LAYER,
  );
}

function layerIds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (window as unknown as E2eWindow).__investmap?.map.getStyle().layers.map((l) => l.id) ?? [],
  );
}

/** The screen point of the rendered shop dot nearest the map's centre, with its properties. */
function nearestDot(
  page: Page,
): Promise<{ x: number; y: number; name: string; chain: string | null } | null> {
  return page.evaluate((layer) => {
    const map = (window as unknown as E2eWindow).__investmap?.map;
    if (!map) return null;
    const canvas = document.querySelector('#map canvas');
    const box = canvas?.getBoundingClientRect();
    if (!box) return null;
    const centre = { x: box.width / 2, y: box.height / 2 };
    let best: { x: number; y: number; name: string; chain: string | null; d: number } | null = null;
    for (const f of map.queryRenderedFeatures({ layers: [layer] })) {
      const p = map.project(f.geometry.coordinates);
      const d = (p.x - centre.x) ** 2 + (p.y - centre.y) ** 2;
      const name = typeof f.properties['name'] === 'string' ? f.properties['name'] : '';
      const chain = typeof f.properties['chain'] === 'string' ? f.properties['chain'] : null;
      if (name !== '' && (!best || d < best.d)) best = { x: p.x, y: p.y, name, chain, d };
    }
    return (
      best && { x: best.x + box.left, y: best.y + box.top, name: best.name, chain: best.chain }
    );
  }, DOT_LAYER);
}

function selectedOnMap(page: Page, id: number): Promise<boolean> {
  return page.evaluate(
    ({ id, source, sourceLayer }) =>
      (window as unknown as E2eWindow).__investmap?.map.getFeatureState({ source, sourceLayer, id })
        .selected === true,
    { id, source: SOURCE_ID, sourceLayer: SOURCE_LAYER },
  );
}

test.describe('shop overlay on a desktop', () => {
  test.use(DESKTOP);

  test('Start-up: no shop tile and no overlay code is requested while the overlay is off', async ({
    page,
  }) => {
    const session = await openMap(page);
    await waitForIdle(page);
    await expect(shopSwitch(page)).toBeVisible();
    await expect(shopSwitch(page)).not.toBeChecked();
    await expect(distance(page)).toBeHidden();
    expect(session.shopRequests).toEqual([]);
    expect(await hash(page)).not.toMatch(/shops=/);
    expect(session.errors).toEqual([]);
  });

  test('Turn on with the keyboard, then Keyboard: two right arrows read 7 km', async ({ page }) => {
    // Nothing ticked: value mode, so the overlay dims beyond the distance.
    const session = await openMap(page, '#v=2&map=9/62.2416/25.7473');
    await shopSwitch(page).focus();
    await page.keyboard.press('Space');
    await expect(shopSwitch(page)).toBeChecked();
    await expect(distance(page)).toBeVisible();
    await expect(distanceText(page)).toHaveText('5 km');
    await expect(legend(page)).toHaveText('Kirkas alue: ruokakauppa alle 5 km tietä pitkin');
    // The overlay is drawn above the area layers.
    const ids = await layerIds(page);
    expect(ids.indexOf(DIM_LAYER)).toBeGreaterThan(ids.indexOf('pno-fill'));
    expect(ids.indexOf(DOT_LAYER)).toBeGreaterThan(ids.indexOf(DIM_LAYER));
    // Places beyond 5 km are dimmed in a neutral grey; nothing tints the places within it.
    expect(await zoneFilter(page)).toEqual(['>', ['get', 'km'], 5]);
    const paint = await page.evaluate((id) => {
      const map = (window as unknown as E2eWindow).__investmap?.map;
      return {
        colour: map?.getPaintProperty(id, 'fill-color'),
        opacity: map?.getPaintProperty(id, 'fill-opacity'),
        fills: map
          ?.getStyle()
          .layers.filter((l) => l.source === 'shops' && l.type === 'fill')
          .map((l) => l.id),
      };
    }, DIM_LAYER);
    expect(paint).toEqual({ colour: DIM_COLOUR, opacity: DIM_OPACITY, fills: [DIM_LAYER] });
    await expect(page.locator('#controls .sgroup > legend input:checked')).toHaveCount(0);
    expect(session.shopRequests.some((p) => SHOP_TILE.test(p))).toBe(true);

    await distance(page).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect(distanceText(page)).toHaveText('7 km');
    await expect(distance(page)).toHaveAttribute('aria-valuetext', '7 km');
    await expect(legend(page)).toHaveText('Kirkas alue: ruokakauppa alle 7 km tietä pitkin');
    expect(await zoneFilter(page)).toEqual(['>', ['get', 'km'], 7]);
    await expect.poll(() => hash(page)).toMatch(/^#v=2&shops=7&map=[\d.]+\/[\d.]+\/[\d.]+$/);

    // Off: the overlay's layers go and the link forgets it.
    await shopSwitch(page).focus();
    await page.keyboard.press('Space');
    await expect(shopSwitch(page)).not.toBeChecked();
    await expect(distance(page)).toBeHidden();
    expect(await layerIds(page)).not.toContain(DIM_LAYER);
    await expect.poll(() => hash(page)).not.toMatch(/shops=/);
    expect(session.errors).toEqual([]);
  });

  test('Shortest step: from 1 km the left arrow reads 500 m, in the legend and the link', async ({
    page,
  }) => {
    await withMinKm(page, 0.5);
    const session = await openMap(page, '#v=2&map=9/62.2416/25.7473');
    await turnOn(page);
    await distance(page).focus();
    // From the default 5 km down to 1 km, then one more step.
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
    await expect(distanceText(page)).toHaveText('1 km');
    await page.keyboard.press('ArrowLeft');
    await expect(distanceText(page)).toHaveText('500 m');
    await expect(distance(page)).toHaveAttribute('aria-valuetext', '500 m');
    await expect(legend(page)).toHaveText('Kirkas alue: ruokakauppa alle 500 m tietä pitkin');
    expect(await zoneFilter(page)).toEqual(['>', ['get', 'km'], 0.5]);
    await expect.poll(() => hash(page)).toBe('#v=2&shops=0.5&map=9/62.2416/25.7473');
    // The first step is the shortest: another left arrow keeps it.
    await page.keyboard.press('ArrowLeft');
    await expect(distanceText(page)).toHaveText('500 m');
    expect(session.errors).toEqual([]);
  });

  test('Older release without the 500 m band: the control starts at 1 km', async ({ page }) => {
    await withMinKm(page, 1);
    const session = await openMap(page, '#v=2&shops=0.5&map=9/62.2416/25.7473');
    await expect(shopSwitch(page)).toBeChecked();
    await expect(distanceText(page)).toHaveText('1 km');
    await expect(legend(page)).toHaveText('Kirkas alue: ruokakauppa alle 1 km tietä pitkin');
    await expect.poll(() => zoneFilter(page)).toEqual(['>', ['get', 'km'], 1]);
    await waitForIdle(page);
    await distance(page).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(distanceText(page)).toHaveText('1 km');
    await page.keyboard.press('ArrowRight');
    await expect(distanceText(page)).toHaveText('2 km');
    expect(session.errors).toEqual([]);
  });

  test('Overlay in the link: shops=10 opens the overlay at 10 km and keeps the key order', async ({
    page,
  }) => {
    const session = await openMap(page, '#v=2&shops=10&map=9/62.2416/25.7473');
    await expect(shopSwitch(page)).toBeChecked();
    await expect(distanceText(page)).toHaveText('10 km');
    await expect(legend(page)).toHaveText('Kirkas alue: ruokakauppa alle 10 km tietä pitkin');
    await expect.poll(() => zoneFilter(page)).toEqual(['>', ['get', 'km'], 10]);
    expect(await hash(page)).toBe('#v=2&shops=10&map=9/62.2416/25.7473');
    // The overlay reports its distance before the map's style has loaded; nothing draws early.
    expect(session.errors).toEqual([]);
  });

  test('Invalid distance: shops=25, shops=1.5 and shops=abc leave the overlay off and are dropped', async ({
    page,
  }) => {
    for (const bad of ['25', '1.5', 'abc']) {
      const session = await openMap(page, `#v=2&s=price_m2.row&shops=${bad}&map=9/62.2416/25.7473`);
      await expect(shopSwitch(page)).not.toBeChecked();
      await expect(page.locator('#g-prices-dwelling')).toHaveValue('row');
      expect(await hash(page)).toBe('#v=2&s=price_m2.row&map=9/62.2416/25.7473');
      expect(session.shopRequests).toEqual([]);
    }
  });

  test('Tap a shop: the popup shows its name, chain and credit, and the area stays selected', async ({
    page,
  }) => {
    const session = await openMap(page, KUOKKALA);
    await expect(shopSwitch(page)).toBeChecked();
    await expect(page.locator('#area-panel-list')).toContainText('40100');
    await waitForIdle(page);
    const dot = await nearestDot(page);
    expect(dot).not.toBeNull();
    if (!dot) return;
    await page.mouse.click(dot.x, dot.y);
    await expect(popup(page)).toBeVisible();
    await expect(popup(page)).toContainText(dot.name);
    if (dot.chain && dot.chain !== dot.name) await expect(popup(page)).toContainText(dot.chain);
    await expect(popup(page)).toContainText('© OpenStreetMap contributors');
    // The area below the dot is not selected; the linked area stays.
    await expect(page.locator('#area-panel-list')).toContainText('40100');
    expect(await selectedOnMap(page, 40100)).toBe(true);
    expect(await hash(page)).toMatch(/&pno=40100&shops=5&map=/);

    await popup(page).getByRole('button', { name: 'Sulje' }).click();
    await expect(popup(page)).toBeHidden();
    expect(session.errors).toEqual([]);
  });

  test('Screen reader user: the list names the shops in view and a choice opens its popup', async ({
    page,
  }) => {
    await openMap(page, '#v=2&s=price_m2.flat2&shops=5&map=12/62.2416/25.7473');
    await waitForIdle(page);
    const summary = list(page).locator('summary');
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(summary).toHaveText(/^Näkyvät kaupat \(\d+\)$/);
    const items = list(page).getByRole('button');
    await expect(items.first()).toBeVisible();
    const count = Number(/\((\d+)\)/.exec((await summary.textContent()) ?? '')?.[1]);
    expect(count).toBeGreaterThan(1);
    expect(await items.count()).toBe(Math.min(count, 50));
    await expect(page.locator('#shops-count')).toHaveText(`${count} kauppaa näkymässä`);
    const names = await list(page).locator('li button > span:first-child').allTextContents();
    const sorted = [...names].sort(
      new Intl.Collator('fi', { sensitivity: 'base', numeric: true }).compare,
    );
    expect(names).toEqual(sorted);

    const first = names[0] ?? '';
    await items.first().focus();
    await page.keyboard.press('Enter');
    await expect(popup(page)).toBeVisible();
    await expect(popup(page)).toBeFocused();
    await expect(popup(page).locator('strong')).toHaveText(first);
    await page.keyboard.press('Escape');
    await expect(popup(page)).toBeHidden();

    // Too far out for single shops: the list asks to zoom in.
    await page.evaluate(() =>
      (window as unknown as E2eWindow).__investmap?.map.jumpTo({ zoom: 7 }),
    );
    await waitForIdle(page);
    await expect(list(page)).toContainText('Lähennä nähdäksesi kaupat');
    await expect(list(page).getByRole('button')).toHaveCount(0);
  });

  test('Fallback style: the attribution names OpenStreetMap contributors', async ({ page }) => {
    await openMap(page, '#v=2&s=price_m2.flat2&map=9/62.2416/25.7473');
    const attribution = page.locator('.maplibregl-ctrl-attrib');
    await expect(attribution).not.toContainText('OpenStreetMap contributors');
    await turnOn(page);
    const link = attribution.getByRole('link', { name: 'OpenStreetMap contributors' });
    // Turning shops on also starts conditions mode, which can take longer under a full run.
    await expect(link).toBeVisible({ timeout: 10_000 });
    await expect(link).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
    await expect(attribution).toContainText('Tilastokeskus');
  });

  test('Tiles missing: the switch turns off with an error and the statistics still work', async ({
    page,
  }) => {
    await page.route('**/k/**', (route) => route.fulfill({ status: 500, body: 'error' }));
    const session = await openMap(page, '#v=2&s=price_m2.flat2&map=9/62.2416/25.7473');
    await shopSwitch(page).check();
    await expect(page.locator('#shops-error')).toHaveText(
      'Kauppatietoja ei voitu ladata. Yritä uudelleen.',
      { timeout: 10_000 },
    );
    await expect(shopSwitch(page)).not.toBeChecked();
    await expect(distance(page)).toBeHidden();
    expect(await layerIds(page)).not.toContain(DIM_LAYER);
    await expect.poll(() => hash(page)).not.toMatch(/shops=/);
    // The statistics map keeps working.
    await page.locator('#g-prices-metric').selectOption('transactions');
    await expect.poll(() => hash(page)).toMatch(/^#v=2&s=transactions\.flat2&/);
    expect(session.errors).toEqual([]);
  });

  test('The about view names the OpenStreetMap shop data, its licence and limitations', async ({
    page,
  }) => {
    await openMap(page);
    await page.getByRole('button', { name: 'Tietoa aineistosta' }).click();
    const about = page.getByRole('dialog', { name: 'Tietoa aineistosta' }).locator('.about-shops');
    await expect(about).toBeVisible();
    await expect(about).toContainText(
      /OpenStreetMap, Geofabrikin Suomen-aineisto \d+\.\d+\.\d{4}\. Kauppoja on \d+\./,
    );
    await expect(about).toContainText('© OpenStreetMap contributors, lisenssi ODbL 1.0.');
    await expect(about).toContainText('vain Suomessa olevat kaupat');
    await expect(
      about.getByRole('link', { name: /Kauppa-aineiston julkaisu (shops|layers)-/ }),
    ).toHaveAttribute(
      'href',
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\/(shops|layers)-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/,
    );
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`No axe violations with the overlay on (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await openMap(page, '#v=2&s=price_m2.flat2&shops=5&map=12/62.2416/25.7473');
      await expect(shopSwitch(page)).toBeChecked();
      await waitForIdle(page);
      await list(page).locator('summary').click();
      await expect(list(page).getByRole('button').first()).toBeVisible();
      const dot = await nearestDot(page);
      if (dot) await page.mouse.click(dot.x, dot.y);
      await expect(popup(page)).toBeVisible();
      const scan = await new AxeBuilder({ page }).analyze();
      expect(scan.violations).toEqual([]);
    });
  }
});

test.describe('shop overlay on a phone', () => {
  test('the switch works inside the folded controls, without axe violations', async ({ page }) => {
    const session = await openMap(page, '#v=2&s=price_m2.flat2&map=12/62.2416/25.7473');
    await page.locator('#controls-toggle').click();
    await shopSwitch(page).focus();
    await page.keyboard.press('Space');
    await expect(shopSwitch(page)).toBeChecked();
    await expect(distance(page)).toBeVisible();
    await expect(distanceText(page)).toHaveText('5 km');
    await waitForIdle(page);
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations).toEqual([]);
    await expect.poll(() => hash(page)).toMatch(/&shops=5&map=/);
    expect(session.errors).toEqual([]);
  });
});
