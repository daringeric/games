// The Marketing panel end to end: the HUD megaphone opens it; Belle keeps
// within the budget dialed in, and says what she did; the player can take the
// mix over: a slider re-quotes while it moves and spends once it is let go,
// and a closed month leaves a result under every kind that had money; area
// pushes are proposed, put off or started by her; from the rows they start one
// after another with the panel open, cost their price and hold the area until
// it has rested; Map glides to the area; referral credits switch on and off;
// typing keys on a slider never reach the map's shortcuts; and a phone pass
// with few words, no sideways scroll and full-size buttons.

import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { MARKETING_CHANNELS } from '../src/sim/balance';
import { nodeOnScreen, open, routeFromCo, watchErrors } from './helpers';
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

const showMix = async (dialog: Locator) => dialog.getByRole('region', { name: 'The mix' }).getByRole('button', { name: 'Show' }).click();
const orders = (page: Page) => page.evaluate(() => window.__lst!.getState().marketing.orders);
const spending = (page: Page) => page.evaluate(() => window.__lst!.getState().sales.marketingPerMonth);

test('Belle runs it: a budget she keeps within, what it brought in, and what she did', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await town(page);
  const dialog = await openMarketing(page);
  const runs = dialog.getByRole('switch', { name: 'Belle runs it' });
  await expect(runs).toHaveAttribute('aria-checked', 'true');
  // The sliders are out of the way until asked for.
  await expect(dialog.locator('.marketing-channel').first()).toBeHidden();

  const dial = dialog.getByRole('slider', { name: /budget/i });
  await dial.focus();
  await page.keyboard.press('End');
  const { budget } = await orders(page);
  expect(budget).toBeGreaterThan(5_000);
  // Two small streets are not worth that much: she keeps the rest.
  expect(await spending(page)).toBeLessThan(budget);
  await expect(dialog.getByText(/^Spending \$[\d,]+ now\./)).toBeVisible();

  await page.evaluate(() => window.__lst!.tick(95));
  await expect(dialog.getByText('customers brought in')).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'What Belle did' }).getByRole('listitem').first()).toBeVisible();

  // Taken over: what is spent now stays, until the player changes it.
  const before = await spending(page);
  await runs.click();
  await expect(runs).toHaveAttribute('aria-checked', 'false');
  expect(await orders(page)).toMatchObject({ runs: false, budget: before });
  expect(errors).toEqual([]);
});

test('Belle proposes an area push, takes no for an answer, and starts them herself when told to', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  // An area big enough to knock on doors in: Juno's own plan, a few weeks after it went live.
  await open(page, '/?seed=12345&speed=0');
  await page.getByTestId('ideas-button').click();
  await page.getByTestId('ideas-build').click();
  // On auto she starts them herself, unless told to ask first.
  const first = await openMarketing(page);
  await expect(first.getByRole('radio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'true');
  await first.getByRole('radio', { name: 'Ask me first' }).click();
  await page.keyboard.press('Escape');
  await expect(first).toBeHidden();
  await page.evaluate(() => window.__lst!.tick(85));
  // Belle says so under the top bar as well.
  await expect(page.locator('.tray [data-say="care"]')).toHaveAccessibleName('Belle, marketing, on auto: Time to ring some doorbells!');
  const dialog = await openMarketing(page);
  const modes = dialog.getByRole('radiogroup', { name: 'Area pushes' });
  await expect(modes.getByRole('radio', { name: 'Ask me first' })).toHaveAttribute('aria-checked', 'true');
  const proposal = dialog.getByTestId('push-proposal');
  await expect(proposal).toContainText(/\d+ homes, lit .+ for about \d+ customers?/);
  await proposal.getByRole('button', { name: 'Not now' }).click();
  await expect(proposal).toHaveCount(0);

  const running = () => page.evaluate(() => window.__lst!.getState().customers.campaigns.length);
  expect(await running()).toBe(0);
  await dialog.getByRole('slider', { name: /budget/i }).fill('10');
  await modes.getByRole('radio', { name: 'Automatic' }).click();
  // Belle has put referral credits on by now, which brings some of these homes by itself: without them the push pays again.
  await page.evaluate(() => {
    const { dispatch, getState, tick } = window.__lst!;
    for (let day = 0; day < 60 && getState().customers.campaigns.length === 0; day++) {
      dispatch({ type: 'setReferrals', on: false });
      tick(1);
    }
  });
  expect(await running()).toBe(1);
  await expect(dialog.getByText(/^One is running at /)).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'What Belle did' })).toContainText('Area push at ');
  expect(errors).toEqual([]);
});

test('the player sets the mix with sliders, and each closed month shows how every channel did', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await town(page);
  const dialog = await openMarketing(page);
  await showMix(dialog);
  await expect(dialog.locator('.marketing-channel')).toHaveCount(MARKETING_CHANNELS.length);

  // One key press: one stop up, applied at once, and the map's shortcuts stay out of it.
  const radio = dialog.getByRole('slider', { name: /^Local radio/ });
  await radio.fill('5');
  const spent = (await mixOf(page)).radio;
  expect(spent).toBe(500);
  await expect(dialog.locator('.marketing-channel[data-channel="radio"] .marketing-amount')).toHaveText(money(spent));
  await radio.press('ArrowRight');
  expect((await mixOf(page)).radio).toBeGreaterThan(spent);
  // Moving one takes the marketing over from Belle.
  expect((await orders(page)).runs).toBe(false);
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

test('area pushes start from the area rows, one after another with the panel open, and Map goes to the area', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const cabinet = await town(page);
  const hint = page.getByRole('button', { name: 'Hide steps' });
  if (await hint.isVisible()) await hint.click();
  // A second cabinet a street on, so there are two areas to push.
  const second = await page.evaluate(() => {
    const lst = window.__lst!;
    const s = lst.getState();
    const nodes = s.network.spans.flatMap((span) => { const seg = s.city.segments[span.segment]!; return [seg.a, seg.b]; });
    for (const node of new Set(nodes)) if (node !== s.city.coNode && lst.dispatch({ type: 'placeCabinet', node }).ok) break;
    lst.tick(60);
    return lst.getState().network.cabinets.at(-1)!.id;
  });
  expect(second).not.toBe(cabinet);
  const dialog = await openMarketing(page);
  await dialog.getByRole('button', { name: 'Show all areas' }).click();
  const cash = () => page.evaluate(() => window.__lst!.getState().finance.cash);
  const area = dialog.locator(`.marketing-area[data-cabinet="${cabinet}"]`);
  await expect(area.locator('.marketing-words')).toHaveText(/^[\d,]+ homes? · \d+% are customers · lit (\d+ months?|this month) · /);
  for (const id of [cabinet, second]) {
    const row = dialog.locator(`.marketing-area[data-cabinet="${id}"]`);
    const push = row.locator('.marketing-push');
    await expect(push).toHaveText(/^\$[\d,]+ start$/);
    const price = Number((await push.textContent())!.replace(/\D/g, ''));
    const before = await cash();
    await push.click();
    // The row turns into the running push, and the panel is still there for the next one.
    await expect(push).toHaveText(/^[A-Z][a-z]{2} \d+ push ends$/);
    await expect(push).toBeInViewport();
    await expect(row.locator('.marketing-run')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
    expect(before - (await cash())).toBe(price);
    const record = await page.evaluate((id) => window.__lst!.getState().customers.campaigns.find((c) => c.cabinet === id) ?? null, id);
    expect(record).toMatchObject({ cabinet: id, cost: price, outcome: expect.stringMatching(/^(flop|weak|solid|hit)$/) });
  }
  // Pressing a running one again spends nothing.
  const left = await cash();
  await area.locator('.marketing-push').click({ force: true });
  expect(await cash()).toBe(left);
  await expect(dialog).toBeVisible();

  // Map: the sheet closes and the map glides until the cabinet sits in the middle of the free map area.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  const node = await page.evaluate((id) => window.__lst!.getState().network.cabinets.find((c) => c.id === id)!.node, cabinet);
  const viewport = page.viewportSize()!;
  const from = { x: viewport.width / 2, y: viewport.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 260, from.y - 200, { steps: 3 });
  await page.mouse.up();
  const middle = async () => {
    const p = await nodeOnScreen(page, node);
    return Math.abs(p.x - viewport.width / 2) < viewport.width / 6 && Math.abs(p.y - viewport.height / 2) < viewport.height / 6;
  };
  expect(await middle()).toBe(false);
  await openMarketing(page);
  if (!(await area.isVisible())) await dialog.getByRole('button', { name: 'Show all areas' }).click();
  await area.getByRole('button', { name: /^Show me/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(middle).toBe(true);
  // It moves the map only: the game stays paused where it was.
  await expect(page.locator('.speed[aria-pressed="true"]')).toHaveAttribute('data-speed', '0');
  expect(errors).toEqual([]);
});

test('referral credits switch on and off, with what they are worth', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await town(page);
  const dialog = await openMarketing(page);
  await showMix(dialog);
  const credits = () => page.evaluate(() => window.__lst!.getState().customers.referrals);
  const referrals = dialog.getByRole('switch', { name: 'Referral credits' });
  await expect(referrals).toHaveAttribute('aria-checked', 'false');
  await expect(dialog.locator('.referral-verdict')).toHaveText(/^Turning them on: /);
  await referrals.click();
  await expect(page.locator('.toasts')).toContainText('Referrals on');
  expect(await credits()).toBe(true);
  await expect(referrals).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.locator('.referral-verdict')).toHaveText(/^Keeping them on: /);
  await referrals.click();
  await expect(referrals).toHaveAttribute('aria-checked', 'false');
  expect(await credits()).toBe(false);
  expect(errors).toEqual([]);
});

test('fits a phone with few words, no sideways scroll and full-size controls', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await town(page);
  const dialog = await openMarketing(page);
  // The budget, how it does, what Belle did and one proposal.
  expect((await visibleWords(dialog)).length).toBeLessThanOrEqual(210);
  const fits = () => dialog.evaluate((el) => {
    const body = el.querySelector<HTMLElement>('.sheet-body')!;
    const small = [...el.querySelectorAll<HTMLElement>('button, input')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 44).map((b) => b.getAttribute('aria-label') ?? b.textContent);
    return { sideways: body.scrollWidth > body.clientWidth || document.documentElement.scrollWidth > window.innerWidth, small };
  });
  expect(await fits()).toEqual({ sideways: false, small: [] });
  // And with everything unfolded.
  await showMix(dialog);
  await dialog.getByRole('button', { name: 'Show all areas' }).click();
  expect(await fits()).toEqual({ sideways: false, small: [] });
  // The sentences are one tap away.
  await dialog.getByRole('button', { name: 'Explain in words' }).click();
  await expect(dialog.locator('.marketing-channel .marketing-words').first()).toBeVisible();
  expect(errors).toEqual([]);
});
