// The panel's controls as the browser tests use them.

import { expect, test, type Page } from '@playwright/test';

interface OpenMap {
  loaded(): boolean;
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  getStyle(): { layers: { id: string }[] };
}
type MapWindow = { __investmap?: { map: OpenMap } };

/** Opens the page with `link` and waits for the map. Requests to other hosts are aborted. */
export async function open(
  page: Page,
  link = '',
): Promise<{ errors: string[]; requests: string[] }> {
  const session = { errors: [] as string[], requests: [] as string[] };
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => session.errors.push(error.message));
  page.on('request', (request) => session.requests.push(new URL(request.url()).pathname));
  await page.route('**/*', (route) =>
    // fallback() lets a test's own earlier route (a failing file) see the request.
    new URL(route.request().url()).host === local ? route.fallback() : route.abort(),
  );
  await page.goto(`/?e2e${link}`);
  await page.waitForFunction(
    () => (window as unknown as MapWindow).__investmap?.map.loaded() === true,
  );
  await idle(page);
  return session;
}

/** Waits until the map has drawn everything; the repaint makes an idle map say so again. */
export function idle(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const map = (window as unknown as MapWindow).__investmap?.map;
        if (!map) return resolve();
        map.once('idle', () => resolve());
        map.triggerRepaint();
      }),
  );
}

export const layerIds = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as MapWindow).__investmap?.map.getStyle().layers.map((l) => l.id) ?? [],
  );

/** A link to the postal code areas with two-room flat prices; the page itself opens on "Kunnat". */
export const PNO = '#v=3&lvl=pno&c=price_m2.flat2';
/** What a slow machine needs to load a tab or a distance layer and draw it. */
export const SLOW = { timeout: 30_000 };

export const toggle = (page: Page) => page.locator('#controls-toggle');
export const heading = (page: Page) => page.locator('#legend-heading');
export const tab = (page: Page, level: 'kunta' | 'pno') => page.locator(`#tab-${level}`);
export const colour = (page: Page) => page.locator('#colour-metric');
export const dwelling = (page: Page) => page.locator('#colour-dwelling');
export const hash = (page: Page) => page.evaluate(() => location.hash);

/** Opens the controls folded away on a narrow screen; on a wide screen they are always shown. */
export async function openControls(page: Page): Promise<void> {
  if (
    (await toggle(page).isVisible()) &&
    (await toggle(page).getAttribute('aria-expanded')) !== 'true'
  ) {
    await toggle(page).click();
  }
  await expect(page.locator('#tabpanel')).toBeVisible();
}

/** Folds the controls away again, so that the map is free to tap. */
export async function closeControls(page: Page): Promise<void> {
  if ((await toggle(page).getAttribute('aria-expanded')) === 'true') await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
}

/** Opens the other tab and waits until its level is shown. */
export async function openTab(page: Page, level: 'kunta' | 'pno'): Promise<void> {
  await tab(page, level).click();
  await expect(page.locator('#announce')).toHaveText(
    level === 'kunta' ? 'Taso: Kunnat' : 'Taso: Postinumeroalueet',
    SLOW,
  );
}

/** Every condition in the list, or the one named by its key, e.g. `price_m2.flat2` or `shops`. */
export const cards = (page: Page) => page.locator('#cond-list > li');
export const card = (page: Page, key: string) => page.locator(`#cond-list > li[data-key="${key}"]`);
export const cardToggle = (page: Page, key: string) => card(page, key).locator('.card-toggle');
export const removeButton = (page: Page, key: string) =>
  card(page, key).getByRole('button', { name: /^Poista ehto: / });

/** Adds a condition from the menu, `entry`, and waits until it is loaded; its card is open. */
export async function addCondition(page: Page, entry: string, key = entry): Promise<void> {
  await page.locator('#cond-add').selectOption(entry);
  await expect(card(page, key)).not.toHaveAttribute('aria-busy', 'true', SLOW);
  await expect(cardToggle(page, key)).toHaveAttribute('aria-expanded', 'true');
}

export async function openCard(page: Page, key: string): Promise<void> {
  if ((await cardToggle(page, key).getAttribute('aria-expanded')) !== 'true') {
    await cardToggle(page, key).click();
  }
  await expect(cardToggle(page, key)).toHaveAttribute('aria-expanded', 'true');
}

/** A number field or a handle of the open condition's range. */
export const limit = (page: Page, key: string, end: 'min' | 'max' | 'lower' | 'upper') =>
  card(page, key).locator(`.range input[id$="-${end}"]`);

export async function setLimit(
  page: Page,
  key: string,
  end: 'min' | 'max',
  text: string,
): Promise<void> {
  await limit(page, key, end).fill(text);
  await limit(page, key, end).press('Enter');
}
