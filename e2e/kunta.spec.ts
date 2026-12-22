// Browser tests of the Kunta level's map, against the built site. They need a build whose
// statistics release has municipality series, and are skipped otherwise. Every request to another
// host is aborted, as in map.spec.ts, so the map uses the fallback style.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const DESKTOP = { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false };
const JYVASKYLA: [number, number] = [25.7473, 62.2416];
const MAP = `map=8/${JYVASKYLA[1]}/${JYVASKYLA[0]}`;
/** Two-room flat prices ticked, around Jyväskylä. */
const VIEW = `s=price_m2.flat2&${MAP}`;

interface KuntaMap {
  loaded(): boolean;
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getLayer(id: string): unknown;
  getLayoutProperty(id: string, name: string): unknown;
  getPaintProperty(id: string, name: string): unknown;
  getFilter(id: string): unknown;
  getStyle(): { layers: { id: string; source?: string }[] };
  project(lngLat: [number, number]): { x: number; y: number };
  queryRenderedFeatures(
    point: { x: number; y: number },
    options: { layers: string[] },
  ): { id?: number; properties: Record<string, unknown> }[];
  queryRenderedFeatures(options: { layers: string[] }): unknown[];
}

type E2eWindow = { __investmap?: { map: KuntaMap } };

async function openMap(page: Page, hash = ''): Promise<string[]> {
  const errors: string[] = [];
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) =>
    new URL(route.request().url()).host === local ? route.fallback() : route.abort(),
  );
  await page.goto(`/?e2e#v=2&${hash}`);
  await page.waitForFunction(
    () => (window as unknown as E2eWindow).__investmap?.map.loaded() === true,
  );
  return errors;
}

function waitForIdle(page: Page): Promise<unknown> {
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

const kunta = (page: Page) => page.getByRole('radio', { name: 'Kunta' });
const pno = (page: Page) => page.getByRole('radio', { name: 'Postinumeroalue' });
const heading = (page: Page) => page.locator('#legend-heading');
const hash = (page: Page) => page.evaluate(() => location.hash);
/** The labels of the statistic groups shown, in order. */
const groups = (page: Page) => page.locator('#controls .sgroup > legend label').allTextContents();
const tick = (page: Page, name: string) => page.getByRole('checkbox', { name, exact: true });

/**
 * How long a change of level may take in the test browser, whose map draws in software: the
 * Kunta level's code, index, tiles and values load, and the map draws them.
 */
const SWITCH = { timeout: 15_000 };

/** Chooses the Kunta level and waits until it is shown and the map has drawn it. */
async function toKunta(page: Page): Promise<void> {
  await kunta(page).check();
  await expect(page.locator('#announce')).toHaveText('Taso: Kunta', SWITCH);
  await waitForIdle(page);
}

const visibility = (page: Page, id: string) =>
  page.evaluate(
    (layer) =>
      (window as unknown as E2eWindow).__investmap?.map.getLayoutProperty(layer, 'visibility'),
    id,
  );

/** The feature under a place on the level's fill layer. */
const featureAt = (page: Page, layer: string, lngLat: [number, number]) =>
  page.evaluate(
    ([layer, lngLat]) => {
      const map = (window as unknown as E2eWindow).__investmap?.map;
      const point = map?.project(lngLat);
      const f = point && map?.queryRenderedFeatures(point, { layers: [layer] })[0];
      return f ? { id: f.id, properties: f.properties } : null;
    },
    [layer, lngLat] as const,
  );

test.describe('the Kunta level', () => {
  test.use(DESKTOP);

  test.beforeEach(async ({ request }) => {
    const manifest = (await (await request.get('/data-manifest.json')).json()) as {
      kunta?: unknown;
    };
    test.skip(!manifest.kunta, 'the build has no municipality series');
    // Drawing the municipalities the first time takes seconds in the test browser's software
    // rendering at the phone project's pixel density.
    test.slow();
  });

  test('Jyväskylä as one shape, coloured by the price of Kerrostalot', async ({ page }) => {
    const errors = await openMap(page, VIEW);
    await toKunta(page);
    expect(await visibility(page, 'kunta-fill')).toBe('visible');
    expect(await visibility(page, 'pno-fill')).toBe('none');
    expect(await featureAt(page, 'kunta-fill', JYVASKYLA)).toEqual({
      id: 179,
      properties: { kunta: '179' },
    });
    await expect(heading(page)).toHaveText(/^Neliöhinta, kerrostalot, \d{4}$/);
    await expect(page.locator('#g-prices-dwelling option')).toHaveText([
      'Kerrostalot',
      'Rivitalot',
      'Kaikki',
    ]);
    // Jyväskylä has a colour of its own, not the no-data one.
    const colour = JSON.stringify(
      await page.evaluate(() =>
        (window as unknown as E2eWindow).__investmap?.map.getPaintProperty(
          'kunta-fill',
          'fill-color',
        ),
      ),
    );
    expect(colour).toMatch(/179[,\]]/);
    expect(errors).toEqual([]);
  });

  test('Back to postal code areas: drawn again without the map moving', async ({ page }) => {
    await openMap(page, VIEW);
    const where = () =>
      page.evaluate(() => {
        const map = (window as unknown as E2eWindow).__investmap?.map;
        return map && { ...map.getCenter(), zoom: map.getZoom() };
      });
    const before = await where();
    await toKunta(page);
    await pno(page).check();
    await expect(page.locator('#announce')).toHaveText('Taso: Postinumeroalue', SWITCH);
    await waitForIdle(page);
    expect(await where()).toEqual(before);
    expect(await visibility(page, 'pno-fill')).toBe('visible');
    expect(await visibility(page, 'kunta-fill')).toBe('none');
    expect((await featureAt(page, 'pno-fill', JYVASKYLA))?.properties['posti_alue']).toMatch(
      /^40\d{3}$/,
    );
    await expect(heading(page)).toHaveText(/^Neliöhinta, kerrostalokaksiot, \d{4}$/);
  });

  test('Municipality-only group: Muuttoliike, Työpaikat and Turvallisuus at the Kunta level only', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    expect(await groups(page)).not.toContain('Muuttoliike');
    await toKunta(page);
    expect(await groups(page)).toEqual([
      'Asuntokaupat',
      'Vuokrat',
      'Väestö',
      'Tulot',
      'Muuttoliike',
      'Työpaikat',
      'Turvallisuus',
    ]);
    // Väestö offers only the population change.
    await tick(page, 'Väestö').check();
    await expect(page.locator('#g-population-metric option')).toHaveText(['Väkiluvun muutos, %']);
    const axe = await new AxeBuilder({ page }).include('#controls').analyze();
    expect(axe.violations).toEqual([]);
  });

  test('Two-room flats to Kerrostalot: the limit is kept and the map shows who meets it', async ({
    page,
  }) => {
    await openMap(page, `s=price_m2.flat2:-2500&${MAP}`);
    await toKunta(page);
    await expect.poll(() => hash(page), SWITCH).toMatch(/s=price_m2\.flats:-2500&/);
    // Conditions mode on the municipalities.
    const sources = await page.evaluate(
      () =>
        (window as unknown as E2eWindow).__investmap?.map
          .getStyle()
          .layers.filter((l) => l.id.startsWith('cond-'))
          .map((l) => l.source) ?? [],
    );
    expect(sources).toEqual(['kunta']);
    await pno(page).check();
    await expect.poll(() => hash(page), SWITCH).toMatch(/s=price_m2\.flat2:-2500&/);
  });

  test('Statistic with no source at the new level: Muuttoliike is unticked', async ({ page }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    await tick(page, 'Muuttoliike').check();
    await expect.poll(() => hash(page), SWITCH).toMatch(/net_migration_rate/);
    await pno(page).check();
    await expect(page.locator('#announce')).toHaveText('Taso: Postinumeroalue', SWITCH);
    expect(await groups(page)).not.toContain('Muuttoliike');
    await expect.poll(() => hash(page), SWITCH).not.toMatch(/net_migration_rate/);
  });

  test('Crime rate legend: per 1 000 residents, crimes counted where they happened', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    await tick(page, 'Asuntokaupat').uncheck();
    await tick(page, 'Turvallisuus').check();
    await expect(heading(page)).toHaveText(
      /^Tietoon tulleet rikokset \/ 1\u00a0000 asukasta, \d{4}$/,
    );
    await expect(page.locator('#legend-note')).toHaveText('Rikokset tekokunnan mukaan');
  });

  test('Shops at the Kunta level: one condition under the hatching, outlined in the municipalities that meet everything', async ({
    page,
  }) => {
    await openMap(page, `s=price_m2.flat2&shops=5&${MAP}`);
    await toKunta(page);
    await expect(heading(page)).toHaveText('2 ehtoa', SWITCH);
    const ids =
      (await page.evaluate(() =>
        (window as unknown as E2eWindow).__investmap?.map.getStyle().layers.map((l) => l.id),
      )) ?? [];
    const at = (id: string) => ids.indexOf(id);
    expect(at('kunta-fill')).toBeGreaterThan(-1);
    expect(at('shops-dim')).toBeGreaterThan(at('kunta-fill'));
    expect(at('kunta-nodata')).toBeGreaterThan(at('shops-dim'));
    expect(at('shops-outline')).toBeGreaterThan(at('kunta-line'));
    const filter = await page.evaluate(() =>
      (window as unknown as E2eWindow).__investmap?.map.getFilter('shops-outline'),
    );
    expect(JSON.stringify(filter)).toContain('["get","kunta"]');
    // Every municipality in view has a price, so the zone's edge is drawn.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as E2eWindow).__investmap?.map.queryRenderedFeatures({
                layers: ['shops-outline'],
              }).length ?? 0,
          ),
        SWITCH,
      )
      .toBeGreaterThan(0);
  });
});
