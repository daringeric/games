// The competition: the window (from Rex, Customers and Pricing), the map that
// shows who every home chose, and paying off cable bundles.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

const rivals = (page: Page) => page.getByTestId('competition');
const legend = (page: Page) => page.getByTestId('provider-legend');
const showing = (page: Page) => page.evaluate(() => window.__lst!.stats().providerView);

/** A lit first area, then the clock run on for `days`, with money no worry. */
async function years(page: Page, days: number): Promise<void> {
  await open(page, '/?seed=2027&speed=0');
  await page.evaluate((days) => {
    const lst = window.__lst!;
    const { city } = lst.getState();
    const seen = new Set([city.coNode]);
    const queue = [city.coNode];
    const segments: number[] = [];
    for (let at = queue.shift(); at !== undefined && segments.length < 20; at = queue.shift()) {
      for (const s of city.segments) {
        const to = s.a === at ? s.b : s.a;
        if (segments.length >= 20 || (s.a !== at && s.b !== at) || seen.has(to)) continue;
        seen.add(to);
        queue.push(to);
        segments.push(s.id);
      }
    }
    lst.getState().finance.cash = 5_000_000;
    // Lit late: by then a part of the homes is tied to a bundle.
    lst.tick(days - 200);
    lst.dispatch({ type: 'layCable', segments, method: 'underground' });
    lst.dispatch({ type: 'placeCabinet', node: city.coNode });
    lst.tick(200);
  }, days);
}

test('on day one it is you and cable, and Rex opens the window', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=11&speed=0');
  await page.locator('.tray [data-say="rival"]').click();
  await page.getByTestId('say-card').getByRole('button', { name: 'See the competition' }).click();
  await expect(rivals(page).getByTestId('rivals-offers').getByRole('listitem')).toHaveCount(2);
  await expect(rivals(page).getByTestId('rivals-offers')).toContainText('$75');
  // What comes is a rumor, and there are no bundles to pay off yet.
  await expect(rivals(page).getByTestId('rivals-news').getByRole('listitem')).toHaveCount(2);
  await expect(rivals(page).getByTestId('rivals-news')).toContainText('Rumor.');
  await expect(rivals(page).getByTestId('rivals-payoffs')).toBeHidden();
  // An answer goes to the window that gives it.
  await rivals(page).getByRole('button', { name: 'Prices' }).click();
  await expect(rivals(page)).toBeHidden();
  const pricing = page.getByRole('dialog', { name: 'Pricing' });
  await expect(pricing).toBeVisible();
  await pricing.getByRole('button', { name: 'See all the competition' }).click();
  await expect(rivals(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rivals(page)).toBeHidden();
  expect(errors).toEqual([]);
});

test('years later wireless is in town, and you can pay off cable bundles', async ({ page }) => {
  const errors = watchErrors(page);
  await years(page, 1700);
  await page.getByRole('button', { name: /^Customers/ }).click();
  const customers = page.getByRole('dialog', { name: 'Customers' });
  await expect(customers.getByTestId('providers')).toContainText('Wireless');
  await customers.getByRole('button', { name: 'See the competition' }).first().click();
  const offers = rivals(page).getByTestId('rivals-offers');
  await expect(offers.getByRole('listitem')).toHaveCount(3);
  await expect(offers.locator('[data-provider="cable"]')).toContainText('2-year bundles');

  const payoffs = rivals(page).getByTestId('rivals-payoffs');
  await expect(payoffs).toHaveAttribute('aria-checked', 'false');
  await expect(rivals(page)).toContainText('tied to a cable bundle');
  await payoffs.click();
  await expect(payoffs).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => window.__lst!.getState().customers.payoffs)).toBe(true);
  // The next close with a home that switched books what it cost.
  const paid = await page.evaluate(() => {
    const lst = window.__lst!;
    const spent = () => -(lst.getState().finance.reports.at(-1)!.totals.marketing ?? 0);
    for (let day = 0; day < 95; day++) {
      const owed = Math.round(lst.getState().customers.month.payoffMilli / 1000) * 300;
      const closes = lst.getState().finance.reports.length;
      lst.tick(1);
      if (owed > 0 && lst.getState().finance.reports.length > closes) return spent() >= owed;
    }
    return null;
  });
  expect(paid).toBe(true);
  expect(errors).toEqual([]);
});

test('the map shows who every home chose, from the button, the R key and the windows', async ({ page }) => {
  const errors = watchErrors(page);
  await years(page, 1700);
  const toggle = page.getByTestId('providers-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect(await showing(page)).toBe(false);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => showing(page)).toBe(true);
  // Every home in town is counted once, by the company it pays.
  await expect(legend(page).getByRole('listitem')).toHaveCount(3);
  const counts = await legend(page).locator('b.num').allTextContents();
  const total = counts.reduce((n, text) => n + Number(text.replace(/,/g, '')), 0);
  const homes = await page.evaluate(() => {
    const { city, day } = window.__lst!.getState();
    return city.parcels.filter((p) => p.appearsDay <= day).reduce((n, p) => n + p.units, 0);
  });
  expect(total).toBe(homes);

  // One way to color the map at a time.
  await page.keyboard.press('o');
  await expect(legend(page)).toBeHidden();
  await expect.poll(() => showing(page)).toBe(false);
  await page.keyboard.press('r');
  await expect(legend(page)).toBeVisible();
  await expect(page.getByTestId('cost-legend')).toBeHidden();
  await legend(page).getByRole('button').click();
  await expect(legend(page)).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');

  await page.locator('.tray [data-say="rival"]').click();
  await page.getByTestId('say-card').getByRole('button', { name: 'See the competition' }).click();
  await rivals(page).getByTestId('rivals-map').click();
  await expect(rivals(page)).toBeHidden();
  await expect(legend(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('on a phone Customers opens the map, and its legend is clear of the faces and buttons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await years(page, 1700);
  await page.getByRole('button', { name: /^Customers/ }).click();
  await page.getByTestId('customers-map').click();
  await expect(legend(page)).toBeVisible();
  const box = (await legend(page).boundingBox())!;
  for (const other of ['.tray', '.view-controls', '.panel', '.toolbar']) {
    const o = (await page.locator(other).first().boundingBox())!;
    const apart = o.x >= box.x + box.width || o.x + o.width <= box.x || o.y >= box.y + box.height || o.y + o.height <= box.y;
    expect(apart, `the legend is clear of ${other}`).toBe(true);
  }
  await legend(page).getByRole('button').click();
  await expect(legend(page)).toBeHidden();
});
