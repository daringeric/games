// What a shared sale says and where it can be posted (shareSale.ts). The
// window and its picture are checked in the browser (e2e/buyout.spec.ts).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { newGame } from '../sim/game';
import type { GameState } from '../sim/types';
import { GAME_URL, saleShare, shareData, shareSites } from './shareSale';

/** A company sold for `price` after `days`. */
function sold(price: number, days = 0): GameState {
  const state = newGame(1);
  state.day = days;
  state.gameOver = { day: days, reason: 'sold', message: 'Sold', sale: { price, debt: 0, cash: 0, investor: 0, takeHome: price } };
  return state;
}

describe('sharing a sale', () => {
  it('says what the company was sold for', () => {
    const share = saleShare(sold(4_048_000, 365 * 8 + 40))!;
    expect(share.words).toBe('I just sold my company in Light Speed Tycoon for $4,048,000! 8 years, 0 homes on fiber. Can you beat it?');
    expect(share.price).toBe('$4,048,000');
    expect(share.facts.map((f) => `${f.value} ${f.cap}`)).toEqual(['8 years in business', '0 homes on fiber', '0 customers']);
    expect(saleShare(sold(900_000, 40))!.words).toContain('for $900,000! Under a year, ');
  });

  it('is only for a company that was sold', () => {
    const state = newGame(1);
    expect(saleShare(state)).toBeNull();
    state.gameOver = { day: 0, reason: 'insolvent', message: 'Out of cash' };
    expect(saleShare(state)).toBeNull();
  });

  it('opens a post on each site with the words, or with the link where only that is taken', () => {
    const words = saleShare(sold(4_048_000))!.words;
    const sites = shareSites(words);
    expect(sites.map((s) => s.name)).toEqual(['X', 'Facebook', 'LinkedIn', 'Reddit', 'WhatsApp']);
    for (const { href, takesWords } of sites) {
      const url = new URL(href);
      expect(url.protocol).toBe('https:');
      const said = [...url.searchParams.values()].join(' ');
      expect(said).toContain(GAME_URL);
      expect(said.includes(words)).toBe(takesWords);
      // Some of them show a "+" as it is.
      expect(href).not.toMatch(/\+| /);
    }
  });

  it('hands the share menu the picture where it takes one, and the link either way', () => {
    const picture = new File(['x'], 'sold.jpg', { type: 'image/jpeg' });
    expect(shareData('Sold!', picture, () => true)).toEqual({ text: `Sold! ${GAME_URL}`, files: [picture] });
    const plain = { title: 'Light Speed Tycoon', text: 'Sold!', url: GAME_URL };
    expect(shareData('Sold!', picture, () => false)).toEqual(plain);
    expect(shareData('Sold!', null, () => true)).toEqual(plain);
  });

  it('sends friends to the address the page’s own link preview uses', () => {
    expect(readFileSync(new URL('../../index.html', import.meta.url), 'utf8')).toContain(`content="${GAME_URL}og-image.jpg"`);
  });
});
