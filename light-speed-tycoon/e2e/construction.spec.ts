// The Construction window: from the top bar or from Gus; jobs with a way to
// the map, what broke, which streets to bury for the money the slider allows,
// one neighborhood alone, and one order for the lot.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

const works = (page: Page) => page.getByTestId('construction');
const dollars = (text: string | null) => Number(/\$([\d,]+)/.exec(text ?? '')?.[1]?.replace(/,/g, '') ?? Number.NaN);
const cost = async (page: Page) => dollars(await works(page).getByTestId('works-order').textContent());
const budget = async (page: Page) => dollars(await works(page).getByTestId('works-budget').textContent());
const cash = (page: Page) => page.evaluate(() => window.__lst!.getState().finance.cash);

/** Two and a half years in a town with every cable on poles, some of it where storms hit hard. */
async function poleTown(page: Page): Promise<void> {
  await open(page, '/?seed=2027&speed=0');
  await page.evaluate(() => {
    const lst = window.__lst!;
    const { city } = lst.getState();
    const seen = new Set([city.coNode]);
    const queue = [city.coNode];
    const segments: number[] = [];
    for (let at = queue.shift(); at !== undefined && segments.length < 24; at = queue.shift()) {
      for (const s of city.segments) {
        const to = s.a === at ? s.b : s.a;
        if (segments.length >= 24 || !s.hasPoles || (s.a !== at && s.b !== at) || seen.has(to)) continue;
        seen.add(to);
        queue.push(to);
        segments.push(s.id);
      }
    }
    lst.dispatch({ type: 'layCable', segments, method: 'aerial' });
    lst.dispatch({ type: 'placeCabinet', node: city.coNode });
    lst.tick(900);
  });
}

test('buries the weakest cable for the money you set, in one order', async ({ page }) => {
  const errors = watchErrors(page);
  await poleTown(page);
  await page.evaluate(() => (window.__lst!.getState().finance.cash = 100_000));
  await page.getByTestId('hud-crews').click();
  await expect(works(page)).toBeVisible();
  await expect(works(page).getByTestId('works-order')).toBeVisible();
  expect(await budget(page)).toBeLessThanOrEqual((await cash(page)) / 2);
  const whole = await cost(page);
  expect(whole).toBeLessThanOrEqual(await budget(page));
  await expect(works(page).getByTestId('works-says')).toHaveText(/^Bury these \d+ blocks\. Boring work, literally, and it pays back in /);

  // Less to spend, a smaller plan.
  await works(page).getByTestId('works-slider').focus();
  await page.keyboard.press('Home');
  await expect.poll(() => cost(page)).toBeLessThan(whole);
  expect(await cost(page)).toBeLessThanOrEqual(await budget(page));
  await page.keyboard.press('End');
  await expect.poll(() => cost(page)).toBe(whole);

  const before = await cash(page);
  await works(page).getByTestId('works-order').click();
  await expect.poll(() => cash(page)).toBe(before - whole);
  // One job for all of it, and nothing left to bury.
  await expect(works(page).getByTestId('works-jobs').getByRole('listitem')).toHaveCount(1);
  await expect(works(page).getByTestId('works-jobs')).toContainText('Burying cable');
  await expect(works(page).getByTestId('works-order')).toBeHidden();
  const rebuilding = await page.evaluate(() => window.__lst!.getState().network.spans.filter((s) => s.conversion !== null).length);
  expect(rebuilding).toBeGreaterThan(1);

  // The clock runs behind the window: the crews finish, and the cable is underground.
  await page.evaluate(() => window.__lst!.tick(150));
  await expect(works(page).getByRole('heading', { name: 'Happening now', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__lst!.getState().network.spans.filter((s) => s.method === 'underground').length)).toBe(rebuilding);
  expect(errors).toEqual([]);
});

test('plans one neighborhood alone, then the whole town again', async ({ page }) => {
  await poleTown(page);
  await page.getByTestId('hud-crews').click();
  const area = works(page).getByTestId('works-areas').getByRole('listitem').first();
  await expect(area).toBeVisible();
  const name = await area.getByRole('heading').textContent();
  await area.getByRole('button', { name: `Plan for ${name}` }).click();
  await expect(works(page).getByTestId('works-plan')).toBeInViewport();
  await expect(works(page).getByText(`Only around ${name}`)).toBeVisible();
  await works(page).getByRole('button', { name: 'Whole town' }).first().click();
  await expect(works(page).getByText(/^Only around/)).toBeHidden();
});

test('shows a broken street, who is offline, and takes you there', async ({ page }) => {
  await poleTown(page);
  // Play on until a storm breaks something.
  const broken = await page.evaluate(() => {
    const lst = window.__lst!;
    const down = () => lst.getState().network.spans.filter((s) => s.outage !== null).length;
    for (let i = 0; i < 900 && down() === 0; i++) lst.tick(1);
    return down();
  });
  expect(broken).toBeGreaterThan(0);
  await page.getByTestId('hud-crews').click();
  const jobs = works(page).getByTestId('works-jobs').getByRole('listitem');
  await expect(jobs.first()).toContainText('Repairing storm damage');
  await expect(jobs.first()).toContainText('offline');
  await expect(works(page).getByTestId('works-says')).toContainText('down. Crews are out splicing now.');
  await expect(works(page).getByTestId('works-year')).toContainText('spent on repairs');
  await jobs.first().getByRole('button', { name: /^Show / }).click();
  await expect(works(page)).toBeHidden();
});

test('Gus suggests it under the top bar, and his button opens the plan', async ({ page }) => {
  await poleTown(page);
  const gus = page.locator('.tray [data-say="crew"]');
  await expect(gus).toContainText('Bury our weakest cable?');
  await gus.click();
  await page.getByTestId('say-card').getByRole('button', { name: 'See the plan' }).click();
  await expect(works(page).getByTestId('works-order')).toBeVisible();
});

test('says so when there is no cable yet', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=11&speed=0');
  await page.getByTestId('hud-crews').click();
  await expect(works(page).getByTestId('works-says')).toHaveText('No cable yet. Lay a line and we’ll dig right in!');
  await expect(works(page).getByTestId('works-order')).toBeHidden();
  await expect(works(page).getByText('There is no cable to bury yet.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(works(page)).toBeHidden();
  expect(errors).toEqual([]);
});
