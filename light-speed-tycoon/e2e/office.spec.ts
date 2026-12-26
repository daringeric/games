// The central-office window in the real app: every way in (the top bar, the
// CO on the map, a cabinet's card), line cards and cabinet upgrades bought from
// it, Locate, and that it holds still while the days go by.

import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { INTERNET_OFFERS, OLT_PORTS_PER_CARD, SPLITTER_COST, SPLIT_RATIO } from '../src/sim/balance';
import { nodeOnScreen, open, watchErrors } from './helpers';

// Headless Chromium draws WebGL in software, so each map redraw is slow here.
test.setTimeout(90_000);

const network = (page: Page) =>
  page.evaluate(() => {
    const s = window.__lst!.getState();
    return { cash: s.finance.cash, cards: s.network.olt.cards, ponPorts: s.network.olt.ponPorts, cabinets: s.network.cabinets.map((c) => ({ id: c.id, node: c.node, splitters: c.splitters })) };
  });

const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Place this many cabinets, on corners well apart, and return their ids. */
const placeCabinets = (page: Page, count: number) =>
  page.evaluate((wanted) => {
    const lst = window.__lst!;
    const { city } = lst.getState();
    const co = city.nodes[city.coNode]!;
    const taken = [co];
    const near = [...city.nodes].sort((a, b) => Math.hypot(a.x - co.x, a.y - co.y) - Math.hypot(b.x - co.x, b.y - co.y));
    for (const node of near) {
      if (taken.length > wanted) break;
      if (taken.some((t) => Math.hypot(t.x - node.x, t.y - node.y) < 5)) continue;
      if (lst.dispatch({ type: 'placeCabinet', node: node.id }).ok) taken.push(node);
    }
    return lst.getState().network.cabinets.map((c) => c.id);
  }, count);

async function start(page: Page): Promise<string[]> {
  const errors = watchErrors(page);
  await open(page, '/?seed=12345');
  await page.getByRole('button', { name: 'Hide steps' }).click();
  return errors;
}

test('the CO button in the top bar opens the central office in the middle of the screen, and a line card is one click', async ({ page }) => {
  const errors = await start(page);
  await page.getByTestId('hud-office').click();
  const office = page.getByTestId('office');
  await expect(office).toBeVisible();
  await expect(office).toHaveAccessibleName('Central office');
  const box = (await office.boundingBox())!;
  const view = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - view.width / 2)).toBeLessThanOrEqual(2);
  await expect(office).toContainText('No cabinets yet');

  // Its ports as dots: every one free, and a row more that the next line card would add.
  const before = await network(page);
  await expect(office.getByTestId('office-ports')).toHaveText(`0/${before.ponPorts}`);
  const dots = office.getByRole('img', { name: `0 of ${before.ponPorts} ports in use at the CO` });
  await expect(dots.locator('i')).toHaveCount(before.ponPorts + OLT_PORTS_PER_CARD);
  await expect(dots.locator('i.new')).toHaveCount(OLT_PORTS_PER_CARD);
  await expect(office.getByTestId('office-cash-after')).toContainText('cash left after this');
  await office.getByRole('button', { name: /Add line card/ }).click();
  await expect.poll(async () => (await network(page)).ponPorts).toBe(before.ponPorts + OLT_PORTS_PER_CARD);
  await expect(office.getByTestId('office-ports')).toHaveText(`0/${before.ponPorts + OLT_PORTS_PER_CARD}`);

  // Esc closes it; so does the close button. The ports figure and the CO on the map open it too.
  await page.keyboard.press('Escape');
  await expect(office).toBeHidden();
  await page.getByTestId('hud-pon').click();
  await expect(office).toBeVisible();
  await office.getByRole('button', { name: 'Close' }).click();
  await expect(office).toBeHidden();
  const p = await nodeOnScreen(page, await page.evaluate(() => window.__lst!.getState().city.coNode));
  await page.keyboard.press('i');
  await page.mouse.click(p.x, p.y);
  await expect(office).toBeVisible();
  expect(errors).toEqual([]);
});

test('every cabinet is upgraded and found on the map from the one window', async ({ page }) => {
  const errors = await start(page);
  const ids = await placeCabinets(page, 3);
  expect(ids).toHaveLength(3);
  await page.getByTestId('hud-office').click();
  const office = page.getByTestId('office');
  const rows = office.locator('.office-cabinet');
  await expect(rows).toHaveCount(3);
  // The plan shows where each one stands, by its letter in the list.
  await expect(office.locator('.office-plan .plan-dot text')).toHaveText(['C', 'B', 'A']);
  await expect(rows.locator('.office-letter')).toHaveText(['A', 'B', 'C']);

  // Upgrade two of them without leaving the window; the list keeps its order.
  const names = await rows.locator('h4').allTextContents();
  const before = await network(page);
  await rows.nth(1).getByRole('button', { name: `Upgrade ${names[1]}` }).click();
  await rows.nth(2).getByRole('button', { name: `Upgrade ${names[2]}` }).click();
  await expect.poll(async () => (await network(page)).cash).toBe(before.cash - 2 * SPLITTER_COST);
  const upgraded = await rows.nth(1).getAttribute('data-cabinet');
  const was = before.cabinets.find((c) => String(c.id) === upgraded)!.splitters;
  expect((await network(page)).cabinets.find((c) => String(c.id) === upgraded)!.splitters).toBe(was + 1);
  await expect(rows.nth(1).getByRole('img', { name: new RegExp(`^${was + 1} of \\d+ splitters$`) })).toBeVisible();
  await expect(rows.locator('h4')).toHaveText(names);
  await expect(office).toBeVisible();

  // A dot on the plan marks its row, and pointing at a row marks its dot.
  await office.locator('.plan-dot').first().click();
  await expect(rows.nth(2)).toHaveClass(/is-picked/);
  await rows.nth(0).hover();
  await expect(office.locator('.plan-dot').last()).toHaveClass(/is-marked/);

  // Locate: the window makes way for the map, with the cabinet's card on it.
  await rows.nth(2).getByRole('button', { name: `Locate ${names[2]}` }).click();
  await expect(office).toBeHidden();
  const card = page.getByTestId('located-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('located-title')).toHaveText(names[2]!);
  await expect(card.getByTestId('located-status')).toContainText(`/${(was + 1) * SPLIT_RATIO} customers`);
  await card.getByTestId('located-upgrade').click();
  await expect(card.getByTestId('located-status')).toContainText(`/${(was + 2) * SPLIT_RATIO} customers`);

  // Back to all of them, at this one; Esc puts the window away, and a second Locate's card too.
  await card.getByTestId('located-all').click();
  await expect(office).toBeVisible();
  await expect(card).toBeHidden();
  await expect(office.locator('.office-cabinet.is-picked h4')).toHaveText(names[2]!);
  await rows.nth(0).getByRole('button', { name: `Locate ${names[0]}` }).click();
  await expect(card.getByTestId('located-title')).toHaveText(names[0]!);
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  expect(errors).toEqual([]);
});

test('a click on a cabinet on the map opens its card there', async ({ page }) => {
  const errors = await start(page);
  await placeCabinets(page, 1);
  const [cabinet] = (await network(page)).cabinets;
  const p = await nodeOnScreen(page, cabinet!.node);
  await page.keyboard.press('i');
  await page.mouse.click(p.x, p.y);
  const card = page.getByTestId('located-card');
  await expect(card).toBeVisible();
  // A building tool puts it away.
  await page.keyboard.press('a');
  await expect(card).toBeHidden();
  expect(errors).toEqual([]);
});

test('a circuit is ordered from the window, arrives on its day, and can be given up', async ({ page }) => {
  const errors = await start(page);
  const net = () => page.evaluate(() => window.__lst!.getState().internet.circuits.map((c) => c.offer));
  await page.getByTestId('hud-office').click();
  const section = page.getByTestId('office-net');
  await expect(section.getByTestId('net-use')).toHaveText('0 / 1 Gbps');
  await expect(section.getByRole('listitem')).toHaveText(['1 Gbpscame with your CO']);
  const [small] = INTERNET_OFFERS;
  const order = section.getByTestId(`net-order-${small!.id}`);
  await expect(order).toContainText(small!.provider);
  const { cash } = await network(page);
  await order.click();
  await expect.poll(net).toEqual([small!.id]);
  expect((await network(page)).cash).toBe(cash - small!.setup);
  await expect(order).toBeFocused();
  await expect(section.getByRole('listitem')).toContainText(['came with your CO', `arrives in ${small!.days} days`]);
  await expect(section.getByRole('button', { name: `Cancel the 1 Gbps circuit from ${small!.provider}` })).toBeVisible();

  await page.evaluate((days) => window.__lst!.tick(days), small!.days);
  await expect(section.getByTestId('net-use')).toHaveText('0 / 2 Gbps');
  await expect(section.getByRole('listitem')).toContainText(['came with your CO', small!.provider]);

  // Giving it up asks first, says what it saves, and keeping it keeps it.
  const giveUp = section.getByRole('button', { name: `Give up the 1 Gbps circuit from ${small!.provider}` });
  await giveUp.click();
  await expect(page.getByText('Give up this 1 Gbps circuit?')).toBeVisible();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await net()).toEqual([small!.id]);
  await giveUp.click();
  await page.getByRole('button', { name: 'Give it up' }).click();
  await expect.poll(net).toEqual([]);
  await expect(section.getByTestId('net-use')).toHaveText('0 / 1 Gbps');
  await expect(section.locator('button:focus')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a town about to fill its circuit says so in the top bar, and a press there and one on the order fix it', async ({ page }) => {
  const errors = watchErrors(page);
  // A town saved before there were circuits: it comes with one that fits, and here gives that up.
  const save = readFileSync(new URL('../src/sim/testing/v4-town.save.json', import.meta.url), 'utf8');
  await page.addInitScript((text) => {
    localStorage.setItem('lst:autosave', text);
    localStorage.setItem('lst:guide', '1');
  }, save);
  await open(page, '/');
  const chip = page.getByTestId('hud-net');
  await expect(chip).toBeHidden();
  await page.evaluate(() => {
    const lst = window.__lst!;
    for (const c of lst.getState().internet.circuits) lst.dispatch({ type: 'cancelCircuit', circuit: c.id });
  });
  await expect(chip).toContainText('internet used');
  await chip.click();
  const office = page.getByTestId('office');
  await expect(office).toBeVisible();
  const needed = office.locator('.net-order.is-needed');
  await expect(needed).toHaveCount(1);
  await needed.click();
  await expect(needed).toHaveCount(0);
  await expect(office.getByTestId('net-circuits')).toContainText('arrives in');
  expect(errors).toEqual([]);
});

test('the window keeps focus, presses and its scroll while the days go by', async ({ page }) => {
  const errors = await start(page);
  expect(await placeCabinets(page, 12)).toHaveLength(12);
  await page.getByTestId('hud-office').click();
  const office = page.getByTestId('office');
  const cards = async () => (await network(page)).cards;
  const day = () => page.evaluate(() => window.__lst!.getState().day);

  // Keyboard: focus the button, let days pass with the clock running, then press Enter.
  const button = office.getByTestId('office-add-card');
  await button.focus();
  const startDay = await day();
  await page.evaluate(() => window.__lst!.setSpeed(1));
  await expect.poll(day, { timeout: 15_000 }).toBeGreaterThanOrEqual(startDay + 2);
  await page.evaluate(() => window.__lst!.setSpeed(0));
  await expect(button).toBeFocused();
  const before = await cards();
  await page.keyboard.press('Enter');
  await expect.poll(cards).toBe(before + 1);
  await expect(button).toBeFocused();

  // Mouse: a press and release that straddle a new day still click.
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.evaluate(() => window.__lst!.tick(1));
  await frames(page);
  await page.mouse.up();
  await expect.poll(cards).toBe(before + 2);

  // The list keeps its scroll position as days go by.
  const body = office.locator('.sheet-body');
  await body.evaluate((e) => (e.scrollTop = 160));
  const scrolled = await body.evaluate((e) => e.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  await page.evaluate(() => window.__lst!.tick(1));
  await frames(page);
  expect(await body.evaluate((e) => e.scrollTop)).toBe(scrolled);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the tap that opens the central office never presses the button it lands on', async ({ page }) => {
    const errors = await start(page);
    const p = await nodeOnScreen(page, await page.evaluate(() => window.__lst!.getState().city.coNode));
    const office = page.getByTestId('office');
    const button = office.getByTestId('office-add-card');
    // Test-only: hold the button where the CO is, so the finger that opens the window is over it.
    await page.addStyleTag({ content: `[data-testid="office-add-card"] { position: fixed !important; z-index: 99; left: ${p.x - 60}px; top: ${p.y - 30}px; width: 120px !important; }` });
    const cards = async () => (await network(page)).cards;
    const before = await cards();
    await page.touchscreen.tap(p.x, p.y);
    await expect(office).toBeVisible();
    await page.evaluate(() => new Promise((r) => setTimeout(r, 400)));
    await expect(office).toBeVisible();
    expect(await cards()).toBe(before);
    // The next tap, begun on it, does buy the card.
    await button.tap();
    await expect.poll(cards).toBe(before + 1);
    expect(errors).toEqual([]);
  });

  test('fits: nothing runs off the side, in the top bar or the window', async ({ page }) => {
    const errors = await start(page);
    await placeCabinets(page, 2);
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 });
      const hud = (await page.locator('.hud').boundingBox())!;
      for (const b of await page.locator('.hud-action').all()) {
        const box = (await b.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual(hud.x + hud.width);
      }
      await page.getByTestId('hud-office').tap();
      const body = page.getByTestId('office').locator('.sheet-body');
      expect(await body.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
      await page.getByRole('button', { name: /^Locate/ }).first().tap();
      const card = (await page.getByTestId('located-card').boundingBox())!;
      expect(card.x + card.width).toBeLessThanOrEqual(width);
      await page.getByTestId('located-card').getByRole('button', { name: /^Close/ }).tap();
    }
    expect(errors).toEqual([]);
  });
});
