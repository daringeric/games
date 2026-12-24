// The words of the window that opens another town (growSheet.ts). The rules
// are tested in sim/paying.test.ts; clicking through it in e2e/towns.spec.ts
// and e2e/buyout.spec.ts.

import { describe, expect, it } from 'vitest';
import { townHomes } from '../sim/buyout';
import { newGame } from '../sim/game';
import { getService } from '../sim/network';
import { payTerms } from '../sim/paying';
import type { GameState, MonthlyReport } from '../sim/types';
import { buildsWords, growCommands, promisedAfter, rateSteps, wayView } from './growSheet';

const report = (revenue: number, costs: number) => ({ totals: { revenue, overhead: -costs }, net: revenue - costs, passings: 0, debt: null }) as unknown as MonthlyReport;

function company(cash: number, difficulty: 'seed' | 'bootstrapped' = 'seed'): GameState {
  const state = newGame(1, { difficulty });
  state.finance.reports = Array.from({ length: 12 }, () => report(50_000, 30_000));
  state.finance.cash = cash;
  getService(state).passings = Math.ceil(townHomes(state).total * 0.7);
  return state;
}

describe('the three ways to pay', () => {
  it('say what each brings and what it costs', () => {
    const state = company(300_000);
    const [cash, loan, investor] = payTerms(state);
    expect(wayView(state, cash, 0)).toEqual({ way: 'cash', ok: true, name: 'Your own cash', figure: '$300,000', note: 'Nothing to pay back. You keep your 50%.' });
    expect(wayView(state, loan, 100_000)).toMatchObject({ name: 'A bank loan', figure: '$100,000', note: expect.stringMatching(/^\$1,\d{3} a month for 7 years\. You keep your 50%\.$/) });
    // Worth 10 years of $240,000 and its cash: $900,000 more buys a quarter.
    expect(wayView(state, investor, 900_000)).toMatchObject({ name: 'Preston, your investor', figure: '$900,000', note: '10% a year when you sell. You keep 38%, not 50%.' });
    expect(wayView(state, investor, 500_000).note).toMatch(/^8% a year/);
    expect(wayView(state, investor, 1_050_000).note).toMatch(/^12% a year/);
  });

  it('say why one cannot', () => {
    const state = company(40_000);
    expect(wayView(state, payTerms(state)[0], 0)).toMatchObject({ ok: false, figure: '', note: 'You have $40,000, $60,000 short.' });
  });

  it('leave a company without an investor all yours', () => {
    const state = company(300_000, 'bootstrapped');
    expect(wayView(state, payTerms(state)[0], 0).note).toBe('Nothing to pay back. It all stays yours.');
    expect(wayView(state, payTerms(state)[2], 300_000)).toMatchObject({ name: 'Preston, an investor', note: '8% a year when you sell. You keep 90%, not 100%.' });
  });

  it('list what each amount costs', () => {
    expect(promisedAfter(100_000, 1_000, 2)).toBe(121_000);
    expect(rateSteps().map((r) => r.words)).toEqual(['Up to $500,000', 'Up to $1,000,000', 'Over $1,000,000']);
  });

  it('say how far the money goes there', () => {
    const state = company(130_000);
    expect(buildsWords(state, 'Elmford', 300_000)).toEqual({ text: 'Opens Elmford ($100,000) and leaves $330,000 to build with: past about 300 homes, at $1,000 each.', thin: false });
    expect(buildsWords(state, 'Elmford', 0)).toEqual({ text: 'Opens Elmford ($100,000) and leaves $30,000 to build with: only a street or two.', thin: true });
    expect(buildsWords(company(100_000), 'Elmford', 0)).toEqual({ text: 'Opens Elmford ($100,000), with nothing left to build with yet.', thin: true });
  });

  it('get the money before the town', () => {
    expect(growCommands('cash', 0, 2)).toEqual([{ type: 'openTown', town: 2 }]);
    expect(growCommands('loan', 90_000, 2)).toEqual([{ type: 'takeTermLoan', amount: 90_000, termYears: 7 }, { type: 'openTown', town: 2 }]);
    expect(growCommands('investor', 250_000, 2)).toEqual([{ type: 'raiseMoney', amount: 250_000 }, { type: 'openTown', town: 2 }]);
  });
});
