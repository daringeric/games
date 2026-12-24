// Selling the company (buyout.ts): what a buyer wants to see, what it pays,
// and how an offer comes, lapses, is turned down and is taken.

import { describe, expect, it } from 'vitest';
import { BUYOUT_AGAIN_DAYS, BUYOUT_BONUS_YEARS, BUYOUT_FLOW_MONTHS, BUYOUT_LIT_SHARE, BUYOUT_MARKET_RANGE, BUYOUT_MARKET_TENTHS, BUYOUT_OPEN_DAYS } from './balance';
import { buyoutChecks, companyValue, marketTrend, newBuyout, reviewBuyout, stepMarket, townHomes } from './buyout';
import { totalDebt } from './debt';
import { applyCommand, newGame, tick } from './game';
import { getService } from './network';
import { Rng } from './rng';
import { deserialize, serialize } from './save';
import type { GameState, MonthlyReport } from './types';

/** A closed month: revenue, what running the business costs, and the year's loan payments. */
function month(revenue: number, costs: number, annualDebtService = 0, customers?: { happy: number; okay: number; unhappy: number }): MonthlyReport {
  return {
    totals: { revenue, overhead: -costs, construction: -50_000 },
    net: revenue - costs - 50_000,
    debt: { annualDebtService },
    ...(customers ? { customers } : {}),
  } as unknown as MonthlyReport;
}

/** Move to `day` with `share` of the homes lit: written on that day's service snapshot, so no plant is needed. */
function on(state: GameState, day: number, share = 1): GameState {
  state.day = day;
  getService(state).passings = Math.ceil(townHomes(state).total * share);
  return state;
}

function litTown(share: number, reports: MonthlyReport[]): GameState {
  const state = newGame(1);
  state.finance.reports = reports;
  return on(state, 400, share);
}

const NORMAL = BUYOUT_MARKET_TENTHS.steady / 10;

const good = (n = 12) => Array.from({ length: n }, () => month(50_000, 30_000, 60_000, { happy: 95, okay: 3, unhappy: 2 }));

describe('what a buyer wants to see', () => {
  it('counts the homes that exist today, not the ones still to be built', () => {
    const state = newGame(1);
    const { total, lit, share } = townHomes(state);
    const later = state.city.parcels.filter((p) => p.appearsDay > 0);
    expect(later.length).toBeGreaterThan(0);
    expect(total).toBe(state.city.parcels.filter((p) => p.appearsDay === 0).reduce((n, p) => n + p.units, 0));
    expect([lit, share]).toEqual([0, 0]);
  });

  it('is happy with none of a new company', () => {
    expect(buyoutChecks(newGame(1)).map((c) => [c.id, c.ok])).toEqual([['lit', false], ['revenue', false], ['cashFlow', false]]);
  });

  it('needs the town lit, revenue, and cash flow that covers the loan payments', () => {
    expect(buyoutChecks(litTown(BUYOUT_LIT_SHARE, good())).map((c) => c.ok)).toEqual([true, true, true]);
    expect(buyoutChecks(litTown(BUYOUT_LIT_SHARE - 0.01, good()))[0]!.ok).toBe(false);
    expect(buyoutChecks(litTown(1, [...good(), month(0, 30_000)]))[1]!.ok).toBe(false);
    // $20,000 a month from the business does not cover $25,000 a month of loan payments.
    const deep = litTown(1, Array.from({ length: 12 }, () => month(50_000, 30_000, 300_000)));
    expect(buyoutChecks(deep)[2]).toMatchObject({ ok: false, value: -5_000 });
    // Building is not held against it.
    expect(buyoutChecks(litTown(1, good()))[2]!.value).toBe(15_000);
  });

  it('waits for a few closed months before it trusts the cash flow', () => {
    expect(buyoutChecks(litTown(1, good(BUYOUT_FLOW_MONTHS - 1)))[2]!.ok).toBe(false);
    expect(buyoutChecks(litTown(1, good(BUYOUT_FLOW_MONTHS)))[2]!.ok).toBe(true);
  });
});

describe('what it pays', () => {
  it('is years of earnings, more of them for every extra done', () => {
    const state = litTown(1, good());
    const value = companyValue(state);
    expect(value.earnings).toBe(240_000);
    expect(value.extras.map((e) => [e.id, e.ok])).toEqual([['everyHome', true], ['popular', false], ['happy', true], ['region', false]]);
    expect(value.years).toBe(NORMAL + 2 * BUYOUT_BONUS_YEARS);
    expect(value.price).toBe(240_000 * value.years);
    expect(value.net).toBe(value.price + state.finance.cash - totalDebt(state));
    expect(companyValue(litTown(0.96, good())).years).toBe(NORMAL + BUYOUT_BONUS_YEARS);
  });

  it('judges happiness over the year, so one bad month does not decide it', () => {
    const storm = [...good(11), month(50_000, 30_000, 0, { happy: 60, okay: 20, unhappy: 20 })];
    expect(companyValue(litTown(1, storm)).extras[2]!.ok).toBe(true);
    const always = Array.from({ length: 12 }, () => month(50_000, 30_000, 0, { happy: 60, okay: 20, unhappy: 20 }));
    expect(companyValue(litTown(1, always)).extras[2]!.ok).toBe(false);
  });

  it('scales a short history up to a year, and never pays for losses', () => {
    expect(companyValue(litTown(1, good(3))).earnings).toBe(240_000);
    expect(companyValue(litTown(1, [month(1_000, 30_000)])).price).toBe(0);
    expect(companyValue(newGame(1)).price).toBe(0);
  });
});

describe('an offer', () => {
  it('comes at a close once all three are met, once', () => {
    const state = litTown(1, good());
    reviewBuyout(state);
    const { price, earnings, years } = companyValue(state);
    expect(state.buyout.offer).toEqual({ day: 400, untilDay: 400 + BUYOUT_OPEN_DAYS, price, earnings, years });
    expect(state.notices.filter((n) => n.kind === 'buyoutOffer')).toHaveLength(1);
    reviewBuyout(state);
    expect(state.notices.filter((n) => n.kind === 'buyoutOffer')).toHaveLength(1);
  });

  it('does not come while one is missing, or once the game is over', () => {
    const dark = litTown(0.5, good());
    reviewBuyout(dark);
    expect(dark.buyout).toEqual(newBuyout());
    const over = litTown(1, good());
    over.gameOver = { day: 400, reason: 'insolvent', message: 'Out of cash' };
    reviewBuyout(over);
    expect(over.buyout.offer).toBeNull();
  });

  it('lapses when nobody answers, and stays away a while', () => {
    const state = litTown(1, good());
    reviewBuyout(state);
    on(state, 400 + BUYOUT_OPEN_DAYS);
    reviewBuyout(state);
    expect(state.buyout.offer).not.toBeNull();
    on(state, state.day + 1);
    reviewBuyout(state);
    expect(state.buyout).toEqual({ ...newBuyout(), nextDay: state.day + BUYOUT_AGAIN_DAYS });
    expect(state.notices.at(-1)!.kind).toBe('buyoutLapsed');
  });

  it('can come back lower when buyers have cooled, though the company earns as much', () => {
    const state = litTown(1, good());
    state.buyout.market.tenths = BUYOUT_MARKET_TENTHS.hot;
    reviewBuyout(state);
    const first = state.buyout.offer!;
    // Once made, an offer keeps its price whatever the market does.
    state.buyout.market.tenths = BUYOUT_MARKET_TENTHS.cold;
    reviewBuyout(state);
    expect(state.buyout.offer).toBe(first);
    applyCommand(state, { type: 'declineBuyout' });
    reviewBuyout(on(state, 400 + BUYOUT_AGAIN_DAYS));
    const second = state.buyout.offer!;
    expect(second.earnings).toBe(first.earnings);
    expect(second.price).toBeLessThan(first.price * 0.7);
  });

  it('comes back for what the company is worth then, after a no', () => {
    const state = litTown(1, good());
    reviewBuyout(state);
    const first = state.buyout.offer!.price;
    expect(applyCommand(state, { type: 'declineBuyout' })).toEqual({ ok: true, cost: 0 });
    expect(state.buyout).toEqual({ ...newBuyout(), declined: 1, nextDay: 400 + BUYOUT_AGAIN_DAYS });
    expect(state.gameOver).toBeNull();
    state.finance.reports = Array.from({ length: 12 }, () => month(80_000, 30_000, 0));
    reviewBuyout(state);
    expect(state.buyout.offer).toBeNull();
    on(state, 400 + BUYOUT_AGAIN_DAYS);
    reviewBuyout(state);
    expect(state.buyout.offer!.price).toBeGreaterThan(first);
  });

  it('ends the game as a sale when taken, at the price offered', () => {
    const state = litTown(1, good());
    reviewBuyout(state);
    const { price } = state.buyout.offer!;
    const cash = state.finance.cash;
    state.finance.reports = [];
    expect(applyCommand(state, { type: 'acceptBuyout' })).toEqual({ ok: true, cost: 0 });
    expect(state.gameOver).toMatchObject({ day: 400, reason: 'sold', sale: { price, debt: 0, cash, investor: (price + cash) / 2, takeHome: (price + cash) / 2 } });
    expect(state.finance.cash).toBe(cash);
    expect(applyCommand(state, { type: 'declineBuyout' }).ok).toBe(false);
    const day = state.day;
    tick(state);
    expect(state.day).toBe(day);
  });

  it('cannot be taken or turned down when there is none', () => {
    for (const type of ['acceptBuyout', 'declineBuyout'] as const) {
      const state = newGame(1);
      const before = JSON.stringify(state);
      expect(applyCommand(state, { type })).toMatchObject({ ok: false, reason: expect.stringContaining('Nobody') });
      expect(JSON.stringify(state)).toBe(before);
    }
  });
});

describe('what buyers pay', () => {
  /** Ten years of closes on their own, for many towns. */
  const runs = Array.from({ length: 40 }, (_, seed) => {
    const state = newGame(1);
    const rng = new Rng(seed * 7919 + 1);
    return Array.from({ length: 120 }, () => {
      stepMarket(state, rng);
      return { ...state.buyout.market };
    });
  });

  it('stays in range, moves a little at a time, and starts out ordinary', () => {
    for (const run of runs) {
      let last = BUYOUT_MARKET_TENTHS.steady;
      for (const { tenths } of run) {
        expect(tenths).toBeGreaterThanOrEqual(BUYOUT_MARKET_RANGE[0]);
        expect(tenths).toBeLessThanOrEqual(BUYOUT_MARKET_RANGE[1]);
        expect(Math.abs(tenths - last)).toBeLessThanOrEqual(8);
        last = tenths;
      }
      expect(run.slice(0, 11).every((m) => m.mood === 'steady')).toBe(true);
    }
  });

  it('goes both up and down in every town, and is fair over many of them', () => {
    for (const run of runs) {
      expect(Math.min(...run.map((m) => m.tenths))).toBeLessThan(90);
      expect(Math.max(...run.map((m) => m.tenths))).toBeGreaterThan(110);
    }
    const all = runs.flat().map((m) => m.tenths);
    const mean = all.reduce((a, b) => a + b, 0) / all.length;
    expect(mean).toBeGreaterThan(95);
    expect(mean).toBeLessThan(105);
  });

  it('says which way it is heading', () => {
    const state = newGame(1);
    expect(marketTrend(state)).toBe('flat');
    state.buyout.market.mood = 'cold';
    expect(marketTrend(state)).toBe('down');
    state.buyout.market.tenths = 72;
    expect(marketTrend(state)).toBe('flat');
    state.buyout.market.mood = 'hot';
    expect(marketTrend(state)).toBe('up');
  });

  it('is news only once the town is lit enough to sell', () => {
    const turn = (state: GameState) => {
      state.buyout.market.closesLeft = 1;
      stepMarket(state, new Rng(5));
      return state.notices.filter((n) => n.kind === 'buyersUp' || n.kind === 'buyersDown');
    };
    expect(turn(litTown(0.3, good()))).toEqual([]);
    const told = turn(litTown(1, good()));
    expect(told).toHaveLength(1);
    expect(told[0]!.message).toMatch(/Offers are heading (up|down)/);
  });

  it('runs on its own stream: the rest of the game plays the same whatever it does', () => {
    const a = newGame(3);
    const b = newGame(3);
    b.rng.market = 99;
    for (let i = 0; i < 400; i++) {
      tick(a);
      tick(b);
    }
    expect(a.buyout.market).not.toEqual(b.buyout.market);
    expect({ ...a, rng: { ...a.rng, market: 0 }, buyout: null }).toEqual({ ...b, rng: { ...b.rng, market: 0 }, buyout: null });
  });
});

describe('saves', () => {
  const offered = () => {
    const state = newGame(1);
    state.day = 40;
    state.buyout = { offer: { day: 31, untilDay: 123, price: 900_000, earnings: 90_000, years: 10 }, declined: 2, nextDay: 0, market: { mood: 'cold', tenths: 73, closesLeft: 4 } };
    return state;
  };

  it('keep an open offer and a sale', () => {
    const state = offered();
    expect(deserialize(serialize(state)).buyout).toEqual(state.buyout);
    applyCommand(state, { type: 'acceptBuyout' });
    expect(deserialize(serialize(state)).gameOver).toEqual(state.gameOver);
  });

  it('from before the company could be sold load with no offer', () => {
    const raw = JSON.parse(serialize(newGame(1))) as Record<string, unknown>;
    delete raw.buyout;
    const loaded = deserialize(JSON.stringify(raw));
    expect(loaded.buyout).toEqual(newBuyout());
    expect(Object.keys(loaded)).toEqual(Object.keys(newGame(1)));
  });

  it('from before the market moved load with an ordinary one, and keep their offer', () => {
    const raw = JSON.parse(serialize(offered())) as Record<string, Record<string, unknown>>;
    delete raw.buyout!.market;
    delete raw.rng!.market;
    const loaded = deserialize(JSON.stringify(raw));
    expect(loaded.buyout).toEqual({ ...newBuyout(), offer: offered().buyout.offer, declined: 2 });
    expect(loaded.rng).toEqual(newGame(1).rng);
    expect(Object.keys(loaded.rng)).toEqual(Object.keys(newGame(1).rng));
  });

  it('are refused when the offer or the sale makes no sense', () => {
    const broken = (edit: (raw: GameState) => void) => {
      const raw = JSON.parse(serialize(offered())) as GameState;
      edit(raw);
      return () => deserialize(JSON.stringify(raw));
    };
    expect(broken((s) => (s.buyout.offer!.price = 0))).toThrow(/buyout.offer.price/);
    expect(broken((s) => (s.buyout.offer!.day = 41))).toThrow(/buyout.offer.day/);
    expect(broken((s) => (s.buyout.offer!.untilDay = 30))).toThrow(/untilDay/);
    expect(broken((s) => (s.buyout.market.tenths = 300))).toThrow(/buyout.market.tenths/);
    expect(broken((s) => (s.buyout.market.mood = 'wild' as never))).toThrow(/buyout.market.mood/);
    expect(broken((s) => (s.gameOver = { day: 40, reason: 'sold', message: 'Sold' }))).toThrow(/gameOver.sale/);
    expect(broken((s) => (s.gameOver = { day: 40, reason: 'sold', message: 'Sold', sale: { price: 10, debt: 2, cash: 3, investor: 5, takeHome: 7 } }))).toThrow(/takeHome/);
    expect(broken((s) => (s.gameOver = { day: 40, reason: 'insolvent', message: 'x', sale: { price: 1, debt: 0, cash: 0, investor: 0, takeHome: 1 } }))).toThrow(/only on a company/);
  });
});
