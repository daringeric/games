// The Marketing panel end to end: the HUD megaphone opens it; a slider
// re-quotes while it moves and spends once it is let go; a closed month
// leaves a result under every kind of marketing that had money; a campaign
// costs its price, rolls its result and holds the area until it has rested;
// typing keys on a slider never reach the map's shortcuts; and a phone pass
// with few words, no sideways scroll and full-size buttons.

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { MARKETING_CHANNELS } from '../src/sim/balance';
import { open, routeFromCo, watchErrors } from './helpers';
import { visibleWords } from './words';

const money = (n: number) => `$${n.toLocaleString('en-US')}`;
const mixOf = (page: Page) => page.evaluate(() => window.__lst!.getState().marketing.mix);

/** A paused town with two lit streets, customers, and cash to spend. Returns the cabinet. */
async function town(page: Page, days = 120): Promise<number> {
  await open(page, '/?seed=12345');
  await page.evaluate(() => window.__lst!.setSpeed(0));
  const route = await routeFromCo(page, 2);
  return page.evaluate(
    ({ segments, days }) => {
      const lst = window.__lst!;
      lst.dispatch({ type: 'layCable', segments, method: 'underground' });
      lst.dispatch({ type: 'placeCabinet', node: lst.getState().city.coNode });
      lst.tick(days);
      return lst.getState().network.cabinets[0]!.id;
    },
    { segments: route!.segments, days },
  );
}

async function openMarketing(page: Page): Promise<Locator> {
  await page.getByTestId('hud-marketing').click();
  const dialog = page.getByRole('dialog', { name: 'Marketing' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the player sets the mix with sliders, and each closed month shows how every channel did', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await town(page);
  const dialog = await openMarketing(page);
  await expect(dialog.locator('.marketing-channel')).toHaveCount(MARKETING_CHANNELS.length);

  // One key press: one stop up, applied at once, and the map's shortcuts stay out of it.
  const radio = dialog.getByRole('slider', { name: /^Local radio/ });
  await radio.fill('5');
  const spent = (await mixOf(page)).radio;
  expect(spent).toBe(500);
  await expect(dialog.locator('.marketing-channel[data-channel="radio"] .marketing-amount')).toHaveText(money(spent));
  await radio.press('ArrowRight');
  expect((await mixOf(page)).radio).toBeGreaterThan(spent);
  await expect(page.locator('.speed[aria-pressed="true"]')).toHaveAttribute('data-speed', '0');

  // The totals are the mix's.
  const total = await page.evaluate(() => Object.values(window.__lst!.getState().marketing.mix).reduce((a, b) => a + b, 0));
  await expect(dialog.locator('.marketing-flow > span').first()).toContainText(`${money(total)}/mo`);
  expect(await page.evaluate(() => window.__lst!.getState().sales.marketingPerMonth)).toBe(total);

  // Two closed months: a result each for what was paid for.
  await dialog.getByRole('slider', { name: /^Town events/ }).fill('0');
  await page.evaluate(() => window.__lst!.tick(70));
  const history = await page.evaluate(() => window.__lst!.getState().marketing.history.map((m) => m.channels.map((c) => [c.channel, c.outcome] as const)));
  expect(history.length).toBeGreaterThanOrEqual(2);
  const results = dialog.locator('.marketing-channel[data-channel="radio"] .marketing-results');
  await expect(results).toHaveAttribute('aria-label', /^Results, oldest first: ((flop|weak|solid|hit)(, )?)+$/);
  expect(await results.locator('.pic').count()).toBe(Math.min(6, history.filter((m) => m.some(([c, o]) => c === 'radio' && o)).length));

  // Once the months have shown something, one press moves the same money to what works.
  const pick = dialog.getByTestId('marketing-pick');
  await pick.click();
  const moved = await mixOf(page);
  expect(Object.values(moved).reduce((a, b) => a + b, 0)).toBe(await page.evaluate(() => window.__lst!.getState().sales.marketingPerMonth));
  await expect(pick).toBeHidden();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('hud-marketing')).toBeFocused();
  expect(errors).toEqual([]);
});

test('a campaign costs its price, rolls a result, and holds the area until it has rested', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const cabinet = await town(page);
  const dialog = await openMarketing(page);
  const area = dialog.locator(`.marketing-area[data-cabinet="${cabinet}"]`);
  const run = area.locator('.marketing-run-button');
  await expect(run).toBeEnabled();
  const price = Number((await run.textContent())!.replace(/\D/g, ''));
  const cash = () => page.evaluate(() => window.__lst!.getState().finance.cash);
  const before = await cash();
  await run.click();
  expect(before - (await cash())).toBe(price);
  const record = await page.evaluate((id) => window.__lst!.getState().customers.campaigns.find((c) => c.cabinet === id) ?? null, cabinet);
  expect(record).toMatchObject({ cabinet, cost: price, outcome: expect.stringMatching(/^(flop|weak|solid|hit)$/) });
  await expect(area).toHaveClass(/is-running/);
  await expect(run).toBeHidden();
  await expect(area.locator('.marketing-run')).toBeVisible();
  expect(errors).toEqual([]);
});

test('fits a phone with few words, no sideways scroll and full-size controls', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await town(page);
  const dialog = await openMarketing(page);
  // Six kinds of marketing with a caption on every figure, and no sentences.
  expect((await visibleWords(dialog)).length).toBeLessThanOrEqual(170);
  const fit = await dialog.evaluate((el) => {
    const body = el.querySelector<HTMLElement>('.sheet-body')!;
    const small = [...el.querySelectorAll<HTMLElement>('button, input')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 44).map((b) => b.getAttribute('aria-label') ?? b.textContent);
    return { sideways: body.scrollWidth > body.clientWidth || document.documentElement.scrollWidth > window.innerWidth, small };
  });
  expect(fit).toEqual({ sideways: false, small: [] });
  // The sentences are one tap away.
  await dialog.getByRole('button', { name: 'Explain in words' }).click();
  await expect(dialog.locator('.marketing-channel .marketing-words').first()).toBeVisible();
  expect(errors).toEqual([]);
});
