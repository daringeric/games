// The planning table: drawing costs nothing, Undo takes a stroke back, the
// totals are what the orders cost, Juno's notes change the plan when accepted,
// and a plan bigger than the cash is built a stage at a time.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { nodeOnScreen, open, routeFromCo, watchErrors } from './helpers';

// Headless Chromium draws WebGL in software, so each map redraw is slow here.
test.setTimeout(60_000);

const card = (page: Page) => page.getByTestId('plan-card');
const dollars = (text: string | null) => Number(/\$([\d,]+)/.exec(text ?? '')?.[1]?.replace(/,/g, '') ?? Number.NaN);
const cost = async (page: Page) => dollars(await page.getByTestId('plan-totals').locator('.fact').first().textContent());
const game = (page: Page) =>
  page.evaluate(() => {
    const { finance, network } = window.__lst!.getState();
    return { cash: finance.cash, spans: network.spans.length, cabinets: network.cabinets.length };
  });

async function drawFromCo(page: Page): Promise<void> {
  const route = (await routeFromCo(page, 2))!;
  const points = await Promise.all(route.nodes.map((n) => nodeOnScreen(page, n)));
  await page.mouse.move(points[0]!.x, points[0]!.y);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(p.x, p.y, { steps: 8 });
  await page.mouse.up();
}

test('a plan is drawn for free, undone, noted on by Juno, and built for the price it says', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=12345');
  const before = await game(page);
  await page.keyboard.press('p');
  await expect(card(page)).toContainText('Draw cable, or start from my ideas');
  await expect(page.getByTestId('plan-toggle')).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('u');
  await drawFromCo(page);
  await expect(card(page)).toContainText('Now add a cabinet.');
  await expect(page.getByTestId('plan-build')).toBeDisabled();
  expect(await game(page)).toEqual(before);
  await page.getByTestId('plan-undo').click();
  await expect(page.getByTestId('plan-totals')).toBeHidden();
  await page.keyboard.press('u');
  await drawFromCo(page);

  // Juno names a corner for the cabinet; the note's figures are what the totals then change by.
  await page.getByTestId('plan-ask').click();
  const note = page.getByTestId('plan-note');
  await expect(note).toContainText('Put a cabinet here');
  await expect(page.locator('.plan-pin').first()).toBeVisible();
  const bare = await cost(page);
  const more = dollars(await note.locator('.plan-note-facts').textContent());
  await page.getByTestId('plan-accept').click();
  await expect.poll(() => cost(page)).toBe(bare + more);
  expect(await game(page)).toEqual(before);

  // An ignored note goes, and changes nothing.
  await expect(note).toBeVisible();
  const text = await note.locator('.plan-note-text').textContent();
  const price = await cost(page);
  await page.getByTestId('plan-ignore').click();
  await expect(card(page).getByText(text!, { exact: true })).toHaveCount(0);
  expect(await cost(page)).toBe(price);

  await page.getByTestId('plan-build').click();
  await expect(card(page)).toBeHidden();
  const after = await game(page);
  expect(before.cash - after.cash).toBe(price);
  expect(after).toMatchObject({ spans: 2, cabinets: 1 });
  expect(errors).toEqual([]);
});

test('Juno’s plan can be changed by hand, and one too big for the cash is built in stages', async ({ page }) => {
  await open(page, '/?seed=11&speed=0');
  await page.getByTestId('ideas-button').click();
  const says = page.getByTestId('say-card');
  await expect(page.locator('[data-testid="ideas-card"]:visible, [data-testid="say-card"]:visible')).toHaveCount(1);
  if (await says.isVisible()) await says.getByRole('button', { name: 'Where to build next' }).click();
  await page.getByTestId('ideas-edit').click();
  await expect(page.getByTestId('ideas-card')).toBeHidden();
  const whole = await cost(page);
  expect(whole).toBeGreaterThan(200_000);
  await page.evaluate(() => (window.__lst!.getState().finance.cash = 200_000));

  const stage = page.getByTestId('plan-stage');
  await expect(stage).toContainText('Build stage 1');
  const price = dollars(await stage.textContent());
  expect(price).toBeLessThanOrEqual(200_000);
  await stage.click();
  await expect.poll(async () => (await game(page)).cash).toBe(200_000 - price);
  // The rest stays penciled in, also after the table is put away and the page read again.
  await expect(card(page)).toBeVisible();
  const rest = await cost(page);
  expect(rest).toBeLessThan(whole);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(card(page)).toBeHidden();
  await expect(page.getByTestId('plan-toggle')).toHaveClass(/has-plan/);
  await page.getByTestId('plan-toggle').click();
  expect(await cost(page)).toBe(rest);
});

test('Juno’s ideas come along to the table: switch between them, change one, and Juno says who is left out', async ({ page }) => {
  await open(page, '/?seed=42&speed=0');
  await page.getByTestId('ideas-button').click();
  const says = page.getByTestId('say-card');
  await expect(page.locator('[data-testid="ideas-card"]:visible, [data-testid="say-card"]:visible')).toHaveCount(1);
  if (await says.isVisible()) await says.getByRole('button', { name: 'Where to build next' }).click();
  await expect(page.getByTestId('ideas-card')).toBeVisible();
  const before = await game(page);

  // Picking a drawing tool is enough: the idea is on the table, and nothing is ordered.
  await page.keyboard.press('x');
  await expect(page.getByTestId('ideas-card')).toBeHidden();
  const tiles = page.getByTestId('plan-tile');
  await expect(tiles.nth(1)).toBeVisible();
  await expect(card(page)).toContainText('Plan A. Change anything!');
  await expect(page.getByTestId('plan-note')).toHaveCount(0);
  const a = await cost(page);

  // Erase cable of plan A until it leaves homes out: Juno speaks up unasked.
  const note = page.locator('[data-testid="plan-note"][data-kind="miss"]');
  const streets = await page.evaluate(() => {
    const [town] = JSON.parse(localStorage.getItem('lst:plans')!);
    const l = window.__lst!;
    const { city } = l.getState();
    return [...town.plans[town.at].aerial, ...town.plans[town.at].underground].map((id: number) => {
      const s = city.segments[id]!;
      return { x: (city.nodes[s.a]!.x + city.nodes[s.b]!.x) / 2, y: (city.nodes[s.a]!.y + city.nodes[s.b]!.y) / 2 };
    });
  });
  for (const at of streets.reverse()) {
    if (await note.isVisible()) break;
    const p = await page.evaluate(({ x, y }) => window.__lst!.worldToScreen(x, y), at);
    if (!(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', p))) continue;
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(350);
  }
  await expect(note).toBeVisible();
  await expect(card(page)).toContainText('But these homes stay dark!');
  await expect(note).toContainText('Plan A reached');
  const changed = await cost(page);
  expect(changed).toBeLessThan(a);

  // Another plan, and back: each is as it was left.
  await tiles.nth(1).click();
  await expect(card(page)).toContainText('Plan B. Change anything!');
  await tiles.nth(0).click();
  expect(await cost(page)).toBe(changed);
  await page.getByTestId('plan-accept').click();
  await expect.poll(() => cost(page)).toBeGreaterThan(changed);

  // "Go here", and a place on the map: one more plan, held against the one before.
  const count = await tiles.count();
  await page.getByTestId('plan-here').click();
  await expect(card(page)).toContainText('Tap the map.');
  const spot = await page.evaluate(() => {
    const l = window.__lst!;
    const { city } = l.getState();
    return city.nodes.map((n) => l.worldToScreen(n.x, n.y)).find((p) => p.x > 500 && p.y > 420 && document.elementFromPoint(p.x, p.y)?.tagName === 'CANVAS')!;
  });
  await page.mouse.click(spot.x, spot.y);
  await expect(tiles).toHaveCount(count + 1);
  await expect(tiles.last()).toHaveAttribute('aria-pressed', 'true');
  await expect(note).toBeVisible();
  await page.getByTestId('plan-ignore').click();
  await expect(note).toHaveCount(0);
  expect(await game(page)).toEqual(before);
});

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
  { width: 844, height: 390 },
  { width: 951, height: 585 },
  { width: 867, height: 585 },
  { width: 669, height: 867 },
]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true });
    test('the note, the buttons and the tools are in reach, with the plan in view', async ({ page }) => {
      await open(page, '/?seed=42&speed=0');
      await page.getByTestId('plan-toggle').click();
      await page.getByTestId('plan-start').click();
      // Some streets fewer than Juno drew: something to note.
      await page.evaluate(() => {
        const [town] = JSON.parse(localStorage.getItem('lst:plans')!);
        const plan = town.plans[0];
        Object.assign(plan, { touched: true, aerial: plan.aerial.filter((_: number, i: number) => i % 4 !== 3) });
        localStorage.setItem('lst:plans', JSON.stringify([town]));
      });
      await page.reload();
      await page.waitForFunction(() => window.__lst !== undefined);
      await page.getByTestId('plan-toggle').click();
      // Juno misses the homes left out, unasked. Put away, that makes room for the buttons.
      await expect(page.locator('[data-testid="plan-note"][data-kind="miss"]')).toBeVisible();
      await expect(page.getByTestId('plan-accept')).toBeInViewport({ ratio: 0.99 });
      await page.getByTestId('plan-hide').click();
      await expect(page.getByTestId('plan-tile').first()).toBeInViewport({ ratio: 0.99 });
      await expect(page.getByTestId('plan-here')).toBeInViewport({ ratio: 0.99 });
      for (const id of ['plan-clear', 'plan-ask', 'plan-build']) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 0.99 });
      await page.getByTestId('plan-ask').click();
      for (const id of ['plan-accept', 'plan-ignore']) {
        const button = page.getByTestId(id);
        await expect(button).toBeInViewport({ ratio: 0.99 });
        // Nothing lies over it.
        expect(await button.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return [r.top + 4, r.bottom - 4].every((y) => e.contains(document.elementFromPoint(r.left + r.width / 2, y)));
        })).toBe(true);
      }
      await expect(page.getByRole('button', { name: 'Aerial cable (A)' })).toBeInViewport({ ratio: 0.99 });
      expect(await card(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      await expect(page.locator('.plan-pin').first()).toBeInViewport();
      // Put away, the notes make room for Build again; asked again, they are back.
      await page.getByTestId('plan-hide').click();
      await expect(page.getByTestId('plan-build')).toBeInViewport({ ratio: 0.99 });
      const before = await cost(page);
      await page.getByTestId('plan-ask').click();
      await page.getByTestId('plan-accept').click();
      if (await page.getByTestId('plan-hide').isVisible()) await page.getByTestId('plan-hide').click();
      await expect.poll(() => cost(page)).not.toBe(before);
      await page.getByRole('button', { name: 'Close the plan' }).click();
      await expect(card(page)).toBeHidden();
    });
  });
}
