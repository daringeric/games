// New homes on the way: Juno says it once, on one screen: every area circled
// on the map, one tap to zoom in with a plan for it, and "Dismiss".

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, routeFromCo, watchErrors } from './helpers';

test.setTimeout(120_000);

const card = (page: Page) => page.getByTestId('plan-card');
const juno = (page: Page) => page.getByTestId('ideas-button');
const areas = (page: Page) => page.getByTestId('plan-area');
const rings = (page: Page) => page.locator('.plan-ring');

/** A small lit town, a few weeks before a lot of homes go up in several places. */
async function growingTown(page: Page): Promise<void> {
  await open(page, '/?seed=12345&speed=0');
  const route = await routeFromCo(page, 2);
  await page.evaluate((segments) => {
    const lst = window.__lst!;
    lst.dispatch({ type: 'layCable', segments, method: 'underground' });
    lst.dispatch({ type: 'placeCabinet', node: lst.getState().city.coNode });
    lst.tick(400);
  }, route!.segments);
  await expect(juno(page)).toHaveAccessibleName(/New homes are going up/);
}

for (const [name, width, height] of [['a computer', 1440, 900], ['a phone', 390, 844], ['an open Duo', 951, 585]] as const) {
  test(`one notice shows every area, and one tap plans it, on ${name}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize({ width, height });
    await growingTown(page);
    await juno(page).click();
    await expect(page.getByTestId('say-card')).toBeHidden();
    await expect(card(page)).toContainText(/\d+ new homes are coming/);
    const count = await areas(page).count();
    expect(count).toBeGreaterThan(1);
    await expect(rings(page)).toHaveCount(count);
    // The whole circle of each is on the screen, clear of the card.
    await page.waitForTimeout(1_500);
    const over = (await card(page).boundingBox())!;
    for (let i = 0; i < count; i++) {
      const at = (await rings(page).nth(i).boundingBox())!;
      const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
      expect(x > 0 && x < width && y > 0 && y < height).toBe(true);
      expect(x > over.x && x < over.x + over.width && y > over.y && y < over.y + over.height).toBe(false);
    }

    const small = (await rings(page).first().boundingBox())!;
    await page.mouse.click(small.x + small.width / 2, small.y + small.height / 2);
    await expect(card(page)).toContainText('Here’s my plan!');
    await expect(page.getByTestId('plan-totals')).toBeVisible();
    await expect(page.locator('.plan-ring.is-picked')).toHaveCount(1);
    await expect.poll(async () => (await rings(page).first().boundingBox())!.width).toBeGreaterThan(small.width * 1.2);

    // Back to all of them, and another: Juno's first plan does not pile up.
    await page.getByTestId('plan-homes').click();
    await expect(areas(page)).toHaveCount(count);
    await areas(page).nth(1).click();
    await expect(page.getByTestId('plan-tile')).toHaveCount(1);
    expect(errors).toEqual([]);
  });
}

test('"Dismiss" puts all the new homes away at once', async ({ page }) => {
  await growingTown(page);
  await juno(page).click();
  await page.getByTestId('plan-dismiss').click();
  await expect(card(page)).toBeHidden();
  await expect(juno(page)).not.toHaveAccessibleName(/New homes/);
  await expect(page.locator('.plan-ring')).toHaveCount(0);
});
