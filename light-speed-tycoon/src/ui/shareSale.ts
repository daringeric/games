// Telling friends about the sale: "I just sold my company in Light Speed
// Tycoon for $4,048,000!", with a picture of the player's own town
// (sharePicture.ts). A phone gets its own share menu, with the picture in it;
// every browser gets links that open a post on the big sites, the words to
// copy and the picture to save. Nothing is sent before the player posts it.

import { subscriberUnits } from '../sim/sales';
import { sumTowns } from '../sim/region';
import { townHomes } from '../sim/buyout';
import type { GameState } from '../sim/types';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, icon } from './dom';
import { formatMoney, formatNumber } from './format';
import { yearsInBusiness } from './gameOverDialog';
import { ICONS } from './icons';
import type { PictureId } from './pictures';
import { drawSale } from './sharePicture';
import type { TownPhoto } from './sharePicture';
import { downloadBlob } from './storage';
import './share.css';

/** Where friends can play it: the live game, also from a test copy (index.html's preview picture lives there too). */
export const GAME_URL = 'https://games-five-mu.vercel.app/';

export interface SaleShare {
  company: string;
  /** What the buyer paid, "$4,048,000". */
  price: string;
  /** The post, without the link. */
  words: string;
  /** What was built, for the picture. */
  facts: { pic: PictureId; value: string; cap: string }[];
}

/** What to say about a company that was sold; null for one that was not. */
export function saleShare(state: GameState): SaleShare | null {
  const sale = state.gameOver?.sale;
  if (!sale) return null;
  const price = formatMoney(sale.price);
  const years = yearsInBusiness(state);
  const homes = sumTowns(state, (s) => townHomes(s).lit);
  const towns = state.towns.length + 1;
  const built = `${formatNumber(homes)} ${homes === 1 ? 'home' : 'homes'} on fiber`;
  return {
    company: state.company.name,
    price,
    words: `I just sold my company in Light Speed Tycoon for ${price}! ${years}, ${towns > 1 ? `${towns} towns, ` : ''}${built}. Can you beat it?`,
    facts: [
      { pic: 'calendar', value: years, cap: 'in business' },
      { pic: 'house', value: formatNumber(homes), cap: 'homes on fiber' },
      towns > 1 ? { pic: 'globe', value: String(towns), cap: 'towns' } : { pic: 'people', value: formatNumber(sumTowns(state, subscriberUnits)), cap: 'customers' },
    ],
  };
}

export interface ShareSite {
  id: string;
  name: string;
  /** Opens a new post there. */
  href: string;
  /** Whether that post starts with the words; the others only take the link. */
  takesWords: boolean;
}

/** Links that open a new post with `words` and the game's address. */
export function shareSites(words: string): ShareSite[] {
  const [text, url, both] = [words, GAME_URL, `${words} ${GAME_URL}`].map(encodeURIComponent);
  return [
    { id: 'x', name: 'X', href: `https://x.com/intent/tweet?text=${text}&url=${url}`, takesWords: true },
    { id: 'facebook', name: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${url}`, takesWords: false },
    { id: 'linkedin', name: 'LinkedIn', href: `https://www.linkedin.com/sharing/share-offsite/?url=${url}`, takesWords: false },
    { id: 'reddit', name: 'Reddit', href: `https://www.reddit.com/submit?url=${url}&title=${text}`, takesWords: true },
    { id: 'whatsapp', name: 'WhatsApp', href: `https://wa.me/?text=${both}`, takesWords: true },
  ];
}

/** What to hand the device's own share menu: with the picture where it takes one (the link then goes in the words, which every app keeps). */
export function shareData(words: string, picture: File | null, canShare: (data: ShareData) => boolean): ShareData {
  const withPicture: ShareData | null = picture && { text: `${words} ${GAME_URL}`, files: [picture] };
  return withPicture && canShare(withPicture) ? withPicture : { title: 'Light Speed Tycoon', text: words, url: GAME_URL };
}

const FILE_NAME = 'light-speed-tycoon-sold.jpg';

export class ShareSheet {
  private sheet: Sheet | null = null;

  constructor(private readonly photo: TownPhoto) {}

  close(): void {
    this.sheet?.close();
  }

  open(state: GameState): void {
    const share = saleShare(state);
    if (!share || this.sheet?.isOpen) return;
    let shown = '';
    const sheet = openSheet({
      title: 'Share your sale',
      className: 'share',
      onClose: () => {
        if (shown) URL.revokeObjectURL(shown);
        if (this.sheet === sheet) this.sheet = null;
      },
    });
    this.sheet = sheet;

    const status = el('p', { class: 'share-status', attrs: { role: 'status' } });
    const say = (words: string) => {
      status.textContent = words;
    };
    const copy = (done: string) =>
      navigator.clipboard.writeText(`${share.words} ${GAME_URL}`).then(
        () => say(done),
        () => say('Could not copy. Select the words instead.'),
      );
    const image = el('img', { attrs: { alt: `The picture: ${share.company} sold for ${share.price}, over the town you built`, draggable: 'false' } });
    const frame = el('div', { class: 'share-picture is-drawing', attrs: { 'data-testid': 'share-picture' } }, [image]);
    sheet.body.append(
      frame,
      el('div', { class: 'share-post' }, [
        el('p', { class: 'share-words', attrs: { 'data-testid': 'share-words' } }, [share.words, ' ', el('span', { text: GAME_URL.replace(/^https:\/\/|\/$/g, '') })]),
        el('p', { class: 'share-on' }, [el('b', { text: 'Post it on' }), ' To add the picture, save it first.']),
        el('div', { class: 'share-sites', attrs: { role: 'group', 'aria-label': 'Post it on' } }, shareSites(share.words).map((site) =>
          el('a', {
            class: 'btn share-site',
            text: site.name,
            attrs: { href: site.href, target: '_blank', rel: 'noopener noreferrer', 'data-site': site.id },
            // Copied as the new tab opens: these two start with an empty post.
            on: { click: () => void (site.takesWords ? undefined : copy(`Words copied. Paste them into your ${site.name} post.`)) },
          }),
        )),
        status,
      ]),
    );

    const button = (label: string, cls: string, run: () => void) => el('button', { class: `btn ${cls}`, text: label, attrs: { type: 'button' }, on: { click: run } });
    let picture: File | null = null;
    const save = button('Save picture', 'sheet-secondary', () => picture && downloadBlob(picture, FILE_NAME));
    sheet.actions.append(save, button('Copy words', 'sheet-secondary', () => void copy('Words copied.')));
    const waiting = [save];
    if (typeof navigator.share === 'function') {
      const send = el('button', { class: 'btn sheet-primary', attrs: { type: 'button' } }, [icon(ICONS.share), 'Share']);
      send.addEventListener('click', () => {
        navigator.share(shareData(share.words, picture, (data) => navigator.canShare?.(data) ?? false)).catch((err: unknown) => {
          // Closing the menu without sending is no trouble.
          if (!(err instanceof DOMException && err.name === 'AbortError')) say('Could not open the share menu. Copy the words instead.');
        });
      });
      sheet.actions.append(send);
      waiting.push(send);
    }
    for (const b of waiting) b.disabled = true;

    void drawSale(share, this.photo, new URL(GAME_URL).host)
      .catch(() => null)
      .then((blob) => {
        if (!sheet.isOpen) return;
        frame.classList.remove('is-drawing');
        for (const b of waiting) b.disabled = false;
        if (!blob) {
          // The words go without it.
          frame.remove();
          save.remove();
          return;
        }
        picture = new File([blob], FILE_NAME, { type: blob.type });
        shown = URL.createObjectURL(blob);
        image.src = shown;
      });
  }
}
