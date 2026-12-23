import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, routeFromCo, watchErrors } from './helpers';

/** How many CSS px one grid cell spans at the middle of the map, measured along the screen. */
async function cellSize(page: Page): Promise<number> {
  return page.evaluate(() => {
    const { width, height } = window.__lst!.getState().city;
    const a = window.__lst!.worldToScreen(width / 2, height / 2);
    const b = window.__lst!.worldToScreen(width / 2 + 1, height / 2);
    return Math.hypot(a.x - b.x, a.y - b.y);
  });
}

/** Screen direction (degrees) of map east. */
async function eastward(page: Page): Promise<number> {
  return page.evaluate(() => {
    const { width, height } = window.__lst!.getState().city;
    const a = window.__lst!.worldToScreen(width / 2, height / 2);
    const b = window.__lst!.worldToScreen(width / 2 + 1, height / 2);
    return Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
  });
}

/** Put one buried route under construction, with the clock stopped. */
async function startJob(page: Page): Promise<void> {
  const route = await routeFromCo(page, 2);
  expect(route).not.toBeNull();
  await page.evaluate((segments) => {
    const lst = window.__lst!;
    const r = lst.dispatch({ type: 'layCable', segments, method: 'underground' });
    if (!r.ok) throw new Error(r.reason);
    for (let i = 0; i < 400; i++) {
      if (lst.getState().network.spans.some((s) => s.stage === 'constructing')) return;
      lst.tick(1);
    }
    throw new Error('the crew never started');
  }, route!.segments);
}

test('zooms in stages and back out to the whole town', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=12345');
  const controls = page.getByTestId('view-controls');
  await expect(page.getByTestId('view-town')).toHaveAttribute('aria-pressed', 'true');
  const town = await cellSize(page);

  await page.getByTestId('view-street').click();
  await expect(controls).toHaveAttribute('data-stop', 'street');
  await expect.poll(() => cellSize(page)).toBeGreaterThan(60);
  const street = await cellSize(page);
  await page.getByTestId('view-crew').click();
  await expect(page.getByTestId('view-crew')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => cellSize(page)).toBeGreaterThan(street * 1.7);

  // The wheel does the same by hand, and Town comes back to the opening view.
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 2400);
  await expect(page.getByTestId('view-crew')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('view-town').click();
  await expect.poll(async () => Math.abs((await cellSize(page)) - town)).toBeLessThan(0.5);
  expect(errors).toEqual([]);
});

test('turns with the buttons and the bracket keys, and faces north again', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=12345');
  expect(await eastward(page)).toBe(0);
  await page.getByRole('button', { name: 'Turn right (])' }).click();
  await expect.poll(async () => Math.abs(await eastward(page))).toBeGreaterThan(20);
  await page.keyboard.press(']');
  await expect.poll(async () => Math.abs(await eastward(page))).toBeGreaterThan(70);
  await page.keyboard.press('n');
  await expect.poll(() => eastward(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('watching a crew: the HUD button flies there, slows the clock, and gives it back', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=12345');
  const chip = page.locator('.chip-building');
  await expect(chip).toBeDisabled();
  await startJob(page);
  await expect(chip).toBeEnabled();
  await chip.click();
  const card = page.getByTestId('watch-card');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('watch-title')).not.toBeEmpty();
  await expect(page.getByTestId('view-crew')).toHaveAttribute('aria-pressed', 'true');

  // The clock runs, but slowly enough to see the work: 4x would pass days in this time.
  const day = () => page.evaluate(() => window.__lst!.getState().day);
  await page.evaluate(() => window.__lst!.setSpeed(4));
  const from = await day();
  await page.waitForTimeout(1000);
  expect((await day()) - from).toBeLessThanOrEqual(2);

  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  const back = await day();
  await expect.poll(async () => (await day()) - back).toBeGreaterThan(3);
  await page.evaluate(() => window.__lst!.setSpeed(0));
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the zoom stops are comfortable to touch and clear of the tools and the HUD', async ({ page }) => {
    await open(page, '/?seed=12345');
    const controls = (await page.getByTestId('view-controls').boundingBox())!;
    expect(controls.x).toBeGreaterThanOrEqual(0);
    expect(controls.x + controls.width).toBeLessThanOrEqual(390);
    for (const id of ['view-town', 'view-street', 'view-crew']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(40);
    }
    for (const other of ['.toolbar', '.hud']) {
      const o = (await page.locator(other).first().boundingBox())!;
      expect(o.y >= controls.y + controls.height || o.y + o.height <= controls.y).toBe(true);
    }
    await page.getByTestId('view-street').tap();
    await expect(page.getByTestId('view-street')).toHaveAttribute('aria-pressed', 'true');
  });
});
