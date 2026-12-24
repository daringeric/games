// Selling the company: the goal in Milestones, the offer that stops the clock,
// a no that keeps the game going and a yes that wins it.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

// Headless Chromium draws WebGL in software, so each map redraw is slow here.
test.setTimeout(90_000);

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = watchErrors(page);
  await open(page, '/?seed=12345');
});
test.afterEach(() => expect(errors).toEqual([]));

/** Put an offer on the table, as the month close would. */
const offer = (page: Page) =>
  page.evaluate(() => {
    const lst = window.__lst!;
    const state = lst.getState();
    state.buyout.offer = { day: state.day, untilDay: state.day + 92, price: 900_000, earnings: 90_000, years: 10 };
    // Any command makes the page look again.
    lst.dispatch({ type: 'cancelCircuit', circuit: 0 });
  });

test('the goal is at the top of Milestones, with its three steps', async ({ page }) => {
  await page.getByRole('button', { name: /Milestones/ }).click();
  const goal = page.getByRole('region', { name: 'The goal: sell your company' });
  await expect(goal.locator('[data-goal]')).toHaveCount(3);
  await expect(goal).toContainText('Light the town');
  await expect(goal).toContainText('0% of 80%');
  await expect(goal.getByRole('button', { name: 'See the offer' })).toHaveCount(0);
});

test('an offer waits under the top bar, stops the clock, and a no keeps the game going', async ({ page }) => {
  await offer(page);
  await page.evaluate(() => window.__lst!.setSpeed(1));
  await page.getByRole('button', { name: /^Offer: \$900,000/ }).click();
  const sheet = page.getByRole('dialog', { name: 'An offer for your company' });
  await expect(sheet).toContainText('$900,000');
  await expect(sheet).toContainText('You walk away with');
  await expect(sheet.getByTestId('buyout-market')).toContainText('Normal');
  const day = await page.evaluate(() => window.__lst!.getState().day);
  await page.waitForTimeout(1300);
  expect(await page.evaluate(() => window.__lst!.getState().day)).toBe(day);
  await sheet.getByRole('button', { name: 'No, keep building' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Offer:/ })).toHaveCount(0);
  expect(await page.evaluate(() => window.__lst!.getState().buyout.declined)).toBe(1);
  // The clock picks up where it was.
  await expect.poll(() => page.evaluate(() => window.__lst!.getState().day)).toBeGreaterThan(day);
});

test('selling asks once more, then ends the game as a win that survives a reload', async ({ page }) => {
  await offer(page);
  await page.getByRole('button', { name: /Milestones/ }).click();
  await page.getByRole('button', { name: 'See the offer' }).click();
  const sheet = page.getByRole('dialog', { name: 'An offer for your company' });
  await sheet.getByRole('button', { name: 'Sell the company' }).click();
  await page.getByRole('button', { name: 'Not yet' }).click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Sell the company' }).click();
  await page.getByRole('button', { name: 'Sell and finish' }).click();
  const won = page.getByRole('dialog', { name: 'You sold the company!' });
  await expect(won).toContainText('You walk away with');
  await expect(won.getByRole('button', { name: 'Start a new town' })).toBeVisible();
  expect(await page.evaluate(() => window.__lst!.getState().gameOver!.reason)).toBe('sold');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'You sold the company!' })).toBeVisible();
});
