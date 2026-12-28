// Juno's card: the slider that sizes the plan to the cash, the areas with how
// much of each is built, planning one area alone, and ordering the plan.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

const card = (page: Page) => page.getByTestId('ideas-card');
const dollars = (text: string | null) => Number(/\$([\d,]+)/.exec(text ?? '')?.[1]?.replace(/,/g, '') ?? Number.NaN);
const budget = async (page: Page) => dollars(await page.getByTestId('ideas-budget').textContent());
const cost = async (page: Page) => dollars(await card(page).locator('.ideas-gain .fact').first().textContent());
const cash = (page: Page) => page.evaluate(() => window.__lst!.getState().finance.cash);

async function openIdeas(page: Page): Promise<void> {
  await page.getByTestId('ideas-button').click();
  // With something else to say first, the ideas are the other button.
  const says = page.getByTestId('say-card');
  await expect(page.locator('[data-testid="ideas-card"]:visible, [data-testid="say-card"]:visible, [data-testid="plan-card"]:visible')).toHaveCount(1);
  if (await says.isVisible()) await says.getByRole('button', { name: 'Where to build next' }).click();
  // New homes on the way have the map to themselves, with the ideas a button away.
  const other = page.getByTestId('plan-other');
  if (await other.isVisible()) await other.click();
  await expect(card(page)).toBeVisible();
}

test('the plan grows and shrinks with what Juno may spend', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=11&speed=0');
  await openIdeas(page);
  expect(await budget(page)).toBe((await cash(page)) / 2);
  const half = await cost(page);
  expect(half).toBeLessThanOrEqual(await budget(page));

  for (let i = 0; i < 3; i++) await page.getByTestId('ideas-less').click();
  await expect.poll(() => cost(page)).toBeLessThan(half);
  const small = await cost(page);
  expect(small).toBeLessThanOrEqual(await budget(page));
  await expect(card(page).getByTestId('ideas-area')).toHaveCount(1);

  // By keyboard on the slider itself, all the way up: more areas, and a warning about the cash.
  await page.getByTestId('ideas-slider').focus();
  await page.keyboard.press('End');
  await expect.poll(() => cost(page)).toBeGreaterThan(half);
  expect(await cost(page)).toBeLessThanOrEqual(await cash(page));
  expect(await card(page).getByTestId('ideas-area').count()).toBeGreaterThan(1);
  await expect(card(page).getByText(/^Too tight: keep \$/)).toBeVisible();
  await expect(page.getByTestId('ideas-more')).toBeDisabled();

  // The share is kept for next time.
  await page.reload();
  await page.waitForFunction(() => window.__lst !== undefined);
  await openIdeas(page);
  expect(await budget(page)).toBe(await cash(page));
  expect(errors).toEqual([]);
});

test('an area can be planned alone, and shows how much of it is built', async ({ page }) => {
  await open(page, '/?seed=11&speed=0');
  await openIdeas(page);
  for (let i = 0; i < 3; i++) await page.getByTestId('ideas-less').click();
  const area = card(page).getByTestId('ideas-area').first();
  await expect(area).toHaveAccessibleName(/: 0% complete, \d+% with this plan\. new: core \$[\d,]+, streets \$[\d,]+$/);
  const name = (await area.locator('.ideas-area-name').textContent())!;
  const planned = Number(/(\d+)%$/.exec((await area.locator('.ideas-area-share').textContent())!)![1]);
  expect(planned).toBeGreaterThan(20);
  expect(planned).toBeLessThan(100);

  // Order it: the cash goes down by what the card said, and the company has its first cabinet.
  const [before, price] = [await cash(page), await cost(page)];
  await page.getByTestId('ideas-build').click();
  await expect(card(page)).toBeHidden();
  expect(await cash(page)).toBe(before - price);
  expect(await page.evaluate(() => window.__lst!.getState().network.cabinets.length)).toBe(1);

  // Once it is built, the area is as far along as promised, and there is more of it to do.
  await page.evaluate(() => {
    const { getState, tick } = window.__lst!;
    for (let day = 0; day < 400 && getState().network.spans.some((s) => s.stage !== 'live'); day++) tick(1);
  });
  await openIdeas(page);
  const built = card(page).getByTestId('ideas-area').filter({ hasText: name });
  const now = Number(/^(\d+)%/.exec((await built.locator('.ideas-area-share').textContent())!)![1]);
  expect(Math.abs(now - planned)).toBeLessThanOrEqual(6);

  await built.click();
  await expect(built).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page).getByText(/^(Next for this area!|This finishes the area!)$/)).toBeVisible();
  await expect(built).toHaveAccessibleName(/with this plan\. \$[\d,]+ of streets$/);
  await page.getByTestId('ideas-everywhere').click();
  await expect(page.getByTestId('ideas-everywhere')).toBeHidden();
  await expect(card(page).locator('[aria-pressed="true"]')).toHaveCount(0);
});

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 640 },
  { width: 844, height: 390 },
]) {
  test(`fits a ${size.width}x${size.height} phone with the slider and the buttons in reach`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, '/?seed=11&speed=0');
    await openIdeas(page);
    for (const id of ['ideas-slider', 'ideas-less', 'ideas-more', 'ideas-build']) await expect(page.getByTestId(id)).toBeInViewport({ ratio: 0.99 });
    const box = (await card(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(await card(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    // Room to see the plan on the map.
    const bar = (await page.locator('.hud').boundingBox())!;
    if (size.width < 600) expect(box.y - (bar.y + bar.height)).toBeGreaterThan(60);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Tools' })).toBeVisible();
  });
}
