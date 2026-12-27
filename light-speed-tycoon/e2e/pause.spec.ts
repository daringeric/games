// Time stands still while a window or a card is open, and goes on at the speed
// the player had when it closes (GameSession.windowOpen, main.ts).

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

const day = (page: Page) => page.evaluate(() => window.__lst!.getState().day);
const speed = (page: Page) => page.locator('.speed[aria-pressed="true"]');
const tag = (page: Page) => page.getByTestId('hud-paused');

/** The clock stands: nothing passes in what would be two days at 4x. */
async function expectHeld(page: Page): Promise<void> {
  await expect(speed(page)).toHaveAttribute('data-speed', '0');
  await expect(tag(page)).toBeVisible();
  const at = await day(page);
  await page.waitForTimeout(500);
  expect(await day(page)).toBe(at);
}

async function expectRunning(page: Page, at: '1' | '2' | '4'): Promise<void> {
  await expect(speed(page)).toHaveAttribute('data-speed', at);
  await expect(tag(page)).toBeHidden();
  const from = await day(page);
  await expect.poll(() => day(page)).toBeGreaterThan(from);
}

const WINDOWS = ['Pricing', 'Customers', 'Marketing', 'CO', 'Crews', 'Milestones', 'Bank', 'Towns'];

for (const [name, viewport] of [['a computer', { width: 1280, height: 800 }], ['a phone', { width: 390, height: 844 }], ['an open folding screen', { width: 951, height: 643 }]] as const) {
  test(`every window stops the clock and closing it goes back to 4x, on ${name}`, async ({ page }) => {
    test.setTimeout(60_000);
    const errors = watchErrors(page);
    await page.setViewportSize(viewport);
    await open(page, '/?seed=2027');
    await expect(tag(page)).toBeVisible();
    await page.locator('.speed[data-speed="4"]').click();
    await expectRunning(page, '4');
    for (const label of WINDOWS) {
      await page.getByRole('button', { name: label, exact: true }).click();
      const sheet = page.locator('dialog[open]');
      await expect(sheet).toHaveCount(1);
      await expectHeld(page);
      // Said on the window too where it covers the bar.
      await expect(sheet.locator('.paused-tag')).toBeVisible({ visible: name !== 'an open folding screen' });
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(sheet).toHaveCount(0);
      await expectRunning(page, '4');
    }
    expect(errors).toEqual([]);
  });
}

test('the menu, a question and Juno’s card stop it too; play puts the card away', async ({ page }) => {
  await open(page, '/?seed=2027');
  await page.locator('.speed[data-speed="2"]').click();
  await page.locator('.menu-button').click();
  await expectHeld(page);
  await page.getByRole('menuitem', { name: 'New game' }).click();
  await expect(page.locator('dialog.confirm')).toBeVisible();
  await expectHeld(page);
  await page.keyboard.press('Escape');
  await expectRunning(page, '2');

  const card = page.getByTestId('ideas-card');
  await page.locator('.tray [data-say="engineer"]').click();
  await expect(card).toBeVisible();
  await expectHeld(page);
  await expect(page.locator('.speed.is-next')).toHaveAttribute('data-speed', '2');
  await page.locator('.speed[data-speed="4"]').click();
  await expect(card).toBeHidden();
  await expectRunning(page, '4');

  // So does a speed key.
  await page.locator('.tray [data-say="engineer"]').click();
  await expectHeld(page);
  await page.keyboard.press('2');
  await expect(card).toBeHidden();
  await expectRunning(page, '2');
});

test('a game the player paused stays paused', async ({ page }) => {
  await open(page, '/?seed=2027');
  await page.getByRole('button', { name: 'Bank', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expectHeld(page);
});
