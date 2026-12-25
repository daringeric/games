// The picture that goes with a shared sale: the player's own town from above,
// the team cheering, and what the company sold for. Drawn on a canvas in the
// browser; square, so every site shows all of it.

import type { Insets } from '../render/camera';
import { ART } from './cast';
import { LOGO_HEIGHT, LOGO_SRCSET, LOGO_WIDTH } from './logo';
import { PICTURES } from './pictures';
import type { SaleShare } from './shareSale';

/** A picture of the town in view, `w` by `h`, with the town itself inside `insets`; null when it can't be had. */
export type TownPhoto = (w: number, h: number, insets: Insets) => HTMLCanvasElement | null;

const SIZE = 1080;
const MARGIN = 36;
/** The white card along the bottom, and the logo's strip in it. */
const CARD = { x: MARGIN, y: 566, w: SIZE - 2 * MARGIN, h: SIZE - 566 - MARGIN, r: 54 };
const STRIP = 150;
const GRASS = '#cbe3ab';
const TEAM = ['crew', 'accountant', 'engineer', 'banker', 'care', 'investor'] as const;
/** The poses are drawn on this grid. */
const POSE = { w: 640, h: 520 };

/** An image ready to draw, or null when it won't load: the picture does without it. */
async function load(src: string | undefined): Promise<HTMLImageElement | null> {
  if (!src) return null;
  const image = new Image();
  image.src = src;
  return image.decode().then(() => image, () => null);
}

const svgUrl = (svg: string): string => `data:image/svg+xml,${encodeURIComponent(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))}`;

/** Wait for the game's fonts, but not for long: a fallback is better than no picture. */
async function fontsReady(fonts: string[]): Promise<void> {
  await Promise.race([Promise.all(fonts.map((font) => document.fonts.load(font))).catch(() => null), new Promise((done) => setTimeout(done, 2500))]);
}

export async function drawSale(share: SaleShare, photo: TownPhoto, address: string): Promise<Blob | null> {
  const styles = getComputedStyle(document.documentElement);
  const css = (name: string) => styles.getPropertyValue(name).trim();
  const display = (weight: number, px: number) => `${weight} ${px}px ${css('--font-display')}`;
  const plain = (weight: number, px: number) => `${weight} ${px}px ${css('--font-ui')}`;

  // The map first, within the click: it is drawn between two frames.
  const town = photo(SIZE, SIZE, { top: 60, right: 0, bottom: SIZE - CARD.y + 40, left: 0 });
  const [logo, team, pics] = await Promise.all([
    load(LOGO_SRCSET.split(', ').at(-1)?.split(' ')[0]),
    Promise.all(TEAM.map((who) => load(ART.get(`${who}-delighted`)))),
    Promise.all(share.facts.map((f) => load(svgUrl(PICTURES[f.pic])))),
    fontsReady([display(700, 100), display(600, 40), plain(800, 28)]),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.imageSmoothingQuality = 'high';
  c.fillStyle = css('--hover');
  c.fillRect(0, 0, SIZE, SIZE);
  if (town) {
    c.drawImage(town, 0, 0);
    // The board ends behind the card: let its grass run on beside it.
    const grass = c.createLinearGradient(0, CARD.y - 20, 0, CARD.y + 90);
    grass.addColorStop(0, `${GRASS}00`);
    grass.addColorStop(1, GRASS);
    c.fillStyle = grass;
    c.fillRect(0, CARD.y - 20, SIZE, SIZE - CARD.y + 20);
  }

  const box = (x: number, y: number, w: number, h: number, r: number) => {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  };
  const shadow = (blur: number, down: number, alpha: number) => {
    c.shadowColor = `rgb(35 48 58 / ${alpha})`;
    c.shadowBlur = blur;
    c.shadowOffsetY = down;
  };
  /** Text no wider than `max`: smaller when it has to be. Its middle (or `x` by align) at x, its baseline at y. */
  const text = (words: string, font: (px: number) => string, px: number, max: number, x: number, y: number, color: string, align: CanvasTextAlign = 'center') => {
    c.font = font(px);
    const wide = c.measureText(words).width;
    if (wide > max) c.font = font(Math.floor((px * max) / wide));
    c.textAlign = align;
    c.fillStyle = color;
    c.fillText(words, x, y);
  };
  const ink = css('--text');

  // Whose company: a sign over the town.
  c.font = display(600, 38);
  const name = Math.min(c.measureText(share.company).width, SIZE - 220);
  c.save();
  shadow(18, 6, 0.28);
  c.fillStyle = '#fff';
  box((SIZE - name) / 2 - 36, 32, name + 72, 72, 36);
  c.fill();
  c.restore();
  text(share.company, (px) => display(600, px), 38, SIZE - 220, SIZE / 2, 81, ink);

  // The team stands behind the card.
  const pose = { w: 268, h: (268 * POSE.h) / POSE.w };
  const gap = (CARD.w - 40 - pose.w) / (TEAM.length - 1);
  c.save();
  shadow(14, 4, 0.3);
  team.forEach((art, i) => art && c.drawImage(art, CARD.x + 20 + i * gap, CARD.y - pose.h + 14, pose.w, pose.h));
  c.restore();

  c.save();
  shadow(30, 8, 0.3);
  c.fillStyle = '#fff';
  box(CARD.x, CARD.y, CARD.w, CARD.h, CARD.r);
  c.fill();
  c.restore();

  const mid = SIZE / 2;
  text('I just sold my company for', (px) => display(600, px), 46, CARD.w - 80, mid, CARD.y + 66, ink);
  text(share.price, (px) => display(700, px), 146, CARD.w - 80, mid, CARD.y + 196, css('--success'));

  // What was built: three figures with their pictures, evenly spread.
  const slot = (CARD.w - 60) / share.facts.length;
  share.facts.forEach((fact, i) => {
    c.font = display(600, 36);
    const value = c.measureText(fact.value).width;
    c.font = plain(800, 25);
    const words = Math.min(slot - 74, Math.max(value, c.measureText(fact.cap).width));
    const x = CARD.x + 30 + slot * i + (slot - words - 70) / 2;
    const y = CARD.y + 230;
    const art = pics[i];
    if (art) c.drawImage(art, x, y + 2, 58, 58);
    text(fact.value, (px) => display(600, px), 36, slot - 74, x + 70, y + 29, ink, 'left');
    text(fact.cap, (px) => plain(800, px), 25, slot - 74, x + 70, y + 59, css('--text-2'), 'left');
  });

  // The logo on its own navy, and where to play.
  const top = CARD.y + CARD.h - STRIP;
  c.save();
  box(CARD.x, CARD.y, CARD.w, CARD.h, CARD.r);
  c.clip();
  const navy = c.createLinearGradient(0, top, 0, top + STRIP);
  for (const [, color, at] of css('--logo-backdrop').matchAll(/(#[0-9a-f]{6}) (\d+)%/gi)) navy.addColorStop(Number(at) / 100, color!);
  c.fillStyle = navy;
  c.fillRect(CARD.x, top, CARD.w, STRIP);
  const logoW = (STRIP * LOGO_WIDTH) / LOGO_HEIGHT;
  if (logo) c.drawImage(logo, CARD.x + 34, top, logoW, STRIP);
  c.restore();
  const left = CARD.x + 34 + logoW + 40;
  const room = CARD.x + CARD.w - 40 - left;
  text('Can you beat it? Play at', (px) => plain(800, px), 30, room, left, top + 62, '#c9d6ea', 'left');
  text(address, (px) => display(600, px), 48, room, left, top + 112, '#fff', 'left');

  return new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
}
