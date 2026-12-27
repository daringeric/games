// Several towns: the window says what the next one takes, opening one shows
// it empty while the first keeps running, and switching puts everything about
// the last town away.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

// Headless Chromium draws WebGL in software, so each map redraw is slow here.
test.setTimeout(45_000);

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = watchErrors(page);
  await open(page, '/?seed=12345');
});
test.afterEach(() => expect(errors).toEqual([]));

/** Three closed months that paid for themselves, and the cash to open a town. */
const earn = (page: Page, cash = 600_000) =>
  page.evaluate((money) => {
    const lst = window.__lst!;
    lst.tick(95);
    const { finance } = lst.getState();
    for (const report of finance.reports) {
      report.totals = { ...report.totals, revenue: 60_000 };
      report.net += 60_000;
    }
    finance.cash = money;
    // Any command makes the page look again.
    lst.dispatch({ type: 'cancelCircuit', circuit: 0 });
  }, cash);

const names = (page: Page) => page.evaluate(() => window.__lst!.getState().city.name);

test('says what the next town takes before it can be opened', async ({ page }) => {
  await page.getByTestId('hud-towns').click();
  const towns = page.getByTestId('towns');
  await expect(towns.locator('.towns-card')).toHaveCount(4);
  await expect(towns.getByTestId('towns-needs').locator('[data-goal]')).toHaveCount(2);
  await expect(towns).toContainText('Earn more than you spend');
  await expect(towns).toContainText('You are here');
  await expect(towns.getByTestId('town-go-1')).toBeDisabled();
  await page.keyboard.press('Escape');
  // The menu has it too.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Towns' }).click();
  await expect(towns).toBeVisible();
});

test('opens a second town, runs both, and goes back and forth', async ({ page }) => {
  const home = await names(page);
  await earn(page);
  await page.getByTestId('hud-towns').click();
  const towns = page.getByTestId('towns');
  await towns.getByTestId('town-go-1').click();
  const grow = page.getByRole('dialog', { name: 'Open another town' });
  await expect(towns).toHaveCount(0);
  await grow.getByRole('button', { name: 'Not yet' }).click();
  expect(await names(page)).toBe(home);
  await page.getByTestId('hud-towns').click();
  await towns.getByTestId('town-go-1').click();
  // From the company's own cash, which can pay.
  await expect(grow.getByRole('radio', { name: /^Your own cash/ })).toBeChecked();
  await grow.getByTestId('grow-go').click();
  await expect(grow).toHaveCount(0);
  const second = await names(page);
  expect(second).not.toBe(home);
  await expect(page.getByTestId('hud-town')).toHaveText(second);
  await expect(page.getByTestId('hud-cash')).toHaveText('$500,000');
  await expect(page.getByTestId('hud-passings')).toHaveText('0');
  // The month's report is the whole company's, and says so.
  await expect(page.locator('.panel-people')).toContainText('in all towns');
  // Windows about one town say which.
  await page.getByTestId('hud-office').click();
  await expect(page.getByRole('dialog', { name: `Central office in ${second}` })).toBeVisible();
  await page.keyboard.press('Escape');

  // The investor's money is in the company, and the company is worth both its towns: the new one counts for what is built there.
  await page.getByRole('button', { name: /Milestones/ }).click();
  const goal = page.getByRole('region', { name: 'The goal: sell your company' });
  await expect(goal.getByTestId('owners')).toContainText('Preston put $750,000 into the whole company, both towns.');
  const worth = goal.getByTestId('worth').locator('dl > div');
  await expect(worth.nth(0)).toContainText(home);
  await expect(worth.nth(0)).toContainText('a year, times');
  await expect(worth.nth(1)).toHaveText(`${second}$100,000What you have built there`);
  await expect(worth.last()).toContainText('Left for the owners');
  await page.keyboard.press('Escape');

  // Something fills up in the first town: its face leads back there.
  await page.evaluate(() => {
    const lst = window.__lst!;
    lst.getState().towns[0]!.sales.fullCabinets.push(1);
    lst.dispatch({ type: 'cancelCircuit', circuit: 0 });
  });
  await page.getByRole('button', { name: new RegExp(`^${home} needs you`) }).click();
  await expect(towns).toContainText('1 full cabinet');
  await page.evaluate(() => window.__lst!.getState().towns[0]!.sales.fullCabinets.pop());
  await page.evaluate(() => window.__lst!.setSpeed(4));
  await towns.getByTestId('town-go-0').click();
  await expect(towns).toHaveCount(0);
  await expect(page.getByTestId('hud-town')).toHaveText(home);
  // The clock never stopped, and both towns are on the same day.
  const day = await page.evaluate(() => window.__lst!.getState().day);
  await expect.poll(() => page.evaluate(() => window.__lst!.getState().day)).toBeGreaterThan(day);
});

test('a bank loan pays for a town the cash cannot, and another town can be picked on the way', async ({ page }) => {
  await earn(page, 70_000);
  await page.getByTestId('hud-towns').click();
  await expect(page.getByTestId('towns')).toContainText('With a bank loan');
  await page.getByTestId('town-go-1').click();
  const grow = page.getByRole('dialog', { name: 'Open another town' });
  await expect(grow.getByRole('radio', { name: /^Your own cash.*\$30,000 short/ })).toBeDisabled();
  await expect(grow.getByRole('radio', { name: /^Preston, your investor/ })).toBeDisabled();
  await expect(grow.getByRole('radio', { name: /^A bank loan/ })).toBeChecked();
  const big = grow.locator('.grow-towns .grow-pick').nth(2);
  const name = (await big.locator('b').textContent())!;
  await big.click();
  // Never less than what is missing.
  await grow.getByTestId('grow-slider').focus();
  await page.keyboard.press('Home');
  await expect(grow.getByTestId('grow-amount')).toHaveText('$30,000');
  await expect(grow.getByTestId('grow-deal')).toContainText('nothing left to build with');
  await grow.getByRole('button', { name: 'Take more' }).click();
  await grow.getByRole('button', { name: 'Borrow $40,000 and open' }).click();
  await expect(grow).toHaveCount(0);
  await expect(page.getByTestId('hud-town')).toHaveText(name);
  await expect(page.getByTestId('hud-cash')).toHaveText('$10,000');
  expect(await page.evaluate(() => window.__lst!.getState().debt.loans.map((l) => [l.balance, l.termMonths]))).toEqual([[40_000, 84]]);
});

test('both towns are there after a reload', async ({ page }) => {
  await earn(page);
  await page.evaluate(() => {
    const lst = window.__lst!;
    lst.dispatch({ type: 'openTown', town: 2 });
    // The month closes, which saves the game.
    lst.tick(31);
  });
  const second = await names(page);
  const saved = await page.evaluate(() => localStorage.getItem('lst:autosave:seed'));
  expect(saved).toMatch(/^lst-packed-1:/);
  await page.reload();
  await page.waitForFunction(() => window.__lst !== undefined);
  expect(await page.evaluate(() => window.__lst!.getState().towns.map((t) => t.id))).toEqual([0]);
  expect(await names(page)).toBe(second);
});

test('fits a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const towns = page.getByTestId('hud-towns');
  await expect(towns).toBeInViewport({ ratio: 1 });
  await towns.click();
  const sheet = page.getByTestId('towns');
  expect(await sheet.evaluate((s) => { const body = s.querySelector('.sheet-body')!; return body.scrollWidth - body.clientWidth; })).toBeLessThanOrEqual(0);
  await expect(sheet.getByTestId('town-go-3')).toHaveCount(1);
});
