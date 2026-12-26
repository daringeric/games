// How to play: the pop-up a new player meets, the next-step card that carries
// on where it stops, and the faces under the top bar.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, routeFromCo, watchErrors } from './helpers';

const guide = (page: Page) => page.getByRole('dialog', { name: 'How to play' });
const step = (page: Page) => page.getByTestId('next-step');

test('a new player meets the guide after the start screen, once, and can open it again', async ({ page }) => {
  const errors = watchErrors(page);
  // The page as a player gets it: no debug flag.
  await page.goto('/');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(guide(page)).toBeVisible();
  await expect(guide(page).getByRole('heading', { name: 'Bring fast internet to a town' })).toBeVisible();

  // Every step in order, each saying what it needs first and showing the real thing.
  const titles: string[] = [];
  for (let i = 0; i < 9; i++) {
    const title = guide(page).locator('.guide-title');
    titles.push((await title.textContent()) ?? '');
    const first = guide(page).locator('.guide-first');
    if (i > 0 && i < 8) await expect(first).toContainText('You need first:');
    else await expect(first).toHaveCount(0);
    for (const img of await guide(page).locator('.guide-picture img').all()) {
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    }
    if (i < 8) await guide(page).getByRole('button', { name: 'Next', exact: true }).click();
  }
  expect(new Set(titles).size).toBe(9);
  await guide(page).getByRole('button', { name: 'Back', exact: true }).click();
  await expect(guide(page).locator('.guide-title')).toHaveText(titles[7]!);
  // Arrow keys and the list of steps go anywhere.
  await page.keyboard.press('ArrowRight');
  await expect(guide(page).locator('.guide-title')).toHaveText(titles[8]!);
  await guide(page).getByRole('button', { name: /Add a cabinet/ }).click();
  await expect(guide(page).locator('.guide-title')).toHaveText(titles[2]!);
  await guide(page).getByRole('button', { name: /Your team/ }).click();
  await guide(page).getByRole('button', { name: 'Start building' }).click();
  await expect(guide(page)).toHaveCount(0);

  // Seen once: a reload goes straight to the game. The menu has it.
  await page.reload();
  await expect(page.locator('.hud')).toBeVisible();
  await expect(step(page)).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: /How to play/ }).click();
  await expect(guide(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(guide(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the clock stops while the guide is open, and goes on after it', async ({ page }) => {
  await open(page, '/?seed=11');
  await page.evaluate(() => window.__lst!.setSpeed(4));
  await step(page).getByRole('button', { name: 'Show me how' }).click();
  // Straight to the step it was asked from.
  await expect(guide(page).locator('.guide-title')).toHaveText('Run cable out from the CO');
  const day = () => page.evaluate(() => window.__lst!.getState().day);
  const at = await day();
  await page.waitForTimeout(700);
  expect(await day()).toBe(at);
  await guide(page).getByRole('button', { name: 'Close' }).click();
  await expect.poll(day).toBeGreaterThan(at);
});

test('at the first customers, a click on Juno opens her build ideas', async ({ page }) => {
  await open(page, '/?seed=11&speed=0');
  const { segments, nodes } = (await routeFromCo(page, 2))!;
  await page.evaluate(({ segments, node }) => {
    const lst = window.__lst!;
    lst.dispatch({ type: 'layCable', segments, method: 'underground' });
    lst.dispatch({ type: 'placeCabinet', node });
    for (let day = 0; day < 900 && lst.getState().sales.accounts.length === 0; day++) lst.tick(1);
  }, { segments, node: nodes[2]! });
  await expect(step(page)).toContainText('Click me. ');
  await step(page).getByRole('button', { name: 'Juno’s build ideas' }).click();
  await expect(page.getByTestId('ideas-build')).toBeVisible();
});

test('the next step moves on as the player does it, and stays away once closed', async ({ page }) => {
  await open(page, '/?seed=11');
  await expect(step(page)).toContainText('Step 1 of 5');
  await expect(step(page)).toContainText('Run cable out from the CO');
  const { segments, nodes } = (await routeFromCo(page, 2))!;
  await page.evaluate((ids) => window.__lst!.dispatch({ type: 'layCable', segments: ids, method: 'aerial' }), segments);
  await expect(step(page)).toContainText('Put a cabinet on your cable');
  await page.evaluate((node) => window.__lst!.dispatch({ type: 'placeCabinet', node }), nodes[2]!);
  await expect(step(page)).toContainText('Press 1x to start the clock');
  await page.locator('.speed[data-speed="1"]').click();
  await expect(step(page)).toContainText('Gus’s crews are on it');
  await step(page).getByRole('button', { name: 'Hide steps' }).click();
  await expect(step(page)).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => window.__lst !== undefined);
  await expect(page.locator('.hud')).toBeVisible();
  await expect(step(page)).toBeHidden();
});

for (const { name, width, height } of [
  { name: 'desktop', width: 1440, height: 860 },
  { name: 'laptop', width: 1180, height: 720 },
]) {
  test(`the faces stand under the middle of the top bar, with words (${name})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?seed=11');
    const face = page.getByRole('button', { name: /build next/i });
    await expect(face).toBeVisible();
    await expect(face).toContainText('Where to build next');
    await expect(face).toContainText('Juno, engineer');
    const hud = (await page.locator('.hud').boundingBox())!;
    const box = (await face.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(hud.y + hud.height);
    expect(box.y).toBeLessThan(hud.y + hud.height + 40);
    // All seven of them, the row as a whole in the middle.
    await expect(page.locator('.tray [data-say]:visible')).toHaveCount(7);
    const row = (await page.locator('.tray').boundingBox())!;
    expect(Math.abs(row.x + row.width / 2 - width / 2)).toBeLessThan(60);
    // The next step comes under them, not over them.
    const card = (await step(page).boundingBox())!;
    expect(card.y).toBeGreaterThanOrEqual(box.y + box.height);
  });
}

for (const { name, width, height } of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'small phone', width: 320, height: 640 },
  { name: 'laptop', width: 1180, height: 640 },
]) {
  test(`every page of the guide fits across a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?seed=11&guide=1');
    await expect(guide(page)).toBeVisible();
    for (let i = 0; i < 9; i++) {
      const out = await guide(page).evaluate((dialog) =>
        [dialog, ...dialog.querySelectorAll('.guide-spot, .guide-title, .guide-text, .guide-item, .guide-next')]
          .filter((e) => { const r = e.getBoundingClientRect(); return r.left < -0.5 || r.right > window.innerWidth + 0.5; })
          .map((e) => `${e.className}: ${e.textContent?.slice(0, 40)}`),
      );
      expect(out).toEqual([]);
      const next = (await guide(page).locator('.guide-next').boundingBox())!;
      expect(next.y + next.height).toBeLessThanOrEqual(height);
      await guide(page).locator('.guide-next').click();
    }
    await expect(guide(page)).toHaveCount(0);
  });
}

test('underlined fiber terms open a crew explanation popover and Escape dismisses only the popover', async ({ page }) => {
  await open(page, '/?seed=11&guide=1');
  await expect(guide(page)).toBeVisible();
  const term = guide(page).locator('.field-term[data-term="co"]').first();
  await expect(term).toBeVisible();
  await term.click();
  const pop = page.locator('.term-popover');
  await expect(pop).toBeVisible();
  await expect(pop).toContainText('CO (Central Office)');
  await expect(pop).toContainText('Juno');
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(guide(page)).toBeVisible();
});

