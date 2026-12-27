// The open folding screen (an iPhone Duo held open): the map takes it all, and
// a window opens as a page on one half with the map on the other (src/ui/book.ts).

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { nodeOnScreen, open, openWithStart, routeFromCo, watchErrors } from './helpers';

const DOORS = [
  ['Pricing', 'pricing'],
  ['Customers', 'customers'],
  ['Marketing', 'marketing'],
  ['Central office', 'office'],
  ['Construction', 'crews'],
  ['Milestones', 'milestones'],
  ['Bank', 'bank'],
  ['Towns', 'towns'],
] as const;

// Safari with its bars on top, with a strip of tabs on the left as well, and
// the game opened from the Home Screen, where it has the whole screen.
const HOLDS = [
  { name: 'sideways', width: 951, height: 585, side: true, full: false },
  { name: 'sideways beside a strip of tabs', width: 867, height: 585, side: true, full: false },
  { name: 'sideways, full screen', width: 951, height: 669, side: true, full: true },
  { name: 'upright', width: 669, height: 867, side: false, full: false },
] as const;

/** The fold: half a screen in from the edge the browser leaves alone. */
const foldAt = (length: number) => length - Math.max(951 / 2, length / 2);

/** Opened from the Home Screen, an unfolded iPhone Duo goes on telling the size it has folded, and no resize comes. */
const fromHomeScreen = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    Object.defineProperty(window, 'innerWidth', { get: () => 466 });
    Object.defineProperty(window, 'innerHeight', { get: () => 678 });
    window.addEventListener('resize', (e) => e.stopImmediatePropagation(), true);
  });

/** What is to be read or hit where the phone draws its clock, battery and running timers over a full-screen page. */
const underTheClock = (page: Page) =>
  page.evaluate(() => {
    const corner = { left: 874, top: 0, right: 951, bottom: 211 };
    const found: string[] = [];
    for (const e of document.querySelectorAll<HTMLElement>('button, input, h2, h3, p, b, span, img, svg')) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.right <= corner.left || r.top >= corner.bottom || r.bottom <= corner.top) continue;
      const x = Math.max(r.left, corner.left) + 1;
      const y = Math.max(r.top, corner.top) + 1;
      const hit = document.elementFromPoint(x, y);
      if (hit && (hit === e || e.contains(hit))) found.push(`${e.tagName}.${e.className}: ${e.textContent?.slice(0, 30)}`);
    }
    return found;
  });

const door = (page: Page, id: string) => page.locator(`.hud-action-${id === 'office' ? 'co' : id}`);
const sheet = (page: Page) => page.locator('dialog.sheet[open]');
const openPage = (page: Page) => page.evaluate(() => document.documentElement.dataset['bookPage'] ?? null);

/** How much of the screen is map: the share of a grid of points with nothing over them. */
const mapShare = (page: Page) =>
  page.evaluate(() => {
    let map = 0;
    let all = 0;
    for (let x = 5; x < document.documentElement.clientWidth; x += 10) {
      for (let y = 5; y < document.documentElement.clientHeight; y += 10) {
        all += 1;
        if (document.elementFromPoint(x, y)?.tagName === 'CANVAS') map += 1;
      }
    }
    return map / all;
  });

for (const hold of HOLDS) {
  test.describe(`open folding screen, ${hold.name} (${hold.width}x${hold.height})`, () => {
    test.use({ viewport: { width: hold.width, height: hold.height }, hasTouch: true });
    const { side } = hold;
    const fold = foldAt(side ? hold.width : hold.height);
    test.beforeEach(({ page }) => (hold.full ? fromHomeScreen(page) : undefined));

    test('the map takes most of it, in one bar and round the edge', async ({ page }) => {
      const errors = watchErrors(page);
      await open(page, '/?seed=12345');
      const bar = (await page.locator('.hud').boundingBox())!;
      expect(bar.height).toBeLessThanOrEqual(60);
      await page.locator('.hint-close').click();
      expect(await mapShare(page)).toBeGreaterThan(side ? 0.6 : 0.65);
      // Its names are big enough to read, and its buttons to hit.
      for (const name of await page.locator('.hud-action .hud-name, .toolbar > .tool .tool-name').all()) {
        expect(await name.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(13);
      }
      for (const button of await page.locator('.hud-action, .toolbar > .tool, .view-stop, .hud .speed').all()) {
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(42);
      }
      expect(errors).toEqual([]);
    });

    test('every window opens as a page on one half, and its button is a tab', async ({ page }) => {
      const errors = watchErrors(page);
      await open(page, '/?seed=12345');
      for (const [name, id] of DOORS) {
        await door(page, id).click();
        await expect(sheet(page)).toHaveCount(1);
        await expect(sheet(page)).toHaveAccessibleName(new RegExp(id === 'customers' ? 'customers' : id === 'bank' ? 'bank' : name, 'i'));
        expect(await openPage(page)).toBe(id);
        const box = (await sheet(page).boundingBox())!;
        if (side) expect(box.x).toBeGreaterThanOrEqual(fold - 1);
        else expect(box.y).toBeGreaterThanOrEqual(fold - 1);
        if (hold.full) expect(await underTheClock(page)).toEqual([]);
        // The faces keep to one row, on their own half.
        const faces = await page.locator('.bubble:visible').evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [r.top, r.right] as const));
        expect(new Set(faces.map(([top]) => Math.round(top))).size).toBeLessThanOrEqual(1);
        if (side) for (const [, right] of faces) expect(right).toBeLessThanOrEqual(fold);
        // Nothing in it is wider than it is, and the other windows stay one tap away.
        expect(await sheet(page).locator('.sheet-body').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
        for (const [, other] of DOORS) {
          expect(await door(page, other).evaluate((e) => {
            const r = e.getBoundingClientRect();
            return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          })).toBe(true);
        }
        expect(await mapShare(page)).toBeGreaterThan(0.25);
      }
      // The button of the page that is open closes it.
      await door(page, 'towns').click();
      await expect(sheet(page)).toHaveCount(0);
      expect(await openPage(page)).toBeNull();
      expect(errors).toEqual([]);
    });

    test('a page closes with its own button and with Escape; time waits for it, and play closes it', async ({ page }) => {
      await open(page, '/?seed=12345');
      const day = () => page.evaluate(() => window.__lst!.getState().day);
      await page.locator('.speed[data-speed="4"]').click();
      await door(page, 'bank').click();
      await expect(sheet(page)).toHaveCount(1);
      await expect(page.getByTestId('hud-paused')).toBeVisible();
      const at = await day();
      await page.waitForTimeout(700);
      expect(await day()).toBe(at);
      await sheet(page).getByRole('button', { name: 'Close' }).click();
      await expect(sheet(page)).toHaveCount(0);
      await expect(page.getByTestId('hud-paused')).toBeHidden();
      await expect.poll(day).toBeGreaterThan(at);
      await door(page, 'bank').click();
      await expect(sheet(page)).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(sheet(page)).toHaveCount(0);
      // From one page to another, and then play: both are gone and the clock runs.
      await door(page, 'bank').click();
      await door(page, 'milestones').click();
      const still = await day();
      await page.waitForTimeout(400);
      expect(await day()).toBe(still);
      await page.locator('.speed[data-speed="2"]').click();
      await expect(sheet(page)).toHaveCount(0);
      await expect(page.locator('.speed[aria-pressed="true"]')).toHaveAttribute('data-speed', '2');
      await expect.poll(day).toBeGreaterThan(still);
    });

    test('the figures open the monthly report', async ({ page }) => {
      await open(page, '/?seed=12345');
      await page.evaluate(() => window.__lst!.tick(40));
      await expect(page.locator('.panel')).toBeHidden();
      await page.getByTestId('hud-report').click();
      await expect(page.locator('.panel')).toBeVisible();
      await expect(page.locator('.panel')).toContainText('cash left');
      const box = (await page.locator('.panel').boundingBox())!;
      if (side) expect(box.x).toBeGreaterThanOrEqual(fold - 1);
      else expect(box.y).toBeGreaterThanOrEqual(fold - 1);
      await page.locator('.panel-close').click();
      await expect(page.locator('.panel')).toBeHidden();
    });

    test('costs, storms and rivals are behind Views', async ({ page }) => {
      await open(page, '/?seed=12345');
      const views = page.getByTestId('views-toggle');
      await expect(page.getByTestId('cost-overlay-toggle')).toBeHidden();
      await views.click();
      await page.getByTestId('cost-overlay-toggle').click();
      await expect(page.getByTestId('cost-legend')).toBeVisible();
      await expect(page.getByTestId('cost-overlay-toggle')).toBeHidden();
      await expect(views).toHaveAttribute('aria-pressed', 'true');
      // A tap beside the list puts it away.
      await views.click();
      await expect(page.getByTestId('cost-overlay-toggle')).toBeVisible();
      await page.locator('.hud .speed').first().click();
      await expect(page.getByTestId('cost-overlay-toggle')).toBeHidden();
    });

    test('cable is priced and ordered with two taps', async ({ page }) => {
      const errors = watchErrors(page);
      await open(page, '/?seed=12345');
      const route = await routeFromCo(page, 2);
      expect(route).not.toBeNull();
      // Buried: not every street has poles.
      await page.getByRole('button', { name: 'Underground cable (U)' }).click();
      // The first steps are still up: they must not lie over the CO's own street.
      await expect(page.locator('.hint-card')).toBeVisible();
      const from = await nodeOnScreen(page, route!.nodes[0]!);
      const to = await nodeOnScreen(page, route!.nodes.at(-1)!);
      await page.touchscreen.tap(from.x, from.y);
      await page.touchscreen.tap(to.x, to.y);
      const card = page.locator('.float-card, .quote-card').filter({ hasText: 'cash left' }).first();
      await expect(card).toBeVisible();
      const box = (await card.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(hold.width);
      await page.touchscreen.tap(to.x, to.y);
      await expect.poll(() => page.evaluate(() => window.__lst!.getState().network.spans.length)).toBe(2);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('unfolding, folding and turning', () => {
  test.use({ viewport: { width: 951, height: 585 }, hasTouch: true });

  test('keeps the window that is open, what is typed in it, and the middle of the map', async ({ page }) => {
    const errors = watchErrors(page);
    await open(page, '/?seed=12345');
    await door(page, 'pricing').click();
    const price = sheet(page).locator('.plan .field').first();
    await price.fill('66');
    const modal = () => sheet(page).evaluate((e) => e.matches(':modal'));
    expect(await modal()).toBe(false);

    // A keyboard over the lower half is not a fold.
    await page.setViewportSize({ width: 951, height: 300 });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    expect(await openPage(page)).toBe('pricing');
    expect(await modal()).toBe(false);
    await page.setViewportSize({ width: 951, height: 585 });

    await page.setViewportSize({ width: 669, height: 867 });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset['book'])).toBe('upright');
    expect(await openPage(page)).toBe('pricing');
    await expect(price).toHaveValue('66');

    // Folded: over the map, like on any phone.
    await page.setViewportSize({ width: 382, height: 618 });
    await expect.poll(modal).toBe(true);
    await expect(price).toHaveValue('66');

    await page.setViewportSize({ width: 951, height: 585 });
    await expect.poll(modal).toBe(false);
    expect(await openPage(page)).toBe('pricing');
    await expect(price).toHaveValue('66');
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    const co = await page.evaluate(() => {
      const { city } = window.__lst!.getState();
      const at = city.nodes[city.coNode]!;
      return window.__lst!.worldToScreen(at.x, at.y);
    });
    expect(co.x).toBeGreaterThan(100);
    expect(co.x).toBeLessThan(860);
    expect(co.y).toBeGreaterThan(60);
    expect(co.y).toBeLessThan(520);
    expect(errors).toEqual([]);
  });
});

test.describe('opened from the Home Screen', () => {
  test.use({ viewport: { width: 466, height: 678 }, hasTouch: true });

  test('fits the open screen although the phone tells the folded size', async ({ page }) => {
    const errors = watchErrors(page);
    await fromHomeScreen(page);
    await open(page, '/?seed=12345');
    expect(await page.evaluate(() => document.documentElement.dataset['book'] ?? null)).toBeNull();
    await page.setViewportSize({ width: 951, height: 669 });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset['book'])).toBe('side');
    const map = page.locator('#app canvas').first();
    await expect.poll(async () => { const box = (await map.boundingBox())!; return [box.width, box.height]; }).toEqual([951, 669]);
    // The town is shown afresh, with its CO in the middle of the open map.
    const co = await page.evaluate(() => {
      const { city } = window.__lst!.getState();
      const at = city.nodes[city.coNode]!;
      return window.__lst!.worldToScreen(at.x, at.y);
    });
    expect(co.x).toBeGreaterThan(300);
    expect(co.x).toBeLessThan(650);
    expect(await underTheClock(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the first screen and the guide keep clear of the clock', async ({ page }) => {
    await page.setViewportSize({ width: 951, height: 669 });
    await fromHomeScreen(page);
    await openWithStart(page, '/');
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible();
    expect(await underTheClock(page)).toEqual([]);
    await open(page, '/?seed=12345');
    await page.getByRole('button', { name: /^Menu/ }).click();
    await page.getByRole('menuitem', { name: 'How to play' }).click();
    await expect(page.locator('.sheet.guide')).toBeVisible();
    expect(await underTheClock(page)).toEqual([]);
  });
});

test.describe('the first screen on an open folding screen', () => {
  test.use({ viewport: { width: 951, height: 585 }, hasTouch: true });

  test('is a spread: the logo on the left page, the new company on the right', async ({ page }) => {
    await openWithStart(page, '/');
    const logo = (await page.locator('.start-banner').boundingBox())!;
    const start = (await page.getByRole('button', { name: 'Start', exact: true }).boundingBox())!;
    expect(logo.x + logo.width).toBeLessThanOrEqual(951 / 2 + 1);
    expect(start.x).toBeGreaterThan(951 / 2);
    expect(await page.locator('.start-body').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  });
});
