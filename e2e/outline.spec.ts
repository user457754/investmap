// Browser tests of the outline of the places that meet every condition when a distance is one, read
// from the pixels of the screen, against the built site. Every request to another host is aborted,
// as in map.spec.ts, so the map uses the fallback style.

import { expect, test, type Page } from '@playwright/test';

import { cardToggle, open, openCard } from './controls.ts';

interface OutlineMap {
  loaded(): boolean;
  isMoving(): boolean;
  on(event: string, listener: (e: { sourceId?: string }) => void): void;
  once(event: string, listener: () => void): void;
  triggerRepaint(): void;
  getLayer(id: string): unknown;
  getSource(id: string): unknown;
  getCanvas(): HTMLCanvasElement;
  panBy(offset: [number, number], options: { animate: boolean }): void;
  jumpTo(options: { bearing: number; pitch: number }): void;
  queryRenderedFeatures(
    at: [number, number],
    options: { layers: string[] },
  ): { properties: Record<string, unknown> }[];
}

type E2eWindow = { __investmap?: { map: OutlineMap } };

/** Population at least 0, which nearly every area has, and shops within 5 km, at Jyväskylä. */
const VIEW = '#v=3&lvl=pno&c=population&f=population:0-&shops=5&map=10/62.2416/25.7473';
/** The same at the Kunta level, where railway stations are the only distance. */
const KUNTA = '#v=3&lvl=kunta&c=pop_change&f=pop_change:-100-&rail=2&map=11/62.2416/25.7473';
const SWITCH = { timeout: 30_000 };

// The default software rendering leaves white rectangles in some screenshots of the map.
test.use({ launchOptions: { args: ['--use-angle=swiftshader'] } });
// Every point looked at is a query of the map, which takes a while on a slow machine.
test.setTimeout(180_000);

async function openMap(
  page: Page,
  hash: string,
  layers: readonly string[] = ['shops'],
): Promise<string[]> {
  const { errors } = await open(page, hash);
  await page.waitForFunction(
    (ids) => {
      const map = (window as unknown as E2eWindow).__investmap?.map;
      return ids.every((id) => map?.getLayer(`${id}-within`) !== undefined);
    },
    layers,
    SWITCH,
  );
  await settle(page);
  return errors;
}

/** Waits until the map has been at rest twice: the outline is drawn at the first. */
async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const map = (window as unknown as E2eWindow).__investmap?.map;
          if (!map) return resolve();
          map.once('idle', () => resolve());
          map.triggerRepaint();
        }),
    );
  }
}

/**
 * Compares the screen with the zones under it, on a grid of points 4 px apart in the middle of the
 * map. A point is met when it lies in a zone of every layer in `layers` within its distance and in an
 * area that meets the statistic. Returns how many places have the outline's colour near them, and how
 * many were looked at: `edge`, met points beside an unmet one, and `inner`, borders between two bands
 * with nothing unmet around. `partly` are points in only some layers' zones, with nothing met around.
 */
async function compare(page: Page, layers: readonly string[]) {
  // Only the map: the controls cover much of it on a phone.
  const showOnlyMap = (only: boolean) =>
    page.evaluate((hide) => {
      document.body.style.visibility = hide ? 'hidden' : '';
      const map = (window as unknown as E2eWindow).__investmap?.map;
      if (map) map.getCanvas().style.visibility = hide ? 'visible' : '';
    }, only);
  await showOnlyMap(true);
  const png = (await page.screenshot()).toString('base64');
  await showOnlyMap(false);
  return page.evaluate(
    async ([data, ids]) => {
      const map = (window as unknown as E2eWindow).__investmap?.map;
      if (!map) throw new Error('no map');
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('no canvas');
      ctx.drawImage(image, 0, 0);
      const box = map.getCanvas().getBoundingClientRect();
      const scale = image.width / innerWidth;
      const orangeNear = (x: number, y: number, r: number) => {
        const side = Math.round(2 * r * scale);
        const left = Math.round((box.left + x - r) * scale);
        const top = Math.round((box.top + y - r) * scale);
        const px = ctx.getImageData(left, top, side, side).data;
        for (let i = 0; i < px.length; i += 4) {
          const [red = 0, green = 0, blue = 0] = px.subarray(i, i + 3);
          if (red > 230 && Math.abs(green - 176) < 25 && blue < 60) return true;
        }
        return false;
      };

      /** The layers' bands at a point; null where one is missing or the statistic is not met. */
      const bandsAt = (at: [number, number]): string | null => {
        const bands: unknown[] = [];
        for (const id of ids) {
          const zone = map.queryRenderedFeatures(at, { layers: [`${id}-within`] })[0];
          if (!zone) return null;
          bands.push(zone.properties['km']);
        }
        // The areas that miss the statistic are under its cover.
        const missed =
          map.getLayer('cond-cover') !== undefined &&
          map.queryRenderedFeatures(at, { layers: ['cond-cover'] }).length > 0;
        return missed ? null : bands.join();
      };
      const inSome = (at: [number, number]) =>
        ids.some((id) => map.queryRenderedFeatures(at, { layers: [`${id}-within`] }).length > 0);
      /** Looks at every pixel: a corner of an unmet place can fall between the grid's points. */
      const unmetNear = (x: number, y: number, r: number) => {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) if (bandsAt([x + dx, y + dy]) === null) return true;
        }
        return false;
      };

      const STEP = 4;
      const cols = 60;
      const rows = 45;
      const x0 = box.width / 2 - (cols * STEP) / 2;
      const y0 = box.height / 2 - (rows * STEP) / 2;
      const bands: (string | null)[][] = [];
      for (let r = 0; r < rows; r++) {
        bands.push([]);
        for (let c = 0; c < cols; c++) {
          const at: [number, number] = [x0 + c * STEP, y0 + r * STEP];
          bands[r]?.push(bandsAt(at));
        }
      }
      const result = {
        edge: 0,
        edgeOutlined: 0,
        inner: 0,
        innerOutlined: 0,
        partly: 0,
        partlyOutlined: 0,
      };
      for (let r = 3; r < rows - 3; r++) {
        for (let c = 3; c < cols - 3; c++) {
          const here = bands[r]?.[c] ?? null;
          const right = bands[r]?.[c + 1] ?? null;
          const [x, y] = [x0 + c * STEP, y0 + r * STEP];
          const around = bands.slice(r - 3, r + 4).flatMap((row) => row.slice(c - 3, c + 5));
          if (here === null) {
            if (ids.length > 1 && around.every((b) => b === null) && inSome([x, y])) {
              result.partly++;
              if (orangeNear(x, y, 3)) result.partlyOutlined++;
            }
            continue;
          }
          if (right === null) {
            result.edge++;
            if (orangeNear(x + STEP / 2, y, 5)) result.edgeOutlined++;
          } else if (right !== here) {
            if (around.includes(null)) continue;
            result.inner++;
            if (orangeNear(x + STEP / 2, y, 3) && !unmetNear(x + STEP / 2, y, 7)) {
              result.innerOutlined++;
            }
          }
        }
      }
      return result;
    },
    [png, layers] as const,
  );
}

/** Counts the times the outline is drawn from now on. */
async function countDraws(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const w = window as unknown as E2eWindow & { __draws: number; __edge: unknown };
    const map = w.__investmap?.map;
    w.__draws = 0;
    w.__edge = map?.getSource('cond-edge');
    map?.on('idle', () => {
      const edge = map.getSource('cond-edge');
      if (edge && edge !== w.__edge) w.__draws++;
      w.__edge = edge;
    });
  });
  return () => page.evaluate(() => (window as unknown as { __draws: number }).__draws);
}

/** Every edge outlined, and no border between two bands; a few dots may cover an edge. */
async function expectOutline(page: Page, layers: readonly string[] = ['shops']) {
  const seen = await compare(page, layers);
  expect(seen.edge).toBeGreaterThan(20);
  expect(seen.inner).toBeGreaterThan(20);
  expect(seen.edgeOutlined / seen.edge).toBeGreaterThan(0.95);
  expect(seen.innerOutlined).toBe(0);
  return seen;
}

test.describe('the outline with a distance layer', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });

  for (const [name, link, layer] of [
    ['At the postal code level', VIEW, 'shops'],
    ['At the Kunta level', KUNTA, 'rail'],
    ['Shops as the only condition', VIEW.replace('&f=population:0-', ''), 'shops'],
  ] as const) {
    test(`${name}: along the edge, and not where two bands meet`, async ({ page }) => {
      const manifest = (await (await page.request.get('/data-manifest.json')).json()) as object;
      test.skip(!(layer in manifest), `built without the layer ${layer}`);
      const errors = await openMap(page, link, [layer]);
      await expectOutline(page, [layer]);
      expect(errors).toEqual([]);
    });
  }

  test('Another distance and a movement: drawn again; at rest: not drawn again', async ({
    page,
  }) => {
    const errors = await openMap(page, VIEW);
    const draws = await countDraws(page);
    await settle(page);
    await page.waitForTimeout(1000);
    expect(await draws()).toBe(0);

    await openCard(page, 'shops');
    await page.locator('#shops-km').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(cardToggle(page, 'shops')).toContainText('alle 4 km');
    await settle(page);
    await expectOutline(page);
    expect(await draws()).toBe(1);

    await page.evaluate(() =>
      (window as unknown as E2eWindow).__investmap?.map.panBy([150, 80], { animate: false }),
    );
    await settle(page);
    await expectOutline(page);
    expect(await draws()).toBe(2);
    await page.waitForTimeout(1000);
    expect(await draws()).toBe(2);
    expect(errors).toEqual([]);
  });

  test('Other conditions: the old outline is gone before the new one is drawn', async ({
    page,
  }) => {
    await openMap(page, VIEW);
    // Looks right after the change, before the map has come to rest.
    const left = await page.evaluate(async () => {
      const map = (window as unknown as E2eWindow).__investmap?.map;
      const range = document.querySelector<HTMLInputElement>('#shops-km');
      if (!map?.getLayer('cond-edge') || !range) throw new Error('no outline to start with');
      range.value = String(Number(range.value) - 1);
      range.dispatchEvent(new Event('input', { bubbles: true }));
      for (let i = 0; i < 20; i++) await Promise.resolve();
      return map.getLayer('cond-edge') !== undefined;
    });
    expect(left).toBe(false);
  });

  test('Shops and daycares: only where both are near, not a place near just one', async ({
    page,
  }) => {
    const manifest = await (await page.request.get('/data-manifest.json')).text();
    test.skip(!manifest.includes('"daycare"'), 'built without the daycare layer');
    const layers = ['shops', 'daycare'];
    const errors = await openMap(page, `${VIEW.replace('map=10', 'map=11')}&daycare=1`, layers);
    const seen = await expectOutline(page, layers);
    expect(seen.partly).toBeGreaterThan(20);
    expect(seen.partlyOutlined).toBe(0);
    expect(errors).toEqual([]);
  });

  test('A turned and tilted map: still along the edge', async ({ page }) => {
    await openMap(page, VIEW);
    await page.evaluate(() =>
      (window as unknown as E2eWindow).__investmap?.map.jumpTo({ bearing: 30, pitch: 40 }),
    );
    await settle(page);
    await expectOutline(page);
  });
});

test('On a phone: along the edge, at the screen’s own pixel density', async ({ page }) => {
  await openMap(page, VIEW);
  await expectOutline(page);
});
