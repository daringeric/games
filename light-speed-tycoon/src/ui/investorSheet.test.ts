// What the goal card says about who owns the company (investorSheet.ts). The
// rules are tested in sim/investor.test.ts; clicking through it in
// e2e/buyout.spec.ts.

import { describe, expect, it } from 'vitest';
import { snoozeAdvice } from '../sim/advisor';
import { companyValue, townHomes } from '../sim/buyout';
import { applyCommand, newGame } from '../sim/game';
import { promisedMoney } from '../sim/investor';
import { getService } from '../sim/network';
import { townName } from '../sim/region';
import type { GameState, MonthlyReport } from '../sim/types';
import { formatMoney } from './format';
import { gameOverFacts } from './gameOverDialog';
import { investorLine, ownersView, worthRows, yearsWords } from './investorSheet';
import { SAY_WORDS_MAX, statusOf, suggestionsOf } from './suggestions';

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
    expect(view.verdict).toMatchObject({ tone: 'good', text: expect.stringMatching(/^Selling today makes Preston \d+% a year. Happy returns!$/) });
  });

  it('says when the promise eats into the player’s part, or takes it all', () => {
    const short = ownersView(company(8_000));
    expect(short.verdict).toMatchObject({ tone: 'warn', text: expect.stringMatching(/so \$[\d,]+ of yours goes on top/) });
    const all = ownersView(company(1_000));
    expect(all.sale!.owner).toBe('$0');
    expect(all.verdict!.text).toContain('empty-handed');
  });

  it('names each rate once their rounds differ', () => {
    const state = company(8_000);
    state.investor.rounds.push({ day: 900, amount: 1_200_000, valuation: 2_000_000, ownsBps: 6_875, returnBps: 1_200 });
    expect(ownersView(state).words).toBe(`Preston put in $750,000 at 8% a year and $1,200,000 at 12% a year. When you sell, the investor gets 69%, and never less than ${formatMoney(promisedMoney(state))} as of today: the money back plus those yearly returns.`);
    expect(investorLine(state, 4_000_000)).toBe('Investor: money back plus 8% to 12% a year');
    // A sale too small for the promise: they get everything, and it still falls short.
    expect(investorLine(state, 1_000_000)).toBe(`Investor: all that’s left (promised ${formatMoney(promisedMoney(state))})`);
  });

  it('is all the player’s without one', () => {
    const view = ownersView(company(40_000, 2_000, 0.7, 'bootstrapped'));
    expect(view).toMatchObject({ share: 0, sale: { investor: '$0' }, verdict: null });
    expect(view.words).toContain('All of it is yours');
  });
});

describe('what the company is worth', () => {
  /** The same company with a second town just opened, and that one in view. */
  function twoTowns(net = 40_000): GameState {
    const state = company(net);
    expect(applyCommand(state, { type: 'openTown', town: 1 }).ok).toBe(true);
    return state;
  }

  it('says nothing before there is something to count', () => {
    expect(worthRows(newGame(1))).toEqual([]);
  });

  it('adds up every town, whichever is in view, then the cash and the loans', () => {
    const state = twoTowns();
    const { years, towns, net } = companyValue(state);
    const rows = worthRows(state);
    expect(rows).toEqual([
      { name: townName(state, 0), why: `Earns $480,000 a year, times ${years}`, value: `$${towns[0]!.value.toLocaleString('en-US')}` },
      { name: townName(state, 1), why: 'What you have built there', value: '$100,000' },
      { name: 'Cash', why: '', value: '+$650,000' },
      { name: 'Left for the owners', why: '', value: `$${net.toLocaleString('en-US')}`, total: true },
    ]);
  });

  it('says why the years are more than the market pays', () => {
    expect(yearsWords(company(40_000))).toBe('');
    expect(yearsWords(twoTowns())).toBe('11 is the 10 buyers pay today, plus one for a second town.');
    const state = twoTowns();
    for (const r of state.finance.reports) r.customers = { happy: 95, okay: 5, unhappy: 0 } as MonthlyReport['customers'];
    expect(yearsWords(state)).toBe('12 is the 10 buyers pay today, plus one each for happy customers and a second town.');
  });

  it('says the investor’s money is in all of the company, not in the town in view', () => {
    const state = twoTowns();
    expect(ownersView(state).words).toBe(`Preston put $750,000 into the whole company, both towns. When you sell, the investor gets 50%, and never less than ${formatMoney(promisedMoney(state))} as of today: the money back plus 8% a year.`);
    const said = statusOf(state, 'investor');
    expect(said.detail).toMatch(/^I’ve got \$750,000 riding on all 2 towns\. Selling today makes me \d+% a year/);
    expect(said.detail.length).toBeLessThanOrEqual(230);
    state.finance.reports = [];
    expect(ownersView(state).words).toBe('Preston put $750,000 into the whole company, both towns, expecting 8% a year at the exit.');
    expect(statusOf(state, 'investor').detail).toContain('Zero monthly bills, just bring me happy returns.');
  });
});

describe('Preston', () => {
  it('offers money for another town, and later says when a sale would fall short', () => {
    const state = company(8_000, 3_000, 0.9);
    const said = suggestionsOf(state).get('investor')!;
    expect(said).toMatchObject({ key: 'say:raise', buttons: [{ does: { kind: 'go', action: { kind: 'openPanel', panel: 'raise' } } }] });
    expect(snoozeAdvice(state, 'say:raise').ok).toBe(true);
    const next = suggestionsOf(state).get('investor')!;
    expect(next.key).toBe('say:investorBehind');
    for (const s of [said, next]) {
      expect(s.text.length).toBeLessThanOrEqual(SAY_WORDS_MAX);
      expect(s.detail.length).toBeLessThanOrEqual(230);
    }
  });
});

describe('Preston, with nothing new', () => {
  it('says what the money is doing, and when there would be more', () => {
    expect(statusOf(newGame(1), 'investor')).toMatchObject({ text: 'I’m bought in. Now build!', detail: 'I put $750,000 into your company and expect 8% a year at the exit. Zero monthly bills, just bring me happy returns.' });
    expect(statusOf(company(40_000), 'investor')).toMatchObject({ mood: 'delighted', text: expect.stringMatching(/^\d+%\/yr: capital work!$/), detail: expect.stringContaining('I’d gladly put up to $2,750,000') });
    expect(statusOf(company(8_000, 3_000), 'investor')).toMatchObject({ mood: 'thinking', text: 'Needs more upside first' });
    expect(statusOf(newGame(1, { difficulty: 'bootstrapped' }), 'investor')).toMatchObject({ text: 'All yours, but keep my card', detail: expect.stringMatching(/another town, just finish lighting 60% of this town first\.$/) });
  });
});

describe('a company that fails', () => {
  it('says what the investor lost with it', () => {
    const over = { day: 90, reason: 'insolvent', message: 'Out of cash' } as const;
    expect(gameOverFacts(over, -5_000, 750_000).at(-1)).toMatchObject({ value: '$750,000', cap: 'investor’s loss', tone: 'bad' });
    expect(gameOverFacts(over, -5_000, 0)).toHaveLength(2);
  });
});
