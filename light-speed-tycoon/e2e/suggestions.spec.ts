// The seven faces under the top bar: each can always be asked how things are
// going; one with something new has a red dot, a few words and a card with a
// button that does it; "Not now" puts it off; and on a phone the ones without
// room stand behind "Your team".

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, routeFromCo, watchErrors } from './helpers';
import { visibleWords } from './words';

const PEOPLE = [
  ['care', 'Belle'],
  ['crew', 'Gus'],
  ['accountant', 'Penny'],
  ['banker', 'Sterling'],
  ['rival', 'Rex'],
] as const;

const card = (page: Page) => page.getByTestId('say-card');
const face = (page: Page, who: string) => page.locator(`.tray [data-say="${who}"]`);

/** Two lit streets the player markets by hand at far more than so few homes are worth. */
async function smallTown(page: Page): Promise<void> {
  await open(page, '/?seed=12345&speed=0');
  const route = await routeFromCo(page, 2);
  await page.evaluate((segments) => {
    const lst = window.__lst!;
    lst.dispatch({ type: 'layCable', segments, method: 'underground' });
    lst.dispatch({ type: 'placeCabinet', node: lst.getState().city.coNode });
    lst.dispatch({ type: 'setMarketingOrders', runs: false, pushes: 'off' });
    lst.dispatch({ type: 'setMarketing', perMonth: 4_000 });
    lst.tick(900);
  }, route!.segments);
}

test('everyone can be asked, one at a time, and the clock waits meanwhile', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, '/?seed=11');
  await page.locator('.speed[data-speed="1"]').click();
  for (const [who, name] of PEOPLE) {
    await face(page, who).click();
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toHaveAccessibleName(new RegExp(`^${name}, `));
    await expect(card(page).locator('.say-actions .btn').first()).toBeVisible();
    // Under the face, inside the window.
    const at = await card(page).boundingBox();
    const from = await face(page, who).boundingBox();
    expect(at!.y).toBeGreaterThan(from!.y + from!.height);
    expect(at!.x + at!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await expect(page.locator('.speed[aria-pressed="true"]')).toHaveAttribute('data-speed', '0');
  await page.keyboard.press('Escape');
  await expect(card(page)).toBeHidden();
  await expect(page.locator('.speed[aria-pressed="true"]')).toHaveAttribute('data-speed', '1');
  await expect(face(page, 'rival')).toBeFocused();

  // A second tap, or a click on the map, puts it away too.
  await face(page, 'banker').click();
  await face(page, 'banker').click();
  await expect(card(page)).toBeHidden();
  await face(page, 'banker').click();
  await page.mouse.click(700, 600);
  await expect(card(page)).toBeHidden();

  // Juno has the streets to build ready.
  await expect(face(page, 'engineer')).toContainText('Where to build next');
  await face(page, 'engineer').click();
  await expect(page.getByTestId('ideas-card')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Belle says when marketing money has few homes left to win, and one press spends less', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await smallTown(page);
  const belle = face(page, 'care');
  await expect(belle).toHaveAccessibleName('Belle, marketing: Full house. Dial back ads?');
  await expect(belle.locator('.bubble-new')).toBeVisible();
  await belle.click();
  await expect(card(page)).toContainText('We’re spending $4,000 a month');
  // Read: no dot any more, but the words stay.
  await expect(belle.locator('.bubble-new')).toHaveCount(0);
  const less = card(page).getByRole('button', { name: /^Spend \$[\d,]+ a month$/ });
  const amount = Number((await less.textContent())!.replace(/\D/g, ''));
  expect(amount).toBeLessThan(4_000);
  await less.click();
  await expect(card(page)).toBeHidden();
  await expect(page.locator('.toasts')).toContainText('Marketing changed');
  expect(await page.evaluate(() => window.__lst!.getState().sales.marketingPerMonth)).toBe(amount);
  expect(errors).toEqual([]);
});

test('"Not now" puts a suggestion off', async ({ page }) => {
  test.setTimeout(120_000);
  await smallTown(page);
  const belle = face(page, 'care');
  await expect(belle).toHaveAccessibleName(/Full house/);
  await belle.click();
  await card(page).getByRole('button', { name: 'Not now' }).click();
  await expect(card(page)).toBeHidden();
  await expect(belle).not.toHaveAccessibleName(/Full house/);
  // It stays put off over a few days.
  await page.evaluate(() => window.__lst!.tick(3));
  await page.waitForTimeout(800);
  await expect(belle).not.toHaveAccessibleName(/Full house/);
});

test('on a phone the faces leave the map free, and the team is one tap away', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await smallTown(page);
  await expect(face(page, 'care')).toBeVisible();
  const column = await page.locator('.tray').boundingBox();
  expect(column!.width).toBeLessThanOrEqual(90);
  expect(column!.y + column!.height).toBeLessThan(720);

  await page.getByTestId('team-button').click();
  await expect(card(page)).toBeVisible();
  const others = card(page).getByRole('group', { name: 'Ask someone else' }).getByRole('button');
  await expect(others).toHaveCount(6);
  await card(page).getByRole('button', { name: /^Ask Sterling/ }).click();
  await expect(card(page)).toHaveAccessibleName(/^Sterling, /);
  expect((await visibleWords(card(page))).length).toBeLessThanOrEqual(60);
  const fit = await card(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { inside: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, small: [...el.querySelectorAll<HTMLElement>('button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 44).length };
  });
  expect(fit).toEqual({ inside: true, small: 0 });
  expect(errors).toEqual([]);
});
