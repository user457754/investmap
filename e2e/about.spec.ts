// Browser tests of the "About the data" view and its disclaimer, against the built site. Every
// request to another host is aborted, as in map.spec.ts. The default project is a phone; one group
// runs on a desktop screen.

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

import { openControls } from './controls.ts';

const SOURCES_FILE = /\/data\/sources\.[0-9a-f]{8}\.json$/;
/** The edge of a 250 m zone is only two or three cells of the 100 m grid from the place. */
const ROUGH_EDGE =
  /Alueen reuna on noin 100 metrin tarkkuudella oikein, joten lyhimmillä etäisyyksillä se on suuntaa antava/;
const DISCLAIMER = 'Tiedot ovat tilastoja, eivät sijoitusneuvontaa.';

type E2eWindow = { __investmap?: { map: { loaded(): boolean } }; __cspViolations?: unknown[] };

interface Session {
  errors: string[];
  sourcesRequests: string[];
}

async function watch(page: Page): Promise<Session> {
  const session: Session = { errors: [], sourcesRequests: [] };
  await page.addInitScript(() => {
    const w = window as unknown as { __cspViolations: string[] };
    w.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      w.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => {
    if (SOURCES_FILE.test(request.url())) session.sourcesRequests.push(request.url());
  });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    // fallback() lets a test's own earlier route (a failing file) see the request.
    return url.host === local ? route.fallback() : route.abort();
  });
  return session;
}

async function openMap(page: Page): Promise<Session> {
  const session = await watch(page);
  await page.goto('/?e2e');
  await page.waitForFunction(
    () => (window as unknown as E2eWindow).__investmap?.map.loaded() === true,
  );
  return session;
}

const infoButton = (page: Page) => page.getByRole('button', { name: 'Tietojen lähteet' });
const aboutLink = (page: Page) => page.getByRole('button', { name: 'Tietoa aineistosta' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Tietoa aineistosta' });
const toggle = (page: Page) => page.locator('#controls-toggle');

/** Opens the view as a user would: from the popup of the legend's info button. */
async function openAbout(page: Page): Promise<void> {
  await openControls(page);
  await infoButton(page).click();
  await aboutLink(page).click();
  await expect(dialog(page)).toBeVisible();
}

test('On a data error the info button still opens the view', async ({ page }) => {
  await watch(page);
  await page.route('**/data-manifest.json', (route) => route.fulfill({ status: 500 }));
  await page.goto('/?e2e');
  await expect(page.locator('#status')).toHaveText(
    'Karttatietoja ei voitu ladata. Yritä hetken päästä uudelleen.',
  );
  await openAbout(page);
  await expect(dialog(page)).toContainText(DISCLAIMER);
});

test.describe('about the data', () => {
  test('Not loaded at start-up: the sources file loads only when the view is opened', async ({
    page,
  }) => {
    const session = await openMap(page);
    expect(session.sourcesRequests).toEqual([]);
    // The disclaimer is in the view only, not on the map page.
    await openControls(page);
    await expect(page.getByText(DISCLAIMER)).toHaveCount(0);
    await openAbout(page);
    await expect.poll(() => session.sourcesRequests.length).toBe(1);
  });

  test('Open and close with the keyboard: focus moves in, Escape closes, focus is back on the button', async ({
    page,
  }) => {
    await openMap(page);
    await toggle(page).focus();
    await page.keyboard.press('Enter');
    await infoButton(page).focus();
    await page.keyboard.press('Enter');
    // The popup takes the focus to its link.
    await expect(aboutLink(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText('Tietoa aineistosta');
    expect(await dialog(page).evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await expect(dialog(page).getByRole('button', { name: 'Sulje' })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(infoButton(page)).toBeFocused();
  });

  test('Close button: the view closes and the map is usable again', async ({ page }) => {
    await openMap(page);
    await openAbout(page);
    await dialog(page).getByRole('button', { name: 'Sulje' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(infoButton(page)).toBeFocused();
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('Schools and daycares: sources with dates, counts and licences, the release and the limitations', async ({
    page,
  }) => {
    const response = await page.request.get('/data-manifest.json');
    const manifest = (await response.json()) as Record<string, unknown>;
    test.skip(!('school' in manifest && 'daycare' in manifest), 'the release has no such layers');
    await openMap(page);
    await openAbout(page);
    const about = dialog(page).locator('.about-places');
    await expect(about.getByRole('heading', { name: 'Koulut ja päiväkodit' })).toBeVisible();
    for (const text of [
      /Tilastokeskus, oppilaitosrekisteri 20\d{2}, CC BY 4\.0\. Peruskouluja on \d+ ja lukioita \d+/,
      /Suomi\.fi-palvelutietovaranto, luettu \d+\.\d+\.\d{4}, CC0, ja OpenStreetMap \d+\.\d+\.\d{4}\. Päiväkoteja on \d+\./,
      /© OpenStreetMap contributors, lisenssi ODbL 1\.0/,
      /eivät erityiskoulut/,
      /riippuu kunnasta, ja yksityisiä päiväkoteja voi puuttua/,
      /autolla ajettavia yleisiä teitä pitkin/,
      ROUGH_EDGE,
    ]) {
      await expect(about).toContainText(text);
    }
    await expect(about.getByRole('link')).toHaveAttribute(
      'href',
      /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/tag\/layers-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/,
    );
    const scan = await new AxeBuilder({ page }).include('#about').analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  test('Shops: the limitations say that the edge is rough at the shortest distances', async ({
    page,
  }) => {
    const response = await page.request.get('/data-manifest.json');
    test.skip(!('shops' in ((await response.json()) as object)), 'the release has no shops');
    await openMap(page);
    await openAbout(page);
    await expect(dialog(page).locator('.about-shops')).toContainText(ROUGH_EDGE);
  });

  test('Stations and stops: sources with the read date, counts and licence, and the limitations', async ({
    page,
  }) => {
    const response = await page.request.get('/data-manifest.json');
    const manifest = (await response.json()) as Record<string, unknown>;
    await openMap(page);
    await openAbout(page);
    const about = dialog(page).locator('.about-transit');
    const has = (id: string) => id in manifest;
    if (!has('rail')) {
      // The sources are shown, and the part about the missing layers is not.
      await expect(dialog(page).getByRole('listitem').filter({ hasText: '13mu' })).toBeVisible();
      await expect(about).toBeHidden();
      return;
    }
    await expect(about.getByRole('heading', { name: /^Julkinen liikenne/ })).toBeVisible();
    // A release from before the metro stations and bus stops has the railway stations only.
    const texts: [boolean, RegExp][] = [
      [
        true,
        /Fintraffic \/ digitraffic\.fi, lisenssi CC 4\.0 BY\. Aikataulut luettu \d+\.\d+\.\d{4}\. Juna-asemia on \d+\./,
      ],
      [has('metro'), /Metroasemat: © HSL.*CC BY 4\.0\. Aikataulut luettu .* Metroasemia on \d+\./],
      [
        has('tram'),
        /© HSL ja Tampereen kaupunki.*CC BY 4\.0\. Aikataulut luettu .* Raitiovaunupysäkkejä on \d+\./,
      ],
      [has('bus'), /Bussipysäkit: Fintraffic, koko maan.*CC BY 4\.0\..* Bussipysäkkejä on \d+/],
      [true, /vähintään 8 päivänä/],
      [has('bus'), /muutama bussi päivässä/],
      [has('bus'), /Koulubussit ja kutsuohjattu liikenne eivät ole mukana/],
      [true, /seuraavan kuukausittaisen päivityksen/],
      [has('metro'), /Metroasemat ovat Helsingin seudulta/],
      [true, /kävelyreitti voi olla lyhyempi/],
      [true, ROUGH_EDGE],
    ];
    for (const [shown, text] of texts) {
      if (shown) await expect(about).toContainText(text);
      else await expect(about).not.toContainText(text);
    }
    await expect(about.getByRole('link', { name: /CC BY 4\.0/ })).toHaveAttribute(
      'href',
      'https://creativecommons.org/licenses/by/4.0/deed.fi',
    );
    await expect(about.getByRole('link', { name: /^Etäisyysaineiston julkaisu/ })).toHaveAttribute(
      'href',
      /\/releases\/tag\/layers-\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/,
    );
    const scan = await new AxeBuilder({ page }).include('#about').analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });

  test('No stations or stops in the release: their part is hidden and the sources are shown', async ({
    page,
  }) => {
    await page.route(SOURCES_FILE, async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...json, transit: undefined } });
    });
    await openMap(page);
    await openAbout(page);
    await expect(dialog(page).getByRole('listitem').filter({ hasText: '13mu' })).toBeVisible();
    await expect(dialog(page).locator('.about-transit')).toBeHidden();
  });

  test('Price table listed: 13mu with its update date, and both update dates', async ({ page }) => {
    await openMap(page);
    await openAbout(page);
    const price = dialog(page).getByRole('listitem').filter({ hasText: '13mu' });
    await expect(price).toHaveText(
      /Osakeasuntojen hinnat postinumeroalueittain, vuosittain\s*taulukko 13mu, päivitetty \d{1,2}\.\d{1,2}\.\d{4}/,
    );
    await expect(dialog(page)).toContainText(
      /Aineisto päivitetty sivustolle: \d{1,2}\.\d{1,2}\.\d{4}/,
    );
    await expect(dialog(page)).toContainText(
      /Tilastokeskus päivitti viimeksi: \d{1,2}\.\d{1,2}\.\d{4}/,
    );
    // Every source of the release has a Finnish name, not just its id.
    for (const item of await dialog(page).locator('.about-sources').getByRole('listitem').all()) {
      await expect(item.locator('.about-name')).not.toHaveText(/^[a-z0-9_#]+$/);
    }
  });

  test('Building data: hidden without a building release; with one, Ryhti, its date and the snapshot are named', async ({
    page,
  }) => {
    // The sources file with or without a building release, whichever the site was built with.
    let buildings: object | null = null;
    await page.route(SOURCES_FILE, async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...json, buildings: buildings ?? undefined } });
    });
    await openMap(page);
    await openAbout(page);
    await expect(dialog(page).getByRole('listitem').first()).toBeVisible();
    await expect(page.locator('.about-buildings')).toBeHidden();

    const tag = 'buildings-2026-12-23-45cab80c';
    const url = `https://github.com/o/r/releases/tag/${tag}`;
    buildings = { tag, date: '2026-12-05', url };
    await page.reload();
    await openAbout(page);
    const section = page.locator('.about-buildings');
    await expect(
      section.getByRole('heading', { name: 'Rakennustiedot', exact: true }),
    ).toBeVisible();
    await expect(section).toContainText(/Ryhti, Suomen ympäristökeskus.*5\.12\.2026/);
    await expect(section).toContainText('CC BY 4.0');
    await expect(section).toContainText(
      'kuvaavat tilannetta aineiston päivänä 5.12.2026. Ne eivät ole vuoden keskiarvoja.',
    );
    await expect(section.getByRole('link', { name: tag })).toHaveAttribute('href', url);
  });

  test('Licence and basemap: CC BY 4.0 from Statistics Finland, the area year and the basemap sources', async ({
    page,
  }) => {
    await openMap(page);
    await openAbout(page);
    const view = dialog(page);
    await expect(view).toContainText('Tilastotiedot: Tilastokeskus, lisenssi CC BY 4.0.');
    await expect(view).toContainText(/Postinumeroalueet \d{4}: Tilastokeskus/);
    for (const name of ['OpenFreeMap', 'OpenMapTiles', 'OpenStreetMap']) {
      await expect(view).toContainText(name);
    }
    await expect(view).toContainText(DISCLAIMER);
    await expect(view).toContainText('Sivusto ei käytä evästeitä eikä seuraa käyttäjiä.');
    await expect(view).toContainText('ei tarkoita, että alueella ei olisi tehty kauppoja');
  });

  test('Sources file missing: the view still shows the limitations, the disclaimer and a note', async ({
    page,
  }) => {
    await page.route(SOURCES_FILE, (route) => route.fulfill({ status: 500 }));
    await openMap(page);
    await openAbout(page);
    const view = dialog(page);
    await expect(view).toContainText('Lähdeluetteloa ei voitu ladata.');
    await expect(view.getByRole('heading', { name: 'Salatut tiedot' })).toBeVisible();
    await expect(view.getByRole('heading', { name: 'Hintoja vain osalle alueista' })).toBeVisible();
    await expect(view).toContainText(DISCLAIMER);
    await expect(view.getByRole('listitem')).toHaveCount(0);
  });

  test('the open view passes the accessibility scan without CSP violations', async ({ page }) => {
    const session = await openMap(page);
    await openAbout(page);
    await expect(dialog(page).getByRole('listitem').first()).toBeVisible();
    const scan = await new AxeBuilder({ page }).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as E2eWindow).__cspViolations)).toEqual([]);
    expect(session.errors).toEqual([]);
  });
});

test.describe('wide screen', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });

  test('the view opens from the popup, and Escape gives the focus back to the info button', async ({
    page,
  }) => {
    await openMap(page);
    await openAbout(page);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(infoButton(page)).toBeFocused();
  });
});
