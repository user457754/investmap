// Browser tests of the Kunta level's map, against the built site. They need a build whose
// statistics release has municipality series, and are skipped otherwise. Every request to another
// host is aborted, as in map.spec.ts, so the map uses the fallback style.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import {
  addCondition,
  card,
  cards,
  cardToggle,
  colour,
  dwelling,
  hash,
  heading,
  idle as waitForIdle,
  layerIds,
  open,
  openTab,
  setLimit,
  SLOW as SWITCH,
  tab,
} from './controls.ts';

const DESKTOP = {
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  isMobile: false,
  hasTouch: false,
};
const JYVASKYLA: [number, number] = [25.7473, 62.2416];
const MAP = `map=8/${JYVASKYLA[1]}/${JYVASKYLA[0]}`;
/** Two-room flat prices of the postal code areas around Jyväskylä. */
const VIEW = `lvl=pno&c=price_m2.flat2&${MAP}`;

interface KuntaMap {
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
}

type E2eWindow = { __investmap?: { map: KuntaMap } };

const openMap = async (page: Page, hash: string): Promise<string[]> =>
  (await open(page, `#v=3&${hash}`)).errors;

/** The statistics and distances a menu offers under one heading, or all of them. */
const entries = (page: Page, menu: 'colour-metric' | 'cond-add', heading?: string) =>
  page.locator(`#${menu} optgroup${heading ? `[label="${heading}"]` : ''} option`);
const headings = (page: Page, menu: string) =>
  page
    .locator(`#${menu} optgroup`)
    .evaluateAll((groups) => groups.map((g) => (g as HTMLOptGroupElement).label));

/** Opens the tab "Kunnat" and waits until the map has drawn it. */
async function toKunta(page: Page): Promise<void> {
  await openTab(page, 'kunta');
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
    await expect(dwelling(page).locator('option')).toHaveText([
      'Kerrostalot',
      'Rivitalot',
      'Kaikki',
    ]);
    // Jyväskylä has a colour of its own, not the no-data one.
    const colours = JSON.stringify(
      await page.evaluate(() =>
        (window as unknown as E2eWindow).__investmap?.map.getPaintProperty(
          'kunta-fill',
          'fill-color',
        ),
      ),
    );
    expect(colours).toMatch(/179[,\]]/);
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
    const count = page.locator('#legend-classes .no-data + span');
    await expect(count).toHaveText(/^Ei tietoa \(\d+ kuntaa\)$/);
    await openTab(page, 'pno');
    await waitForIdle(page);
    expect(await where()).toEqual(before);
    expect(await visibility(page, 'pno-fill')).toBe('visible');
    expect(await visibility(page, 'kunta-fill')).toBe('none');
    expect((await featureAt(page, 'pno-fill', JYVASKYLA))?.properties['posti_alue']).toMatch(
      /^40\d{3}$/,
    );
    await expect(heading(page)).toHaveText(/^Neliöhinta, kerrostalokaksiot, \d{4}$/);
    await expect(count).toHaveText(/^Ei tietoa \(\d[\d\s]* aluetta\)$/);
  });

  test('Each tab offers its own statistics, and "Kunnat" only the stations as a distance', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    for (const id of ['net_migration_rate', 'employment_rate', 'crime_rate']) {
      await expect(page.locator(`#colour-metric [value="${id}"]`)).toHaveCount(0);
      await expect(page.locator(`#cond-add [value="${id}"]`)).toHaveCount(0);
    }
    expect(await headings(page, 'cond-add')).toContain('Palvelut');
    await toKunta(page);
    const own = ['Hinnat ja vuokrat', 'Kysyntä', 'Turvallisuus'];
    expect(await headings(page, 'colour-metric')).toEqual(own);
    expect(await headings(page, 'cond-add')).toEqual([
      ...own.slice(0, 2),
      'Julkinen liikenne',
      'Turvallisuus',
    ]);
    await expect(entries(page, 'cond-add', 'Julkinen liikenne')).toHaveText(['Juna-asemat']);
    // The population change and the projected change, none of the postal code statistics.
    const demand = await entries(page, 'colour-metric', 'Kysyntä').allTextContents();
    expect(demand.slice(0, 2)).toEqual(['Väkiluvun muutos, %', 'Ennustettu väestönmuutos, %']);
    expect(demand).toContain('Työllisyysaste');
    expect(demand).not.toContain('Asukkaat');
    const axe = await new AxeBuilder({ page }).include('#panel').analyze();
    expect(axe.violations).toEqual([]);
  });

  test('Two-room flats to Kerrostalot: the limit is kept and the map shows who meets it', async ({
    page,
  }) => {
    await openMap(page, `lvl=pno&c=price_m2.flat2&f=price_m2.flat2:-2500&${MAP}`);
    await toKunta(page);
    await expect
      .poll(() => hash(page), SWITCH)
      .toMatch(/&c=price_m2\.flats&f=price_m2\.flats:-2500&/);
    await expect(page.locator('#cond-count')).toHaveText(/^\d+ \/ \d+ kuntaa täyttää ehdot$/);
    // The conditions are drawn on the municipalities.
    const sources = await page.evaluate(
      () =>
        (window as unknown as E2eWindow).__investmap?.map
          .getStyle()
          .layers.filter((l) => l.id.startsWith('cond-'))
          .map((l) => l.source) ?? [],
    );
    expect(sources).toEqual(['kunta', 'kunta']);
    await openTab(page, 'pno');
    await expect
      .poll(() => hash(page), SWITCH)
      .toMatch(/&c=price_m2\.flat2&f=price_m2\.flat2:-2500&/);
  });

  test('What the other tab lacks comes back: a crime rate limit, and shops at 1 km', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openMap(page, `lvl=pno&c=price_m2.studio&shops=1&${MAP}`);
    await expect(card(page, 'shops')).toContainText('alle 1 km');
    await toKunta(page);
    await expect(cards(page)).toHaveCount(0);
    expect((await layerIds(page)).filter((id) => /^(shops|cond)-/.test(id))).toEqual([]);
    await expect.poll(() => hash(page), SWITCH).toBe(`#v=3&lvl=kunta&c=price_m2.flats&${MAP}`);
    await addCondition(page, 'crime_rate');
    await setLimit(page, 'crime_rate', 'max', '80');
    await openTab(page, 'pno');
    // Studios again, and no crime rate.
    await expect
      .poll(() => hash(page), SWITCH)
      .toBe(`#v=3&lvl=pno&c=price_m2.studio&shops=1&${MAP}`);
    await expect(cards(page)).toHaveCount(1);
    await openTab(page, 'kunta');
    await expect(cards(page)).toHaveCount(1);
    await expect(card(page, 'crime_rate')).toContainText('enintään 80');
  });

  test('Statistic with no source in the other tab: the map shows two-room flat prices', async ({
    page,
  }) => {
    await openMap(page, `lvl=kunta&c=crime_rate&${MAP}`);
    await openTab(page, 'pno');
    await expect(heading(page)).toHaveText(/^Neliöhinta, kerrostalokaksiot, \d{4}$/);
    await openTab(page, 'kunta');
    await expect(heading(page)).toHaveText(/^Tietoon tulleet rikokset/);
  });

  test('Crime rate: per 1 000 residents, counted where they happened, with what it counts', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    await colour(page).selectOption('crime_rate');
    await expect(heading(page)).toHaveText(
      /^Tietoon tulleet rikokset \/ 1\u00a0000 asukasta, \d{4}$/,
    );
    await expect(page.locator('#legend-note')).toHaveText('Rikokset tekokunnan mukaan');
    await expect(page.locator('#controls')).toContainText(
      /tapahtuivat.*vain rikoslain rikokset, ei rikkomuksia/,
    );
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
    await openTab(page, 'pno');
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

  test('Link to Jyväskylä at the Kunta level: the level, population change from 0 % and its panel', async ({
    page,
  }) => {
    const errors = await openMap(page, `lvl=kunta&c=pop_change&f=pop_change:0-&kunta=179&${MAP}`);
    await expect(tab(page, 'kunta')).toHaveAttribute('aria-selected', 'true');
    await expect(heading(page)).toHaveText(/^Väkiluvun muutos, %, \d{4}$/);
    await expect(cardToggle(page, 'pop_change')).toHaveText('Väkiluvun muutos, % vähintään 0 %');
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('Jyväskylä (179)');
    await expect
      .poll(() => hash(page), SWITCH)
      .toBe(`#v=3&lvl=kunta&c=pop_change&f=pop_change:0-&kunta=179&${MAP}`);
    expect(errors).toEqual([]);
  });

  test('Municipality that misses one of three conditions: its panel lists each with its state', async ({
    page,
  }) => {
    const conditions = 'price_m2.all:1-,crime_rate:-1,pop_change:-100-';
    await openMap(page, `lvl=kunta&c=price_m2.all&f=${conditions}&kunta=179&${MAP}`);
    const list = page.locator('#area-panel-list');
    await expect(list).toContainText(/Neliöhinta, kaikki, \d{4}: vähintään 1 €\/m²\s*täyttyy \(/);
    await expect(list).toContainText(/asukasta, \d{4}: enintään 1 \/[^:]*ei täyty \(/);
    await expect(list).toContainText(/Väkiluvun muutos, %, \d{4}: vähintään −100 %\s*täyttyy \(/);
  });

  test('Unknown municipality: the Kunta level with nothing selected', async ({ page }) => {
    await openMap(page, `lvl=kunta&c=price_m2.flats&kunta=999&${MAP}`);
    await expect(tab(page, 'kunta')).toHaveAttribute('aria-selected', 'true');
    await expect(heading(page)).toHaveText(/^Neliöhinta, kerrostalot/, SWITCH);
    await expect(panel(page)).toBeHidden();
    await expect.poll(() => hash(page), SWITCH).toMatch(/^#v=3&lvl=kunta&c=price_m2\.flats&map=/);
  });

  test('The link follows the level: lvl=kunta and kunta=179, then pno again at the postal code level', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    await toKunta(page);
    await expect.poll(() => hash(page)).toMatch(/^#v=3&lvl=kunta&c=price_m2\.flats&map=/);
    await clickAt(page, JYVASKYLA);
    await expect.poll(() => hash(page)).toMatch(/&kunta=179&/);
    expect(await hash(page)).not.toMatch(/pno=/);
    // An older link without a level is of the postal code areas.
    await page.evaluate(() => (location.hash = '#v=2&s=price_m2.flat2&pno=40100'));
    await expect(tab(page, 'pno')).toHaveAttribute('aria-selected', 'true', SWITCH);
    await expect(page.locator('#area-panel-list dd').first()).toHaveText('40100', SWITCH);
    await expect
      .poll(() => hash(page), SWITCH)
      .toMatch(/^#v=3&lvl=pno&c=price_m2\.flat2&pno=40100&map=/);
  });

  test('Tietoa aineistosta: the municipality tables by name, and the six explanations', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    await page.locator('#info-open').click();
    await page.locator('#about-link').click();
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

  test('A station and a growing population: two conditions, outlined in growing municipalities', async ({
    page,
  }) => {
    const errors = await openMap(page, `lvl=kunta&c=price_m2.all&f=pop_change:0-&rail=5&${MAP}`);
    await expect(cards(page)).toHaveText([
      /^Väkiluvun muutos, % vähintään 0 %/,
      /^Juna-asema alle 5 km tietä pitkin/,
    ]);
    await expect(page.locator('#cond-count')).toHaveText(/kuntaa täyttää tilastoehdot/);
    // Land within 5 km of a station in a growing municipality: the zone's edge is drawn there.
    await expect.poll(() => layerIds(page), SWITCH).toContain('cond-edge');
    const ids = await layerIds(page);
    const at = (id: string) => ids.indexOf(id);
    expect(at('kunta-fill')).toBeGreaterThan(-1);
    for (const cover of ['cond-cover', 'rail-cover']) {
      expect(at(cover)).toBeGreaterThan(at('kunta-fill'));
      expect(at('cond-edge')).toBeGreaterThan(at(cover));
    }
    expect(at('cond-edge')).toBeGreaterThan(at('kunta-line'));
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
