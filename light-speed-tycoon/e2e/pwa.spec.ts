// The game as an app: playing without a connection, taking over a new version,
// and putting it on the device. Each test serves the build itself, so that the
// connection can go and a new version can come.

import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { expect, test as base } from '@playwright/test';
import type { Page } from '@playwright/test';
import { watchErrors } from './helpers';

const TYPES: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

/** The built game on a port of its own. */
class Site {
  /** Which version it serves: the page and the worker say so. */
  version = 'one';
  /** Files it fails to serve. */
  broken = /^$/;
  /** What was asked for since the last look. */
  asked: string[] = [];
  private server: Server | null = null;
  url = '';

  async up(): Promise<void> {
    const server = createServer((req, res) => {
      const path = new URL(req.url!, 'http://site').pathname.slice(1) || 'index.html';
      this.asked.push(path);
      if (this.broken.test(path)) {
        res.writeHead(500).end();
        return;
      }
      readFile(new URL(`../dist/${path}`, import.meta.url)).then(
        (file) => {
          let body: Buffer | string = file;
          if (path === 'index.html') body = file.toString().replace('<head>', `<head><meta name="version" content="${this.version}" />`);
          if (path === 'sw.js') body = file.toString().replace(/^const VERSION = "[^"]*"/, `const VERSION = "${this.version}"`);
          res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
        },
        () => res.writeHead(404).end(),
      );
    });
    await new Promise<void>((done) => server.listen(this.url ? Number(new URL(this.url).port) : 0, 'localhost', done));
    this.url = `http://localhost:${(server.address() as AddressInfo).port}/`;
    this.server = server;
  }

  /** No connection. */
  async down(): Promise<void> {
    const { server } = this;
    this.server = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}

const test = base.extend<{ site: Site }>({
  // eslint-disable-next-line no-empty-pattern
  site: async ({}, use) => {
    const site = new Site();
    await site.up();
    await use(site);
    await site.down();
  },
});
test.use({ serviceWorkers: 'allow' });

const play = async (page: Page, url: string) => {
  await page.goto(url);
  await page.waitForFunction(() => window.__lst !== undefined);
};
const version = (page: Page) => page.evaluate(() => document.querySelector('meta[name="version"]')?.getAttribute('content'));
/** Wait until the game is on the device, and in charge of the page. */
const kept = (page: Page) => page.waitForFunction(() => navigator.serviceWorker.controller !== null);
const menuButton = (page: Page) => page.getByRole('button', { name: 'Menu' });

test('after one visit the game opens and plays without a connection, whatever the address says', async ({ page, site }) => {
  const outside: string[] = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(site.url)) outside.push(r.url()); });
  await play(page, `${site.url}?debug=1&seed=12345`);
  await kept(page);
  const town = await page.evaluate(() => window.__lst!.getState().city.name);
  const errors = watchErrors(page);
  await site.down();
  // Still the first visit: a window whose pictures were not shown yet.
  await page.getByRole('button', { name: 'Marketing' }).click();
  await expect(page.locator('dialog.sheet[open]')).toBeVisible();

  await play(page, `${site.url}?debug=1&seed=12345&graphics=low`);
  expect(await page.evaluate(() => window.__lst!.getState().city.name)).toBe(town);
  // The lettering and the pictures too, also ones not shown before.
  expect(await page.evaluate(() => [document.fonts.check('700 18px Fredoka'), document.fonts.check('700 15px Nunito')])).toEqual([true, true]);
  await page.evaluate(() => window.__lst!.tick(3));
  await page.getByRole('button', { name: 'Pricing' }).click();
  await expect(page.locator('dialog.sheet[open]')).toBeVisible();
  for (const image of await page.locator('dialog.sheet[open] img').all()) await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

test('a new version that comes while playing waits in the menu, and keeps the town', async ({ page, site }) => {
  await play(page, `${site.url}?debug=1&seed=12345`);
  await kept(page);
  await play(page, `${site.url}?debug=1&seed=12345`);
  await page.mouse.click(400, 400);
  await page.evaluate(() => window.__lst!.tick(9));
  const before = await page.evaluate(() => ({ day: window.__lst!.getState().day, cash: window.__lst!.getState().finance.cash }));

  site.version = 'two';
  site.asked = [];
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()));
  await expect(menuButton(page)).toHaveClass(/has-update/);
  // Only what may have changed was fetched again.
  expect(site.asked.filter((path) => path.startsWith('assets/'))).toEqual([]);
  expect(await version(page)).toBe('one');

  await menuButton(page).click();
  // Nothing lies over the menu, not even the note about the new version.
  const covered = await page.locator('.menu .menu-item:not([hidden])').evaluateAll((items) =>
    items.filter((item) => {
      const r = item.getBoundingClientRect();
      return !item.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }).length,
  );
  expect(covered).toBe(0);
  await page.getByRole('menuitem', { name: /^Update/ }).click();
  await expect.poll(() => version(page).catch(() => null)).toBe('two');
  await page.waitForFunction(() => window.__lst !== undefined);
  expect(await page.evaluate(() => ({ day: window.__lst!.getState().day, cash: window.__lst!.getState().finance.cash }))).toEqual(before);
  await expect(menuButton(page)).not.toHaveClass(/has-update/);
  // One copy on the device, not one of every version there ever was.
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['light-speed-tycoon-two']);
});

test('a new version found on opening starts by itself', async ({ page, site }) => {
  await play(page, `${site.url}?debug=1&seed=12345`);
  await kept(page);
  site.version = 'two';
  await page.goto(`${site.url}?debug=1&seed=12345`);
  await expect.poll(() => version(page).catch(() => null)).toBe('two');
  await page.waitForFunction(() => window.__lst !== undefined);
  await site.down();
  await play(page, `${site.url}?debug=1&seed=12345`);
  expect(await version(page)).toBe('two');
});

test('a new version that does not arrive whole is not used', async ({ page, site }) => {
  await play(page, `${site.url}?debug=1&seed=12345`);
  await kept(page);
  site.version = 'two';
  site.broken = /icon-192\.png/;
  await play(page, `${site.url}?debug=1&seed=12345`);
  await expect.poll(() => site.asked.filter((path) => path === 'icon-192.png').length).toBeGreaterThan(1);
  await site.down();
  await play(page, `${site.url}?debug=1&seed=12345`);
  expect(await version(page)).toBe('one');
});

test('where the browser can install it, the menu asks the browser', async ({ page, site }) => {
  await play(page, `${site.url}?debug=1&seed=12345`);
  await menuButton(page).click();
  await expect(page.getByRole('menuitem', { name: /^Install/ })).toHaveCount(0);
  await page.evaluate(() => {
    const offer = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(offer, { prompt: () => { document.body.dataset['asked'] = 'yes'; return Promise.resolve(); } });
    window.dispatchEvent(offer);
    if (!offer.defaultPrevented) throw new Error('the browser would show its own banner');
  });
  await page.getByRole('menuitem', { name: /^Install/ }).click();
  await expect(page.locator('body')).toHaveAttribute('data-asked', 'yes');
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(page.locator('.toast', { hasText: 'Installed' })).toBeVisible();
});

test.describe('on an iPhone', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  });

  test('the menu shows the steps, and the town goes along: exported here, imported on the first screen there', async ({ page, site, browser }) => {
    const errors = watchErrors(page);
    await play(page, `${site.url}?debug=1&seed=12345`);
    await page.evaluate(() => window.__lst!.tick(5));
    const town = await page.evaluate(() => ({ name: window.__lst!.getState().company.name, day: window.__lst!.getState().day }));
    await menuButton(page).tap();
    await page.getByRole('menuitem', { name: /^Install/ }).tap();
    const steps = page.getByRole('dialog', { name: 'Install the game' });
    await expect(steps.getByRole('listitem')).toHaveCount(3);
    for (const button of await steps.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const download = page.waitForEvent('download');
    await steps.getByRole('button', { name: 'Export' }).tap();
    const file = (await (await download).path())!;
    expect(errors).toEqual([]);

    // The Home Screen copy: no saves yet.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'allow' });
    await context.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    const app = await context.newPage();
    await app.goto(`${site.url}?debug=1&start=1`);
    await app.waitForFunction(() => window.__lst !== undefined);
    await expect(app.getByRole('button', { name: 'Import a town', exact: true })).toBeVisible();
    // A file that is no town says so and changes nothing.
    await app.getByLabel('Import a town from a file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await expect(app.getByRole('button', { name: 'Not a saved town' })).toBeVisible();
    await app.getByLabel('Import a town from a file').setInputFiles(file);
    await expect(app.locator('.start-screen')).toHaveCount(0);
    expect(await app.evaluate(() => ({ name: window.__lst!.getState().company.name, day: window.__lst!.getState().day }))).toEqual(town);
    // And there is nothing left to install.
    await menuButton(app).tap();
    await expect(app.getByRole('menuitem', { name: /^Install/ })).toHaveCount(0);
    await context.close();
  });
});
