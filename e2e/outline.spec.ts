// Browser tests of the outline of the places that meet every condition when a distance layer is
// on, read from the pixels of the screen, against the built site. Every request to another host is
// aborted, as in map.spec.ts, so the map uses the fallback style.

import { expect, test, type Page } from '@playwright/test';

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
const VIEW = 'v=2&s=population:0-&shops=5&map=10/62.2416/25.7473';
const SWITCH = { timeout: 30_000 };

// The default software rendering leaves white rectangles in some screenshots of the map.
test.use({ launchOptions: { args: ['--use-angle=swiftshader'] } });
// Every point looked at is a query of the map, which takes a while on a slow machine.
test.setTimeout(120_000);

async function openMap(page: Page, hash: string): Promise<string[]> {
  const errors: string[] = [];
  const local = new URL(test.info().project.use.baseURL ?? '').host;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) =>
    new URL(route.request().url()).host === local ? route.fallback() : route.abort(),
  );
  await page.goto(`/?e2e#${hash}`);
  await expect(page.locator('#legend-heading')).toHaveText('2 ehtoa', SWITCH);
  await page.waitForFunction(
    () => (window as unknown as E2eWindow).__investmap?.map.getLayer('shops-dim') !== undefined,
    undefined,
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
 * map. A point is met when it lies in a zone within the distance and in an area that meets the
 * statistic. Returns how many places have the outline's colour near them, and how many were
 * looked at: `edge`, met points beside an unmet one, and `inner`, borders between two bands with
 * nothing unmet around.
 */
async function compare(page: Page) {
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
  return page.evaluate(async (data) => {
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

    const kmAt = (at: [number, number]): number | null => {
      const zone = map.queryRenderedFeatures(at, { layers: ['shops-dim'] })[0];
      const area = zone && map.queryRenderedFeatures(at, { layers: ['cond-0'] })[0];
      return zone && area ? Number(zone.properties['km']) : null;
    };
    /** Looks at every pixel: a corner of an unmet place can fall between the grid's points. */
    const unmetNear = (x: number, y: number, r: number) => {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) if (kmAt([x + dx, y + dy]) === null) return true;
      }
      return false;
    };

    const STEP = 4;
    const cols = 60;
    const rows = 45;
    const x0 = box.width / 2 - (cols * STEP) / 2;
    const y0 = box.height / 2 - (rows * STEP) / 2;
    const km: (number | null)[][] = [];
    for (let r = 0; r < rows; r++) {
      km.push([]);
      for (let c = 0; c < cols; c++) {
        const at: [number, number] = [x0 + c * STEP, y0 + r * STEP];
        km[r]?.push(kmAt(at));
      }
    }
    const result = { edge: 0, edgeOutlined: 0, inner: 0, innerOutlined: 0 };
    for (let r = 3; r < rows - 3; r++) {
      for (let c = 3; c < cols - 3; c++) {
        const here = km[r]?.[c] ?? null;
        if (here === null) continue;
        const right = km[r]?.[c + 1] ?? null;
        const [x, y] = [x0 + c * STEP, y0 + r * STEP];
        if (right === null) {
          result.edge++;
          if (orangeNear(x + STEP / 2, y, 5)) result.edgeOutlined++;
        } else if (right !== here) {
          const around = km.slice(r - 3, r + 4).flatMap((row) => row.slice(c - 3, c + 5));
          if (around.includes(null)) continue;
          result.inner++;
          if (orangeNear(x + STEP / 2, y, 3) && !unmetNear(x + STEP / 2, y, 7)) {
            result.innerOutlined++;
          }
        }
      }
    }
    return result;
  }, png);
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
async function expectOutline(page: Page): Promise<void> {
  const seen = await compare(page);
  expect(seen.edge).toBeGreaterThan(20);
  expect(seen.inner).toBeGreaterThan(20);
  expect(seen.edgeOutlined / seen.edge).toBeGreaterThan(0.95);
  expect(seen.innerOutlined).toBe(0);
}

test.describe('the outline with a distance layer', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  for (const [level, link] of [
    ['postal code', VIEW],
    ['Kunta', `lvl=kunta&${VIEW}`],
  ] as const) {
    test(`At the ${level} level: along the 5 km edge, and not where two bands meet`, async ({
      page,
    }) => {
      const errors = await openMap(page, link);
      await expectOutline(page);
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

    await page.locator('#shops-km').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('#legend-note')).toContainText('alle 4 km');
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
