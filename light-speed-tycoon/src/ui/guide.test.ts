import { describe, expect, it } from 'vitest';
import { AERIAL_COST_PER_FT, CABINET_REACH_FT, INCUMBENT_PRICE, OLT_CARD_COST, SPLIT_RATIO, UNDERGROUND_COST_PER_FT } from '../sim/balance';
import { CAST } from './cast';
import { formatMoney } from './format';
import { guidePages, showsFirstGuide } from './guide';

const desk = guidePages({ touch: false, narrow: false });
const phone = guidePages({ touch: true, narrow: true });
const bookSide = guidePages({ touch: true, narrow: false, hold: 'side' });
const bookUp = guidePages({ touch: true, narrow: true, hold: 'upright' });
const words = (page: (typeof desk)[number]) => [page.title, page.first ?? '', page.text, page.note ?? '', page.speaker?.says ?? '', ...page.items.flatMap((i) => [i.name, i.text]), ...(page.picture?.spots ?? []).map((s) => s.text)].join(' ');

describe('how to play', () => {
  it('goes in the order things have to happen', () => {
    expect(desk.map((p) => p.id)).toEqual(['idea', 'cable', 'cabinet', 'play', 'homes', 'money', 'win', 'grow', 'team']);
    // The whole chain at a glance first, from the CO to a paying customer.
    expect(desk[0]?.items.map((i) => i.name)).toEqual(['CO', 'Cable', 'Cabinet', 'Crew', 'Homes', 'Customers']);
  });

  it('says on every step what has to be there first', () => {
    for (const page of desk.slice(1, -1)) expect(page.first, page.id).toBeTruthy();
    expect(desk.find((p) => p.id === 'cabinet')?.first).toContain('Cable');
    expect(desk.find((p) => p.id === 'play')?.first).toMatch(/cable and a cabinet/i);
    expect(desk.find((p) => p.id === 'homes')?.first).toMatch(/finished cable and a finished cabinet/i);
    // The first and last pages are not steps.
    expect(desk[0]?.first).toBeNull();
    expect(desk.at(-1)?.first).toBeNull();
  });

  it('takes its figures from the rules', () => {
    const text = (id: string) => words(desk.find((p) => p.id === id)!);
    expect(text('cable')).toContain(formatMoney(AERIAL_COST_PER_FT));
    expect(text('cable')).toContain(formatMoney(UNDERGROUND_COST_PER_FT));
    expect(text('cabinet')).toContain(`${CABINET_REACH_FT} ft`);
    expect(text('cabinet')).toContain(`Serves ${SPLIT_RATIO} customers`);
    expect(text('win')).toContain(formatMoney(INCUMBENT_PRICE));
    expect(text('grow')).toContain(formatMoney(OLT_CARD_COST));
  });

  it('is short enough to read, and introduces everybody', () => {
    for (const page of desk) expect(words(page).split(/\s+/).length, page.id).toBeLessThanOrEqual(95);
    const faces = desk.at(-1)!.items.map((i) => ('face' in i.look ? i.look.face : ''));
    expect([...faces].sort()).toEqual(Object.keys(CAST).sort());
  });

  it('points the way the player does', () => {
    expect(phone.map(words).join(' ')).not.toMatch(/\bclick\b|on the left of the screen|under the top bar/i);
    expect(desk.map(words).join(' ')).not.toMatch(/\btap\b|at the bottom of the screen/i);
  });

  it('says where the buttons are on an open folding screen', () => {
    for (const pages of [bookSide, bookUp]) {
      const text = pages.map(words).join(' ');
      expect(text).not.toMatch(/top bar/i);
      expect(text).toContain('at the bottom of the map');
    }
    expect(bookSide.map(words).join(' ')).toMatch(/Open CO on the right/);
    expect(bookUp.map(words).join(' ')).toMatch(/Open CO at the bottom/);
  });

  it('opens by itself once, and on a debug page only when asked', () => {
    expect(showsFirstGuide('', false)).toBe(true);
    expect(showsFirstGuide('', true)).toBe(false);
    expect(showsFirstGuide('?debug=1', false)).toBe(false);
    expect(showsFirstGuide('?debug=1&guide=1', true)).toBe(true);
  });
});
