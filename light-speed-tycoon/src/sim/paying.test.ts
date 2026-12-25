// The three ways to pay for the next town (paying.ts): what each would bring
// today, and that taking it opens the town.

import { describe, expect, it } from 'vitest';
import { BANK_PREFILL_HEADROOM, INVESTOR_RETURN_BPS, RAISE_STEP, TERM_LOAN_MIN, TOWN_OPEN_COST } from './balance';
import { townHomes } from './buyout';
import { covenantsWithin, quoteTermLoan } from './debt';
import { applyCommand, newGame, runDays } from './game';
import { getService } from './network';
import { leftToBuild, payTerms, TOWN_LOAN_YEARS } from './paying';
import { raiseTerms, returnFor } from './raising';
import { quoteTown } from './towns';
import type { Command, GameState, MonthlyReport } from './types';

const month = (revenue: number, costs: number) => ({ totals: { revenue, overhead: -costs }, net: revenue - costs, passings: 0, debt: null }) as unknown as MonthlyReport;

/** A company ready to grow: 70% of the town lit, `net` a month left over, and `cash` in the bank. */
function ready(cash: number, net = 20_000, share = 0.7): GameState {
  const state = newGame(1);
  runDays(state, 40);
  state.finance.reports = Array.from({ length: 12 }, () => month(30_000 + net, 30_000));
  getService(state).passings = Math.ceil(townHomes(state).total * share);
  state.finance.cash = cash;
  return state;
}

const money = (way: string, amount: number): Command[] => (way === 'loan' ? [{ type: 'takeTermLoan', amount, termYears: TOWN_LOAN_YEARS }] : way === 'investor' ? [{ type: 'raiseMoney', amount }] : []);

describe('paying for the next town', () => {
  it('can be done three ways, and each of them opens it', () => {
    const ways = payTerms(ready(300_000));
    expect(ways.map((w) => [w.way, w.ok, w.reason])).toEqual([['cash', true, ''], ['loan', true, ''], ['investor', true, '']]);
    for (const terms of ways) {
      for (const amount of [terms.min, terms.start, terms.max]) {
        const state = ready(300_000);
        for (const command of money(terms.way, amount)) expect(applyCommand(state, command), `${terms.way} ${amount}`).toMatchObject({ ok: true });
        expect(applyCommand(state, { type: 'openTown', town: 1 })).toMatchObject({ ok: true });
        expect(state.finance.cash).toBe(leftToBuild(ready(300_000), amount));
      }
    }
  });

  it('lets a loan or an investor pay when the cash cannot', () => {
    const state = ready(40_000);
    const [cash, loan, investor] = payTerms(state);
    expect(cash).toMatchObject({ ok: false, reason: 'You have $40,000, $60,000 short' });
    // Never less than what is missing.
    expect(loan).toMatchObject({ ok: true, min: 60_000 });
    expect(investor.ok).toBe(true);
    expect(quoteTown(state, 1).reasons.at(-1)).toMatch(/^Not enough cash/);
    expect(quoteTown(state, 1, loan.min).ok).toBe(true);
    expect(quoteTown(state, 1, loan.min - 1).ok).toBe(false);
  });

  it('keeps a loan inside the bank’s limits, and starts with room to spare', () => {
    const state = ready(300_000);
    const [, { min, max, start, step }] = payTerms(state);
    expect(min).toBe(TERM_LOAN_MIN);
    expect([min % step, max % step, start % step]).toEqual([0, 0, 0]);
    expect(covenantsWithin(quoteTermLoan(state, max, TOWN_LOAN_YEARS).after, 0)).toBe(true);
    expect(covenantsWithin(quoteTermLoan(state, start, TOWN_LOAN_YEARS).after, BANK_PREFILL_HEADROOM)).toBe(true);
    expect(start).toBeLessThan(max);
  });

  it('says why the bank will not lend', () => {
    const reason = (change: (state: GameState) => void) => {
      const state = ready(0);
      change(state);
      const [, loan] = payTerms(state);
      expect(loan.ok).toBe(false);
      return loan.reason;
    };
    expect(reason((s) => (s.finance.reports = []))).toBe('The bank lends once customers are paying you');
    expect(reason((s) => (s.debt.covenant.stage = 'frozen'))).toBe('The bank has stopped your borrowing for now');
    expect(reason((s) => (s.finance.reports = Array.from({ length: 12 }, () => month(600, 500))))).toMatch(/^Another loan would break|too little to open a town$/);
    // Enough for a loan, but not for the town.
    expect(reason((s) => (s.finance.cash = -3_000_000))).toMatch(/^The bank would lend \$[\d,]+, too little to open a town$/);
  });

  it('starts an investor at the most their lowest rate is for', () => {
    const state = ready(300_000);
    const terms = raiseTerms(state);
    const [, , { min, max, start }] = payTerms(state);
    expect([min, max]).toEqual([terms.min, terms.max]);
    expect(start % RAISE_STEP).toBe(0);
    expect(start).toBe(terms.rates[0]!.upTo);
    expect(returnFor(terms, start)).toBe(INVESTOR_RETURN_BPS);
    expect(returnFor(terms, start + RAISE_STEP)).toBeGreaterThan(INVESTOR_RETURN_BPS);
    expect(payTerms(ready(300_000, 20_000, 0.3))[2]).toMatchObject({ ok: false, reason: 'Light 60% of the town first', max: 0 });
  });

  it('changes nothing by asking', () => {
    const state = ready(TOWN_OPEN_COST);
    const before = JSON.stringify(state);
    payTerms(state);
    quoteTown(state, 1, 50_000);
    expect(JSON.stringify(state)).toBe(before);
  });
});
