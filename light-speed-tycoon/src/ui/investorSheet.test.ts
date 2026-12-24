// What the goal card says about who owns the company, and the terms of an
// investment in words (investorSheet.ts). The rules are tested in
// sim/investor.test.ts; clicking through it in e2e/buyout.spec.ts.

import { describe, expect, it } from 'vitest';
import { snoozeAdvice } from '../sim/advisor';
import { townHomes } from '../sim/buyout';
import { newGame } from '../sim/game';
import { getService } from '../sim/network';
import { raiseTerms } from '../sim/raising';
import type { GameState, MonthlyReport } from '../sim/types';
import { gameOverFacts } from './gameOverDialog';
import { ownersView, raiseView } from './investorSheet';
import { SAY_WORDS_MAX, suggestionsOf } from './suggestions';

const report = (revenue: number, costs: number) => ({ totals: { revenue, overhead: -costs }, net: revenue - costs, debt: null }) as unknown as MonthlyReport;

/** Half the investor's, `share` of the town lit, earning `net` a month, on `day`. */
function company(net: number, day = 2_000, share = 0.7, difficulty: 'seed' | 'bootstrapped' = 'seed'): GameState {
  const state = newGame(1, { difficulty });
  state.finance.reports = Array.from({ length: 12 }, () => report(30_000 + net, 30_000));
  state.day = day;
  getService(state).passings = Math.ceil(townHomes(state).total * share);
  return state;
}

describe('who owns it', () => {
  it('says what they put in and want, with nothing to sell yet', () => {
    const view = ownersView(newGame(1));
    expect(view).toMatchObject({ share: 0.5, sale: null, verdict: null });
    expect(view.words).toContain('$750,000');
    expect(view.words).toContain('8% a year');
  });

  it('shares out a sale today, and says how the investor does', () => {
    // 10 years of $480,000, and the $750,000 still in the bank.
    const view = ownersView(company(40_000));
    expect(view.sale).toEqual({ owner: '$2,775,000', investor: '$2,775,000' });
    expect(view.verdict).toMatchObject({ tone: 'good', text: expect.stringMatching(/^They would make \d+% a year today\.$/) });
  });

  it('says when the promise eats into the player’s part, or takes it all', () => {
    const short = ownersView(company(8_000));
    expect(short.verdict).toMatchObject({ tone: 'warn', text: expect.stringMatching(/so \$[\d,]+ of yours goes to them/) });
    const all = ownersView(company(1_000));
    expect(all.sale!.owner).toBe('$0');
    expect(all.verdict!.text).toContain('take all of it');
  });

  it('is all the player’s without one', () => {
    const view = ownersView(company(40_000, 2_000, 0.7, 'bootstrapped'));
    expect(view).toMatchObject({ share: 0, sale: { investor: '$0' }, verdict: null });
    expect(view.words).toContain('All of it is yours');
  });
});

describe('the terms', () => {
  it('show the part you give up, and that it is worth the same today', () => {
    const terms = raiseTerms(company(40_000));
    const view = raiseView(terms, 1_850_000);
    expect(view).toMatchObject({ amount: '$1,850,000', before: 0.5, yoursNow: '50% of $5,550,000', yoursAfter: '38% of $7,400,000', worth: '$2,775,000' });
    expect(view.after).toBeCloseTo(0.625, 3);
    expect(view.builds).toContain('about 1,750 homes');
  });
});

describe('Penny', () => {
  it('brings the investor’s offer, and later says when they expect more', () => {
    const state = company(8_000, 3_000, 0.9);
    const said = suggestionsOf(state).get('accountant')!;
    expect(said).toMatchObject({ key: 'say:raise', buttons: [{ does: { kind: 'go', action: { kind: 'openPanel', panel: 'raise' } } }] });
    expect(snoozeAdvice(state, 'say:raise').ok).toBe(true);
    const next = suggestionsOf(state).get('accountant')!;
    expect(next.key).toBe('say:investorBehind');
    for (const s of [said, next]) {
      expect(s.text.length).toBeLessThanOrEqual(SAY_WORDS_MAX);
      expect(s.detail.length).toBeLessThanOrEqual(230);
    }
  });
});

describe('a company that fails', () => {
  it('says what the investor lost with it', () => {
    const over = { day: 90, reason: 'insolvent', message: 'Out of cash' } as const;
    expect(gameOverFacts(over, -5_000, 750_000).at(-1)).toMatchObject({ value: '$750,000', cap: 'investor’s loss', tone: 'bad' });
    expect(gameOverFacts(over, -5_000, 0)).toHaveLength(2);
  });
});
