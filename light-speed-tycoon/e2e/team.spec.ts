// The switch of those with day-to-day work: hands-on the player does it and
// they speak up; on auto they do it themselves, quietly, and the card says what
// they did. The decisions stay the player's. And far fewer pills.

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

const WHO = ['engineer', 'care', 'crew', 'accountant'] as const;
/** Theirs is the player's business, whatever happens. */
const NO_SWITCH = { banker: 'Sterling', investor: 'Preston', rival: 'Rex' } as const;

const card = (page: Page) => page.getByTestId('say-card');
const face = (page: Page, who: string) => page.locator(`.tray [data-say="${who}"]`);
const track = (page: Page, name: 'Auto' | 'Hands-on') => page.locator('[data-testid="track"]:visible').getByRole('radio', { name, exact: true });

for (const [name, viewport] of [['a computer', { width: 1280, height: 800 }], ['a phone', { width: 390, height: 844 }], ['an open iPhone Duo', { width: 951, height: 643 }]] as const) {
  test(`the four with day-to-day work can be put on auto and back on ${name}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(viewport);
    await open(page, '/?seed=11');
    for (const who of WHO) {
      if (await face(page, who).isVisible()) await face(page, who).click();
      else {
        // Phones: the others stand behind the team's face, and on the card.
        if (!(await card(page).isVisible())) await page.getByTestId('team-button').click();
        const other = card(page).getByRole('button', { name: new RegExp(`^Ask ${({ care: 'Belle', crew: 'Gus', accountant: 'Penny', engineer: 'Juno' })[who]}`) });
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
    for (const [who, called] of Object.entries(NO_SWITCH)) {
      const other = card(page).getByRole('button', { name: new RegExp(`^Ask ${called}`) });
      if (await face(page, who).isVisible()) await face(page, who).click();
      else await other.click();
      await expect(card(page)).toHaveAccessibleName(new RegExp(`^${called}, `));
      await expect(page.locator('[data-testid="track"]:visible')).toHaveCount(0);
    }
    const tracks = await page.evaluate(() => ({ ...window.__lst!.getState().team.tracks, care: window.__lst!.getState().marketing.orders.runs }));
    expect(tracks).toMatchObject({ engineer: 'auto', crew: 'auto', accountant: 'auto', care: false });
    expect(errors).toEqual([]);
  });
}

test('Juno on auto upgrades the cabinets and leaves the building and the CO to the player', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  await open(page, '/?seed=99&speed=0');
  await page.evaluate(() => window.__lst!.dispatch({ type: 'setTrack', who: 'engineer', track: 'auto' }));
  // Where to build is still the player's: the first steps and his ideas stay.
  await expect(page.getByTestId('next-step')).toBeVisible();
  await expect(face(page, 'engineer')).toHaveAccessibleName('Juno, engineer, on auto: Where to build next');
  await page.getByTestId('ideas-button').click();
  await page.getByTestId('ideas-build').click();
  const plant = () => page.evaluate(() => {
    const { network, internet } = window.__lst!.getState();
    return { cabinets: network.cabinets.length, spans: network.spans.length, cards: network.olt.cards, circuits: internet.circuits.length };
  });
  const before = await plant();
  await page.evaluate(() => {
    const lst = window.__lst!;
    lst.tick(120);
    // Few ports, and nobody to add them but Juno (test-only state).
    const state = lst.getState();
    for (const box of state.network.cabinets) box.splitters = 1;
    state.network.version++;
    state.finance.cash = 900_000;
    lst.tick(420);
  });
  expect(await plant()).toEqual(before);
  await expect(page.locator('.tray [data-alert="cabinetFull"]')).toHaveCount(0);
  await face(page, 'engineer').click();
  const lately = page.locator('.track-lately:visible');
  await expect(lately).toContainText('Done lately');
  await expect(lately).toContainText(/Cabinet upgraded, \$/);
  expect(errors).toEqual([]);
});

for (const [name, viewport] of [['a computer', { width: 1280, height: 800 }], ['a phone', { width: 390, height: 844 }], ['an open iPhone Duo', { width: 951, height: 643 }]] as const) {
  test(`a cable deal is on Penny’s card, with what the offer costs and keeps, on ${name}`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(viewport);
    await open(page, '/?seed=99&speed=0');
    await page.getByTestId('ideas-button').click();
    await page.getByTestId('ideas-build').click();
    await page.evaluate(() => {
      const lst = window.__lst!;
      lst.tick(200);
      const state = lst.getState();
      const { cabinet } = state.sales.accounts[0]!;
      state.sales.incumbentPromos = [{ cabinet, price: 45, startDay: state.day, endDay: state.day + 200, quietUntil: state.day + 600, triggerTakePct: 30, answered: false, answeredWithPromo: false }];
      lst.dispatch({ type: 'snoozeAdvice', key: 'test' });
    });
    await page.locator('.tray [data-alert="cableDeal"]').click();
    await expect(card(page)).toHaveAccessibleName(/^Penny, /);
    const deals = page.getByTestId('cable-deals');
    await expect(deals).toContainText(/Cable deal near .+Cable charges \$45 a month instead of \$\d+ until /);
    await expect(deals).toContainText(/A retention offer gives them \d+% off until then\. It costs about \$/);
    const send = deals.getByRole('button', { name: /^Send \d+% off$/ });
    await send.click();
    await expect(send).toHaveCount(0);
    await expect(deals).toContainText('Retention offer sent: your customers there pay');
    expect(await page.evaluate(() => window.__lst!.getState().sales.incumbentPromos[0]!.answered)).toBe(true);
    await expect(page.locator('.tray [data-alert="cableDeal"]')).toHaveCount(0);
    const box = (await card(page).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(errors).toEqual([]);
  });
}

test('a month that closes quietly puts nothing over the map', async ({ page }) => {
  await open(page, '/?seed=11&speed=0');
  await page.evaluate(() => window.__lst!.tick(62));
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('on a sideways phone the team card stays on screen, with everybody in reach', async ({ page }) => {
  const viewport = { width: 844, height: 390 };
  await page.setViewportSize(viewport);
  await open(page, '/?seed=11&speed=0');
  await page.getByTestId('team-button').click();
  const box = (await card(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  // The faces come first, so nobody has to scroll to find them.
  for (const button of await card(page).getByRole('button', { name: /^Ask / }).all()) await expect(button).toBeInViewport({ ratio: 1 });
  await card(page).getByRole('button', { name: /^Ask Preston/ }).click();
  await expect(card(page)).toHaveAccessibleName(/^Preston, /);
});
