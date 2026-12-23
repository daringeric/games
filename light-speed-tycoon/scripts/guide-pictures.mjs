// The guide's pictures (src/assets/guide/*.webp), photographed in the game
// itself. Run it when the map's look changes:
//
//   npx vite build && npx vite preview --port 4199 &
//   node scripts/guide-pictures.mjs http://localhost:4199 <folder for the pngs>
//   python3 scripts/guide-pictures.py <that folder>
//
// It prints where things landed on each picture (percent from the left and
// the top), for the labels in src/ui/guide.ts.

import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const [base = 'http://localhost:4199', out = '.', ...only] = process.argv.slice(2);
const SEED = 11;
const VIEW = { width: 1200, height: 900 };
// The part of the page kept: twice as wide as high.
const CLIP = { x: 100, y: 200, width: 1000, height: 500 };
const HIDE = '.street-names,.hud,.toolbar,.panel,.tray,.hint-card,.view-controls,.toasts,.watch-card,.float-card,.ideas-card,.cost-legend{opacity:0!important;pointer-events:none!important}';

// CHROMIUM: a browser already on this machine, when Playwright's own is not installed.
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});

async function town(run, name) {
  const page = await (await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 })).newPage();
  page.on('pageerror', (e) => console.log(name, e.message));
  await page.goto(`${base}/?debug=1&gfx=0&seed=${SEED}`);
  await page.waitForFunction(() => window.__lst);
  await page.addStyleTag({ content: HIDE });
  const at = (node) => page.evaluate((id) => { const n = window.__lst.getState().city.nodes[id]; return window.__lst.worldToScreen(n.x, n.y); }, node);
  /** Bring a corner to the middle of the kept part, zoomed in by `steps` of the wheel. */
  const look = async (node, steps, dx = 0, dy = 0) => {
    for (let i = 0; i < steps; i++) {
      const p = await at(node);
      await page.mouse.move(Math.min(1190, Math.max(10, p.x)), Math.min(890, Math.max(10, p.y)));
      await page.mouse.wheel(0, -240);
      await page.waitForTimeout(60);
    }
    const p = await at(node);
    const to = { x: CLIP.x + CLIP.width / 2 + dx, y: CLIP.y + CLIP.height / 2 + dy };
    await page.mouse.move(600, 450);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(600 + to.x - p.x, 450 + to.y - p.y, { steps: 6 });
    await page.mouse.up({ button: 'middle' });
    await page.waitForTimeout(300);
  };
  const spots = await run({ page, at, look });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${name}.png`, clip: CLIP });
  const pct = async (node) => { const p = await at(node); return `${Math.round(((p.x - CLIP.x) / CLIP.width) * 100)},${Math.round(((p.y - CLIP.y) / CLIP.height) * 100)}`; };
  const where = [];
  for (const [label, node] of Object.entries(spots ?? {})) where.push(`${label}=${await pct(node)}`);
  console.log(name, where.join(' '));
  await page.context().close();
}

/** Straight streets out of the CO, busiest first: [{nodes, segments}]. */
const routes = (page) =>
  page.evaluate(() => {
    const { city } = window.__lst.getState();
    const lots = new Map();
    for (const lot of city.parcels) lots.set(lot.segment, (lots.get(lot.segment) ?? 0) + 1);
    const best = [];
    const walk = (node, nodes, segments, score) => {
      if (segments.length === 4) return best.push({ nodes, segments, score });
      for (const s of city.segments) {
        if (segments.includes(s.id)) continue;
        const to = s.a === node ? s.b : s.b === node ? s.a : -1;
        if (to < 0 || nodes.includes(to)) continue;
        walk(to, [...nodes, to], [...segments, s.id], score + (lots.get(s.id) ?? 0));
      }
    };
    walk(city.coNode, [city.coNode], [], 0);
    best.sort((a, b) => b.score - a.score);
    return best.slice(0, 5);
  });

const shots = {
  cable: async ({ page, at, look }) => {
    const [r] = await routes(page);
    await look(r.nodes[1], 5);
    await page.keyboard.press('u');
    const a = await at(r.nodes[0]);
    const b = await at(r.nodes[2]);
    await page.mouse.click(a.x, a.y);
    await page.mouse.move(b.x - 3, b.y);
    await page.mouse.move(b.x, b.y);
    return { co: r.nodes[0], mid: r.nodes[1], end: r.nodes[2] };
  },
  cabinet: async ({ page, at, look }) => {
    const [r] = await routes(page);
    await page.evaluate((segments) => { window.__lst.dispatch({ type: 'layCable', segments, method: 'underground' }); window.__lst.tick(140); }, r.segments);
    await look(r.nodes[2], 4);
    await page.keyboard.press('c');
    const p = await at(r.nodes[2]);
    await page.mouse.move(p.x - 4, p.y);
    await page.mouse.move(p.x, p.y);
    return { co: r.nodes[0], cabinet: r.nodes[2], end: r.nodes[4] };
  },
  crew: async ({ page }) => {
    const [r] = await routes(page);
    await page.evaluate((segments) => {
      const l = window.__lst;
      l.dispatch({ type: 'layCable', segments: segments.slice(1, 3), method: 'underground' });
      for (let i = 0; i < 80 && !l.getState().network.spans.some((x) => x.stage === 'constructing' && x.stageDaysLeft <= 4); i++) l.tick(1);
    }, r.segments);
    // The game's own way there: follow the crew at work.
    await page.waitForFunction(() => !document.querySelector('.chip-building').disabled);
    await page.evaluate(() => document.querySelector('.chip-building').click());
    await page.waitForSelector('.watch-card:not([hidden])', { state: 'attached' });
    await page.waitForTimeout(4000);
    return {};
  },
  homes: async ({ page, look }) => {
    const [r] = await routes(page);
    await page.evaluate(({ route, node }) => {
      const l = window.__lst;
      const s = l.getState();
      s.finance.cash = 5_000_000;
      // Every street within two corners of the cabinet.
      let near = new Set([node]);
      const segments = new Set(route);
      for (let hop = 0; hop < 2; hop++) {
        const more = new Set(near);
        for (const g of s.city.segments) if (near.has(g.a) || near.has(g.b)) { segments.add(g.id); more.add(g.a); more.add(g.b); }
        near = more;
      }
      l.dispatch({ type: 'layCable', segments: [...segments], method: 'underground' });
      l.dispatch({ type: 'placeCabinet', node });
      l.dispatch({ type: 'addSplitter', cabinet: s.network.cabinets[0].id });
      l.dispatch({ type: 'addSplitter', cabinet: s.network.cabinets[0].id });
      l.dispatch({ type: 'setMarketing', perMonth: 4000 });
      l.tick(760);
    }, { route: r.segments, node: r.nodes[2] });
    await look(r.nodes[2], 5, -60, 0);
    // Off the map, so nothing is lit up under the mouse.
    await page.mouse.move(600, 4);
    return { co: r.nodes[0], cabinet: r.nodes[2], end: r.nodes[4] };
  },
  grow: async ({ page, look }) => {
    const [r] = await routes(page);
    await page.evaluate(({ segments, node }) => { const l = window.__lst; l.dispatch({ type: 'layCable', segments, method: 'underground' }); l.dispatch({ type: 'placeCabinet', node }); l.tick(300); }, { segments: r.segments, node: r.nodes[2] });
    await page.evaluate(() => document.querySelector('[data-testid=ideas-button]').click());
    await page.waitForTimeout(1500);
    await page.mouse.move(600, 4);
    return { co: r.nodes[0] };
  },
};
await Promise.all(Object.entries(shots).filter(([k]) => !only.length || only.includes(k)).map(([name, run]) => town(run, name).catch((e) => console.log(name, e.message.split('\n')[0]))));
await browser.close();
