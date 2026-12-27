// Selling the company: the goal in Milestones, the offer that stops the clock,
// a no that keeps the game going and a yes that wins it; and the investor:
// their part of the sale, and their money to grow with instead.
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { open, watchErrors } from './helpers';

// Headless Chromium draws WebGL in software, so each map redraw is slow here.
test.setTimeout(90_000);

let errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors = watchErrors(page);
  await open(page, '/?seed=12345');
});
test.afterEach(() => expect(errors).toEqual([]));

/** Put an offer on the table, as the month close would. */
const offer = (page: Page) =>
  page.evaluate(() => {
    const lst = window.__lst!;
    const state = lst.getState();
    state.buyout.offer = { day: state.day, untilDay: state.day + 92, price: 900_000, earnings: 90_000, years: 10, built: 0 };
    // Any command makes the page look again.
    lst.dispatch({ type: 'cancelCircuit', circuit: 0 });
  });

test('the goal is at the top of Milestones, with its three steps', async ({ page }) => {
  await page.getByRole('button', { name: /Milestones/ }).click();
  const goal = page.getByRole('region', { name: 'The goal: sell your company' });
  await expect(goal.locator('[data-goal]')).toHaveCount(3);
  await expect(goal).toContainText('Light the town');
  await expect(goal).toContainText('0% of 80%');
  await expect(goal.getByRole('button', { name: 'See the offer' })).toHaveCount(0);
  // And who owns it: the money it started with is an investor's.
  await expect(goal.getByTestId('owners')).toContainText('Investor 50%');
  await expect(goal.getByTestId('owners')).toContainText('Preston put in $750,000, expecting 8% a year at the exit.');
  // Nothing built or earned yet: nothing to count.
  await expect(goal.getByTestId('worth')).toHaveCount(0);
  // Raising more waits until the company is worth something.
  await expect(goal.getByTestId('owners')).not.toContainText('Raise money');
});

test('an offer waits under the top bar, stops the clock, and a no keeps the game going', async ({ page }) => {
  await offer(page);
  await page.evaluate(() => window.__lst!.setSpeed(1));
  await page.getByRole('button', { name: /^Offer: \$900,000/ }).click();
  const sheet = page.getByRole('dialog', { name: 'An offer for your company' });
  await expect(sheet).toContainText('$900,000');
  await expect(sheet).toContainText('You walk away with');
  await expect(sheet.getByTestId('buyout-market')).toContainText('Normal');
  const day = await page.evaluate(() => window.__lst!.getState().day);
  await page.waitForTimeout(1300);
  expect(await page.evaluate(() => window.__lst!.getState().day)).toBe(day);
  await sheet.getByRole('button', { name: 'No, keep building' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Offer:/ })).toHaveCount(0);
  expect(await page.evaluate(() => window.__lst!.getState().buyout.declined)).toBe(1);
  // The clock picks up where it was.
  await expect.poll(() => page.evaluate(() => window.__lst!.getState().day)).toBeGreaterThan(day);
});

test('selling asks once more, then ends the game as a win that survives a reload', async ({ page }) => {
  await offer(page);
  await page.getByRole('button', { name: /Milestones/ }).click();
  await page.getByRole('button', { name: 'See the offer' }).click();
  const sheet = page.getByRole('dialog', { name: 'An offer for your company' });
  await sheet.getByRole('button', { name: 'Sell the company' }).click();
  await page.getByRole('button', { name: 'Not yet' }).click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Sell the company' }).click();
  await page.getByRole('button', { name: 'Sell and finish' }).click();
  const won = page.getByRole('dialog', { name: 'You sold the company!' });
  // $900,000 and the $750,000 in the bank, half each.
  await expect(won.locator('.sale-sum')).toContainText('Investor’s 50%-$825,000');
  await expect(won.locator('.sale-sum .is-total')).toContainText('$825,000');
  await expect(won.getByRole('button', { name: 'Start a new game' })).toBeVisible();
  expect(await page.evaluate(() => window.__lst!.getState().gameOver!.reason)).toBe('sold');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'You sold the company!' })).toBeVisible();
});

test('a sale can be shared: the words, a picture of the town, and links to post it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  // The device's own share menu, which headless Chromium lacks: note what it is handed.
  await page.addInitScript(() => {
    const w = window as unknown as { shared: unknown[] };
    w.shared = [];
    navigator.canShare = () => true;
    navigator.share = async (data?: ShareData) => {
      w.shared.push({ text: data?.text, files: (data?.files ?? []).map((f) => [f.name, f.type, f.size > 50_000]) });
    };
  });
  await page.reload();
  await page.waitForFunction(() => window.__lst !== undefined);
  await offer(page);
  await page.getByRole('button', { name: /^Offer: \$900,000/ }).click();
  await page.getByRole('button', { name: 'Sell the company' }).click();
  await page.getByRole('button', { name: 'Sell and finish' }).click();
  await page.getByRole('button', { name: 'Share your sale' }).click();
  const sheet = page.getByRole('dialog', { name: 'Share your sale' });
  const words = /^I just sold my company in Light Speed Tycoon for \$900,000! .*Can you beat it\? games-five-mu\.vercel\.app$/;
  await expect(sheet.getByTestId('share-words')).toHaveText(words);

  // The picture is there, square, and not one flat color.
  const picture = sheet.getByRole('img', { name: /sold for \$900,000/ });
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight])).toEqual([1080, 1080]);
  const colors = await picture.evaluate((img: HTMLImageElement) => {
    const c = Object.assign(document.createElement('canvas'), { width: 60, height: 60 }).getContext('2d')!;
    c.drawImage(img, 0, 100, 1080, 250, 0, 0, 60, 60);
    const { data } = c.getImageData(0, 0, 60, 60);
    return new Set(Array.from({ length: 3600 }, (_, i) => `${data[i * 4]! >> 4},${data[i * 4 + 1]! >> 4},${data[i * 4 + 2]! >> 4}`)).size;
  });
  expect(colors).toBeGreaterThan(8);

  await sheet.getByRole('button', { name: 'Share', exact: true }).click();
  const shared = await page.evaluate(() => (window as unknown as { shared: { text: string; files: unknown[] }[] }).shared);
  expect(shared).toEqual([{ text: expect.stringMatching(/for \$900,000!.* https:\/\/games-five-mu\.vercel\.app\/$/), files: [['light-speed-tycoon-sold.jpg', 'image/jpeg', true]] }]);
  await sheet.getByRole('button', { name: 'Copy text' }).click();
  await expect(sheet.getByRole('status')).toHaveText('Text copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shared[0]!.text);
  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'Save picture' }).click();
  expect((await download).suggestedFilename()).toBe('light-speed-tycoon-sold.jpg');
  for (const site of await sheet.locator('.share-site').all()) await expect(site).toHaveAttribute('target', '_blank');

  // Closing it goes back to the ending, and the map is its own size again.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'You sold the company!' })).toBeVisible();
  expect(await page.locator('#app canvas').first().evaluate((c: HTMLCanvasElement) => c.width / c.height - c.clientWidth / c.clientHeight)).toBeCloseTo(0, 1);
});

for (const [name, viewport] of [['a computer', { width: 1280, height: 800 }], ['a phone', { width: 390, height: 844 }], ['an open iPhone Duo', { width: 951, height: 643 }], ['an iPhone Duo upright', { width: 669, height: 900 }]] as const) {
  test(`an investor can put in more instead, on ${name}: a bigger part of the company, and money to open a town`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // A whole town in miniature: the streets around the CO, lit, no others built yet, and a business that pays for itself.
    const lit = await page.evaluate(() => {
      const lst = window.__lst!;
      const { city } = lst.getState();
      const near = city.segments.filter((s) => s.a === city.coNode || s.b === city.coNode).map((s) => s.id);
      lst.dispatch({ type: 'placeCabinet', node: city.coNode });
      lst.dispatch({ type: 'layCable', segments: near, method: 'underground' });
      lst.tick(125);
      const state = lst.getState();
      for (const parcel of state.city.parcels) if (!near.includes(parcel.segment)) parcel.appearsDay = 100_000;
      for (const report of state.finance.reports) {
        report.totals = { ...report.totals, revenue: 60_000 };
        report.net += 60_000;
      }
      state.finance.cash = 750_000;
      return state.network.spans.filter((s) => s.liveDay !== null).length;
    });
    expect(lit).toBeGreaterThan(0);
    await offer(page);
    // Preston says so too, and the card hangs from Preston's own face, also once it has been read.
    const preston = page.locator('.tray [data-say=investor]');
    await expect(preston).toContainText('Ready to double down?');
    await preston.click();
    const said = page.getByRole('dialog', { name: /^Preston, / });
    await expect(said).toContainText('I’ll put up to');
    const [face, card] = [(await preston.boundingBox())!, (await said.boundingBox())!];
    expect(face.x).toBeGreaterThanOrEqual(card.x - 30);
    expect(face.x).toBeLessThan(card.x + card.width);
    await expect(preston).toContainText('Ready to double down?');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Offer: \$900,000/ }).click();
    // The clock was running before the offer, and must stay stopped for as long as the terms are open.
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__lst!.setSpeed(4));
    await page.getByRole('button', { name: /^Offer: \$900,000/ }).click();
    const today = () => page.evaluate(() => window.__lst!.getState().day);
    await page.getByTestId('offer-raise').click();
    const terms = page.getByRole('dialog', { name: 'Open another town' });
    await expect(terms).toBeVisible();
    const day = await today();
    await page.waitForTimeout(1_000);
    expect(await today()).toBe(day);
    await expect(terms.getByRole('radio', { name: /^Preston, your investor/ })).toBeChecked();
    await expect(terms).toContainText('This turns down Summit Fiber’s offer of $900,000.');
    await expect(terms.getByTestId('grow-after')).toContainText(/You \d+%Investor \d+%/);
    const slider = terms.getByTestId('grow-slider');
    await slider.focus();
    await page.keyboard.press('Home');
    await expect(terms.getByTestId('grow-amount')).toHaveText('$200,000');
    await expect(terms.getByTestId('grow-rates').locator('[aria-current]')).toContainText('8% a year');
    // The top rate is for half of what the company is worth.
    await page.keyboard.press('End');
    await expect(terms.getByTestId('grow-rates').locator('[aria-current]')).toHaveText(/^10% a yearUp to (49|50)%\$[\d,]+$/);
    await page.keyboard.press('Home');
    await terms.getByRole('button', { name: 'Take more' }).click();
    // The other ways cost no part of the company.
    await terms.getByRole('radio', { name: /^Your own cash/ }).check();
    await expect(terms.getByTestId('grow-after')).toHaveCount(0);
    await terms.getByRole('radio', { name: /^Preston, your investor/ }).check();
    // A refusal is said in the window, over its buttons, not behind it.
    const addNet = (more: number) => page.evaluate((d) => { for (const r of window.__lst!.getState().finance.reports) r.net += d; }, more);
    await addNet(-10_000_000);
    await terms.getByRole('button', { name: 'Take $250,000 and open' }).click();
    await expect(terms.getByTestId('grow-said')).toContainText('Earn more than you spend');
    await expect(terms.getByTestId('grow-said')).toBeInViewport({ ratio: 1 });
    await addNet(10_000_000);
    await terms.getByRole('button', { name: 'Take $250,000 and open' }).click();
    await expect(terms).toHaveCount(0);
    const after = await page.evaluate(() => {
      const { investor, buyout, finance, town } = window.__lst!.getState();
      return { rounds: investor.rounds.length, amount: investor.rounds.at(-1)!.amount, owns: investor.rounds.at(-1)!.ownsBps, offer: buyout.offer, cash: finance.cash, town };
    });
    expect(after).toMatchObject({ rounds: 2, amount: 250_000, offer: null, cash: 900_000, town: 1 });
    expect(after.owns).toBeGreaterThan(5_000);
  });
}

test('Preston says what it still takes, and Milestones only offers terms that are there', async ({ page }) => {
  // One lit street in a town that is mostly dark, with money coming in.
  await page.evaluate(() => {
    const lst = window.__lst!;
    const { city } = lst.getState();
    const near = city.segments.filter((s) => s.a === city.coNode || s.b === city.coNode).map((s) => s.id);
    lst.dispatch({ type: 'placeCabinet', node: city.coNode });
    lst.dispatch({ type: 'layCable', segments: near, method: 'underground' });
    lst.tick(125);
    const state = lst.getState();
    for (const report of state.finance.reports) {
      report.totals = { ...report.totals, revenue: 60_000 };
      report.net += 60_000;
    }
    state.finance.cash = 750_000;
    lst.dispatch({ type: 'cancelCircuit', circuit: 0 });
  });
  await page.getByTestId('hud-towns').click();
  await page.getByTestId('town-go-1').click();
  const grow = page.getByRole('dialog', { name: 'Open another town' });
  const said = grow.getByTestId('grow-said');
  await expect(said).toBeHidden();
  // A real click where the card is: its own button is off, which Playwright would wait out.
  await grow.locator('[data-way=investor]').click({ force: true });
  await expect(said).toContainText('just finish lighting 60% of this town first.');
  await expect(said).toBeInViewport({ ratio: 1 });
  await grow.locator('[data-way=loan]').click();
  await expect(said).toBeHidden();
  await grow.getByRole('button', { name: 'Not yet' }).click();

  await page.getByRole('button', { name: /Milestones/ }).click();
  const owners = page.getByTestId('owners');
  await expect(owners).toContainText('Light 60% of the town first.');
  await expect(page.getByTestId('owners-raise')).toHaveCount(0);
  // The rest of the town is not built yet after all: the offer appears in the open window, and goes again.
  const later = (day: number) =>
    page.evaluate((d) => {
      const lst = window.__lst!;
      const { city } = lst.getState();
      const near = new Set(city.segments.filter((s) => s.a === city.coNode || s.b === city.coNode).map((s) => s.id));
      for (const parcel of city.parcels) if (!near.has(parcel.segment)) parcel.appearsDay = d;
      lst.dispatch({ type: 'cancelCircuit', circuit: 0 });
    }, day);
  await later(100_000);
  await expect(page.getByTestId('owners-raise')).toBeVisible();
  await later(0);
  await expect(page.getByTestId('owners-raise')).toHaveCount(0);
  await later(100_000);
  await page.getByTestId('owners-raise').click();
  await expect(grow.getByRole('radio', { name: /^Preston, your investor/ })).toBeChecked();
});
