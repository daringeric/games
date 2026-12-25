// What the goal card, the offer and the winning ending say (buyoutSheet.ts,
// gameOverDialog.ts). The rules are tested in sim/buyout.test.ts; clicking
// through it is tested in e2e/buyout.spec.ts.

import { describe, expect, it } from 'vitest';
import { applyCommand, newGame } from '../sim/game';
import { getService } from '../sim/network';
import { townHomes } from '../sim/buyout';
import type { GameState, MonthlyReport } from '../sim/types';
import { buyoutExtras, buyoutSteps, marketView, saleSum } from './buyoutSheet';
import { alertsOf } from './events';
import { gameOverSubtitle, soldFacts } from './gameOverDialog';
import { overdraftStatus } from './hud';
import { GameSession } from './session';

const report = (revenue: number, costs: number) =>
  ({ totals: { revenue, overhead: -costs }, net: revenue - costs, debt: null, customers: { happy: 88, okay: 10, unhappy: 2 } }) as unknown as MonthlyReport;

function town(share: number, reports: MonthlyReport[]): GameState {
  const state = newGame(1);
  state.finance.reports = reports;
  getService(state).passings = Math.floor(townHomes(state).total * share);
  return state;
}

describe('the three steps', () => {
  it('start with everything to do', () => {
    const rows = buyoutSteps(newGame(1));
    expect(rows.map((r) => [r.id, r.ok, r.share])).toEqual([['lit', false, 0], ['revenue', false, 0], ['cashFlow', false, 0]]);
    expect(rows[0]!.figure).toBe('0% of 80%');
  });

  it('count the homes left to light, and round down so 79.9% is not called 80%', () => {
    const state = town(0.7995, []);
    const [lit] = buyoutSteps(state);
    expect(lit).toMatchObject({ ok: false, figure: '79% of 80%' });
    expect(lit!.note).toMatch(/^[12] more homes? to light$/);
  });

  it('say how close the business is to paying for itself', () => {
    const rows = buyoutSteps(town(1, Array.from({ length: 3 }, () => report(20_000, 25_000))));
    expect(rows.map((r) => r.ok)).toEqual([true, true, false]);
    expect(rows[2]).toMatchObject({ figure: '-$5,000/mo', share: 0.8 });
    expect(buyoutSteps(town(1, Array.from({ length: 3 }, () => report(30_000, 25_000))))[2]).toMatchObject({ ok: true, figure: '+$5,000/mo', share: 1 });
  });
});

describe('the offer', () => {
  it('adds up from the price to what you keep', () => {
    const state = newGame(1);
    const lines = saleSum(state, { price: 4_000_000, cash: 90_000, debt: 1_000_000, investor: 1_545_000, takeHome: 1_545_000 });
    expect(lines.map((l) => l.value)).toEqual(['$4,000,000', '+$90,000', '-$1,000,000', '-$1,545,000', '$1,545,000']);
    expect(lines[3]!.name).toBe('Investor’s 50%');
    const alone = saleSum(newGame(1, { difficulty: 'bootstrapped' }), { price: 100, cash: 5, debt: 0, investor: 0, takeHome: 105 });
    expect(alone.map((l) => l.name)).toEqual(['Summit Fiber pays', 'Your cash', 'You walk away with']);
  });

  it('names what would raise the next one', () => {
    const rows = buyoutExtras(town(0.97, [report(30_000, 10_000)]));
    expect(rows.map((r) => [r.name, r.figure, r.ok])).toEqual([
      ['Light every last home', '96% lit', false],
      ['Sign up 45% of homes', '0% now', false],
      ['Keep 90% of customers happy', '88% this year', false],
      ['Run a second town', '1 town', false],
    ]);
  });

  it('stands under the top bar until it is answered', () => {
    const state = newGame(1);
    state.buyout.offer = { day: 0, untilDay: 92, price: 900_000, earnings: 90_000, years: 10, built: 0 };
    expect(alertsOf(state)[0]).toMatchObject({ key: 'offer', tone: 'good', text: 'Offer: $900,000', go: [{ kind: 'openPanel', panel: 'buyout' }] });
    applyCommand(state, { type: 'declineBuyout' });
    expect(alertsOf(state)).toEqual([]);
  });
});

describe('what buyers pay', () => {
  it('says low, normal or high, and which way it is going', () => {
    const at = (tenths: number, mood: 'hot' | 'steady' | 'cold') => {
      const state = newGame(1);
      state.buyout.market = { mood, tenths, closesLeft: 5 };
      return marketView(state);
    };
    expect(at(100, 'steady')).toEqual({ words: 'Normal', figure: '10 times earnings', at: 0.5, tone: 'plain' });
    expect(at(128, 'cold')).toMatchObject({ words: 'High, going down', figure: '12.8 times earnings', tone: 'good' });
    expect(at(71, 'cold')).toMatchObject({ words: 'Low', tone: 'bad' });
    expect(at(71, 'hot').words).toBe('Low, going up');
  });
});

describe('selling', () => {
  it('stops the clock and tells the page at once, though no day passed', () => {
    const state = newGame(1);
    state.buyout.offer = { day: 0, untilDay: 92, price: 900_000, earnings: 90_000, years: 10, built: 0 };
    const session = new GameSession(state);
    const ends: string[] = [];
    session.onGameOver((over) => ends.push(over.reason));
    session.setSpeed(2);
    session.dispatch({ type: 'acceptBuyout' });
    expect([ends, session.speed, session.isOver]).toEqual([['sold'], 0, true]);
    session.dispatch({ type: 'acceptBuyout' });
    expect(ends).toHaveLength(1);
  });

  it('is good news everywhere, with the company you built in figures', () => {
    const state = town(1, [report(30_000, 10_000)]);
    state.day = 4_020;
    state.gameOver = { day: 4_020, reason: 'sold', message: 'Sold', sale: { price: 3_800_000, debt: 0, cash: 0, investor: 1_900_000, takeHome: 1_900_000 } };
    expect(overdraftStatus(state)).toMatchObject({ tone: 'good', text: 'You won: company sold' });
    expect(gameOverSubtitle('sold', 'Otter Fiber')).toBe('Summit Fiber is taking over Otter Fiber.');
    const facts = soldFacts(state);
    expect(facts.map((f) => f.cap)).toEqual(['in business', 'homes lit', 'customers', 'a month', 'happy customers', 'milestones']);
    expect(facts[0]!.value).toBe('11 years');
    expect(facts[5]!.value).toBe('0/6');
    // $750,000 grew to $1,900,000 in 11 years.
    expect(saleSum(state, { price: 3_800_000, cash: 0, debt: 0, investor: 1_900_000, takeHome: 1_900_000 })[2]!.name).toBe('Investor’s 50% (9% a year)');
  });
});
