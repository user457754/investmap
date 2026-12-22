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
  jumpTo(options: { center: [number, number]; zoom: number }): void;
  getFeatureState(feature: { source: string; sourceLayer: string; id: number }): {
    selected?: boolean;
  };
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

/** Centres the map on a place, waits for it to draw, and clicks the place. */
async function clickAt(page: Page, lngLat: [number, number], zoom = 9): Promise<void> {
  await page.evaluate(
    ([center, z]) => (window as unknown as E2eWindow).__investmap?.map.jumpTo({ center, zoom: z }),
    [lngLat, zoom] as const,
  );
  await waitForIdle(page);
  const point = await page.evaluate(
    (center) => (window as unknown as E2eWindow).__investmap?.map.project(center) ?? { x: 0, y: 0 },
    lngLat,
  );
  const box = await page.locator('#map').boundingBox();
  await page.mouse.click((box?.x ?? 0) + point.x, (box?.y ?? 0) + point.y);
}

const ESPOO: [number, number] = [24.656, 60.205];
const KAUNIAINEN: [number, number] = [24.728, 60.211];
const panel = (page: Page) => page.locator('#area-panel');
const figures = (page: Page) => page.locator('#area-panel .panel-figures');
/** The figure row of a label. */
const figure = (page: Page, label: string) =>
  figures(page).locator('.figure', { has: page.getByText(label, { exact: true }) });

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
    // The counts name municipalities at the Kunta level.
    const count = page.locator('#controls').getByText(/^\d+ \/ \d+ (kuntaa|aluetta)$/);
    await expect(count).toHaveText(/^\d+ \/ \d+ kuntaa$/);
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
    await expect(count).toHaveText(/^\d+ \/ \d{3,} aluetta$/);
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
    // Väestö offers the population change and the projected change, none of its postal statistics.
    await tick(page, 'Väestö').check();
    await expect(page.locator('#g-population-metric option')).toHaveText([
      'Väkiluvun muutos, %',
      'Ennustettu väestönmuutos, %',
    ]);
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

  test('Clicking Jyväskylä: highlighted, and its panel with every statistic and six charts', async ({
    page,
  }) => {
    const errors = await openMap(page, VIEW);
    await toKunta(page);
    await clickAt(page, JYVASKYLA);
    await expect(panel(page)).toBeVisible();
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('Jyväskylä (179)');
    await expect(page.locator('#announce')).toHaveText('Jyväskylä (179)');
    await expect(figures(page)).toBeVisible(SWITCH);
    await expect(figures(page).locator('h4')).toHaveText([
      'Asuntokaupat',
      'Asuntokaupat, neljännesvuosittain',
      'Vuokrat',
      'Väestö',
      'Tulot',
      'Muuttoliike',
      'Työpaikat',
      'Turvallisuus',
    ]);
    await expect(figure(page, 'Neliöhinta, kerrostalot').first()).toContainText(
      /€\/m².*taulukko 13mx, \d{4}/,
    );
    const crime = figure(page, 'Tietoon tulleet rikokset / 1\u00a0000 asukasta');
    await expect(crime).toContainText('Rikokset tekokunnan mukaan');
    await expect(crime).toContainText(/laskettu, taulukko 13ex, \d{4}/);
    // The projection names its base and target years, 16 years apart, and has no chart.
    const projection = figure(page, 'Ennustettu väestönmuutos, %');
    await expect(projection).toContainText(/%.*taulukko 14wx, ennuste \d{4}–\d{4}/);
    const [, base, target] =
      /ennuste (\d{4})–(\d{4})/.exec((await projection.textContent()) ?? '') ?? [];
    expect(Number(target) - Number(base)).toBe(16);
    await expect(page.locator('#area-panel .panel-charts figure')).toHaveCount(6);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as E2eWindow).__investmap?.map.getFeatureState({
            source: 'kunta',
            sourceLayer: 'kunta',
            id: 179,
          }).selected,
      ),
    ).toBe(true);
    const results = await new AxeBuilder({ page }).include('#area-panel').analyze();
    expect(results.violations).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('Espoo and Kauniainen share a quarterly figure, with its note', async ({ page }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    const shared: string[] = [];
    for (const [place, name] of [
      [ESPOO, 'Espoo (049)'],
      [KAUNIAINEN, 'Kauniainen (235)'],
    ] as const) {
      await clickAt(page, place, 11);
      await expect(page.locator('#area-panel-list dd').first()).toHaveText(name);
      const quarterly = figures(page)
        .locator('h4', { hasText: 'Asuntokaupat, neljännesvuosittain' })
        .locator('+ dl .figure')
        .first();
      await expect(quarterly).toContainText('Espoon ja Kauniaisten yhteinen luku', SWITCH);
      shared.push((await quarterly.locator('.figure-value').textContent()) ?? '');
    }
    expect(shared[0]).toMatch(/€\/m²/);
    expect(shared[1]).toBe(shared[0]);
  });

  test('Table at the Kunta level: one row per municipality, and filtering "jyv" leaves Jyväskylä', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    await page.locator('#table-open').click();
    const rows = page.locator('#table-view tbody tr');
    await expect(page.locator('#table-view thead th')).toHaveText([
      /^Kuntanumero/,
      /^Kunta/,
      /^Neliöhinta/,
    ]);
    const total = await page.evaluate(
      async () =>
        ((await (await fetch('/data-manifest.json')).json()) as { kunta: { areas: string } }).kunta
          .areas,
    );
    const index = (await (await page.request.get(`/${total}`)).json()) as { codes: string[] };
    await expect(rows).toHaveCount(index.codes.length);
    await page.locator('#table-filter').fill('jyv');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('td').first()).toHaveText('Jyväskylä');
    await rows.first().getByRole('button', { name: 'Valitse Jyväskylä (179)' }).click();
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('Jyväskylä (179)');
    // Back at the postal code level the open table lists the postal code areas again.
    await pno(page).check();
    await expect(page.locator('#announce')).toHaveText('Taso: Postinumeroalue', SWITCH);
    await expect(page.locator('#table-view thead th').first()).toHaveText(/^Postinumero/);
  });

  test('Searching a postal code: 40100 selects Jyväskylä and opens its panel', async ({ page }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    const input = page.locator('#search-input');
    await input.focus();
    await input.pressSequentially('40100');
    await expect(page.locator('#search-list li').first()).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('Jyväskylä (179)');
    await expect(page.locator('#area-panel-heading')).toBeFocused();
    // The map moves to the whole municipality, not to the postal code area.
    await waitForIdle(page);
    const zoom = await page.evaluate(() =>
      (window as unknown as E2eWindow).__investmap?.map.getZoom(),
    );
    expect(zoom).toBeLessThan(10);
  });

  test('Crime help: the "i" button opens what the figure counts', async ({ page }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    const help = page.getByRole('button', { name: 'Tietoa tilastosta: tietoon tulleet rikokset' });
    await help.click();
    const pop = page.locator('#help-safety');
    await expect(pop).toBeVisible();
    await expect(pop).toHaveText(/tapahtuivat.*vain rikoslain rikokset, ei rikkomuksia/);
    const results = await new AxeBuilder({ page }).include('#controls').analyze();
    expect(results.violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();
    await expect(help).toBeFocused();
  });

  test('Link to Jyväskylä at the Kunta level: the level, population change from 0 % and its panel', async ({
    page,
  }) => {
    const errors = await openMap(page, `lvl=kunta&s=pop_change:0-&kunta=179&${MAP}`);
    await expect(kunta(page)).toBeChecked(SWITCH);
    // A limit makes it a condition.
    await expect(heading(page)).toHaveText('1 ehto', SWITCH);
    await expect(page.locator('#legend-note')).toHaveText(
      /^Väkiluvun muutos, %, \d{4}: vähintään 0 %$/,
    );
    await expect(page.locator('#g-population-range-min')).toHaveValue('0');
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('Jyväskylä (179)');
    await expect
      .poll(() => hash(page), SWITCH)
      .toBe(`#v=2&lvl=kunta&s=pop_change:0-&kunta=179&map=8/${JYVASKYLA[1]}/${JYVASKYLA[0]}`);
    expect(errors).toEqual([]);
  });

  test('Unknown municipality: the Kunta level with nothing selected', async ({ page }) => {
    await openMap(page, `lvl=kunta&s=price_m2.flats&kunta=999&${MAP}`);
    await expect(kunta(page)).toBeChecked(SWITCH);
    await expect(heading(page)).toHaveText(/^Neliöhinta, kerrostalot/, SWITCH);
    await expect(panel(page)).toBeHidden();
    await expect.poll(() => hash(page), SWITCH).toMatch(/^#v=2&lvl=kunta&s=price_m2\.flats&map=/);
  });

  test('The link follows the level: lvl=kunta and kunta=179, then pno again at the postal level', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    await expect.poll(() => hash(page)).toMatch(/^#v=2&lvl=kunta&s=price_m2\.flats&map=/);
    await clickAt(page, JYVASKYLA);
    await expect.poll(() => hash(page)).toMatch(/&kunta=179&/);
    expect(await hash(page)).not.toMatch(/pno=/);
    // An address bar change without lvl goes back to the postal code areas.
    await page.evaluate(() => (location.hash = '#v=2&s=price_m2.flat2&pno=40100'));
    await expect(pno(page)).toBeChecked(SWITCH);
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('40100', SWITCH);
    await expect.poll(() => hash(page), SWITCH).toMatch(/^#v=2&s=price_m2\.flat2&pno=40100&map=/);
  });

  test('Tietoa aineistosta: the municipality tables by name, and the six explanations', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    await page.getByRole('button', { name: 'Tietoa aineistosta' }).click();
    const about = page.getByRole('dialog', { name: 'Tietoa aineistosta' });
    for (const [id, name] of [
      ['13mx', 'Osakeasuntojen hinnat kunnittain, vuosittain'],
      ['13ex', 'Tietoon tulleet rikokset tekokunnan mukaan'],
      ['142h', 'Kuntien avainluvut'],
      ['14wx', 'Väestöennuste: väestö iän ja sukupuolen mukaan alueittain'],
    ]) {
      await expect(about.getByRole('listitem').filter({ hasText: id })).toHaveText(
        new RegExp(`${name}\\s*taulukko ${id}, päivitetty \\d{1,2}\\.\\d{1,2}\\.\\d{4}`),
      );
    }
    const section = about.locator('section', {
      has: page.getByRole('heading', { name: 'Kunnat' }),
    });
    await expect(section.locator('p')).toHaveCount(6);
    await expect(section).toContainText('koottu postinumeroalueista');
    await expect(section).toContainText('vain rikoslain rikokset, ei rikkomuksia');
    await expect(section).toContainText('Espoon ja Kauniaisten');
    const results = await new AxeBuilder({ page }).include('#about').analyze();
    expect(results.violations).toEqual([]);
  });

  test('Shops and a growing population: two conditions, and the zone outlined in growing municipalities', async ({
    page,
  }) => {
    const errors = await openMap(page, `lvl=kunta&s=pop_change:0-&shops=5&${MAP}`);
    await expect(kunta(page)).toBeChecked(SWITCH);
    await expect(heading(page)).toHaveText('2 ehtoa', SWITCH);
    await expect(page.locator('#legend-note')).toHaveText(
      /Väkiluvun muutos, %, \d{4}: vähintään 0 %\s+Ruokakauppa alle 5 km tietä pitkin/,
    );
    await waitForIdle(page);
    const ids = await page.evaluate(
      () =>
        (window as unknown as E2eWindow).__investmap?.map.getStyle().layers.map((l) => l.id) ?? [],
    );
    expect(ids).toContain('cond-0');
    expect(ids).toContain('shops-dim');
    // Land within 5 km of a shop in a growing municipality: the zone's edge is drawn there.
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
    expect(errors).toEqual([]);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`No axe violations at the Kunta level with a panel open (${colorScheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await openMap(page, VIEW);
      await toKunta(page);
      await clickAt(page, JYVASKYLA);
      await expect(figures(page)).toBeVisible(SWITCH);
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    });
  }
});
