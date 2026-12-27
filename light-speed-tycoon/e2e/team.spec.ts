// The switch every character has: hands-on the player decides and they speak
// up; on auto they do their part themselves, quietly. And far fewer pills.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

const WHO = ['engineer', 'care', 'crew', 'accountant', 'banker', 'investor', 'rival'] as const;

const card = (page: Page) => page.getByTestId('say-card');
const face = (page: Page, who: string) => page.locator(`.tray [data-say="${who}"]`);
const track = (page: Page, name: 'Auto' | 'Hands-on') => page.locator('[data-testid="track"]:visible').getByRole('radio', { name, exact: true });

for (const [name, viewport] of [['a computer', { width: 1280, height: 800 }], ['a phone', { width: 390, height: 844 }], ['an open iPhone Duo', { width: 951, height: 643 }]] as const) {
  test(`everybody can be put on auto and back on ${name}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(viewport);
    await open(page, '/?seed=11');
    for (const who of WHO) {
      if (await face(page, who).isVisible()) await face(page, who).click();
      else {
        // Phones: the others stand behind the team's face, and on the card.
        if (!(await card(page).isVisible())) await page.getByTestId('team-button').click();
        const other = card(page).getByRole('button', { name: new RegExp(`^Ask ${({ care: 'Belle', crew: 'Gus', accountant: 'Penny', banker: 'Sterling', investor: 'Preston', rival: 'Rex', engineer: 'Juno' })[who]}`) });
        if (await other.isVisible()) await other.click();
      }
      // Belle starts on auto, everybody else hands-on.
      const [now, next] = who === 'care' ? (['Auto', 'Hands-on'] as const) : (['Hands-on', 'Auto'] as const);
      await expect(track(page, now)).toHaveAttribute('aria-checked', 'true');
      await track(page, next).click();
      await expect(track(page, next)).toHaveAttribute('aria-checked', 'true');
      await expect(track(page, next)).toBeFocused();
      const box = await page.locator('[data-testid="track"]:visible').boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
      if (who === 'engineer') await page.keyboard.press('Escape');
    }
    const tracks = await page.evaluate(() => ({ ...window.__lst!.getState().team.tracks, care: window.__lst!.getState().marketing.orders.runs }));
    expect(tracks).toEqual({ engineer: 'auto', crew: 'auto', accountant: 'auto', banker: 'auto', investor: 'auto', rival: 'auto', care: false });
    expect(errors).toEqual([]);
  });
}

test('Juno on auto builds a town while the player watches, without a word about it', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await open(page, '/?seed=99&speed=0');
  await expect(page.getByTestId('next-step')).toBeVisible();
  await page.evaluate(() => window.__lst!.dispatch({ type: 'setTrack', who: 'engineer', track: 'auto' }));
  await expect(page.getByTestId('next-step')).toBeHidden();
  await expect(face(page, 'engineer')).toHaveAccessibleName('Juno, engineer, on auto');
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => window.__lst!.tick(30));
    await expect(page.locator('.tray [data-alert="dark"]')).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.__lst!.getState().network.cabinets.length)).toBeGreaterThan(0);
  // What he did is on his card.
  await face(page, 'engineer').click();
  await expect(page.locator('.track-lately li').first()).toBeVisible();
  await expect(page.locator('.track-lately')).toContainText(/New area, \d+ homes, \$/);
  expect(errors).toEqual([]);
});

test('a month that closes quietly puts nothing over the map', async ({ page }) => {
  await open(page, '/?seed=11&speed=0');
  await page.evaluate(() => window.__lst!.tick(62));
  await expect(page.locator('.toast')).toHaveCount(0);
});
