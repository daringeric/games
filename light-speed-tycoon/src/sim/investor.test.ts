// The investor (investor.ts): who owns what from day 0, how a sale is shared
// out, and the yearly return; and raising more money to grow (raising.ts).

import { describe, expect, it } from 'vitest';
import { DIFFICULTY_LEVELS, INVESTOR_RETURN_BPS, RAISE_LIT_SHARE, RAISE_MIN, RAISE_OWNER_KEEPS_BPS, RAISE_RATES, RAISE_STEP, RAISE_VALUE_SHARE, TOWN_OPEN_COST } from './balance';
import { companyValue, townHomes } from './buyout';
import { applyCommand, newGame, runDays, tick } from './game';
import { investedMoney, investorShare, newInvestor, promisedMoney, splitSale, WHOLE_BPS, yearlyReturn } from './investor';
import { operatingCashFlow } from './metrics';
import { getService } from './network';
import { ownsAfter, quoteRaise, raiseTerms, returnFor } from './raising';
import { deserialize, serialize } from './save';
import type { GameState, InvestmentRound, MonthlyReport } from './types';

const YEAR = 365;
const with$ = (day: number, ...rounds: Partial<InvestmentRound>[]) => ({ day, investor: { rounds: rounds.map((r) => ({ day: 0, amount: 100_000, valuation: 0, ownsBps: 5_000, returnBps: 800, ...r })) } });

const month = (revenue: number, costs: number) => ({ totals: { revenue, overhead: -costs }, net: revenue - costs, debt: null }) as unknown as MonthlyReport;

/** A company an investor would back: `share` of the town lit, $20,000 a month left over, on day 400. */
function near(share = 0.7, difficulty: Parameters<typeof newGame>[1] = {}): GameState {
  const state = newGame(1, difficulty);
  state.finance.reports = Array.from({ length: 12 }, () => month(50_000, 30_000));
  state.day = 400;
  getService(state).passings = Math.ceil(townHomes(state).total * share);
  return state;
}

describe('who owns a new company', () => {
  it('an investor, when the money is theirs; the player, when it is their own savings', () => {
    for (const level of DIFFICULTY_LEVELS) {
      const state = newGame(1, { difficulty: level.id });
      expect(investorShare(state)).toBe(level.investorBps / WHOLE_BPS);
      expect(investedMoney(state)).toBe(level.investorBps > 0 ? level.startCash : 0);
      expect(state.finance.cash).toBe(level.startCash);
    }
    expect(newInvestor('shoestring')).toEqual({ rounds: [] });
    expect(newInvestor('seed').rounds).toEqual([{ day: 0, amount: 750_000, valuation: 0, ownsBps: 5_000, returnBps: 800 }]);
  });

  it('gives up more of it the easier the start', () => {
    const parts = DIFFICULTY_LEVELS.map((l) => l.investorBps);
    expect([...parts].sort((a, b) => b - a)).toEqual(parts);
  });
});

describe('a sale', () => {
  it('gives the investor their part when that is more than they were promised', () => {
    expect(splitSale(with$(YEAR, {}), 1_000_000)).toEqual({ investor: 500_000, owner: 500_000, part: 500_000, promised: 108_000, topUp: 0 });
  });

  it('makes up what was promised out of the player’s part, but only as far as it goes', () => {
    expect(splitSale(with$(YEAR, {}), 150_000)).toEqual({ investor: 108_000, owner: 42_000, part: 75_000, promised: 108_000, topUp: 33_000 });
    expect(splitSale(with$(YEAR, {}), 90_000)).toMatchObject({ investor: 90_000, owner: 0 });
  });

  it('owes the investor nothing when the loans take it all', () => {
    expect(splitSale(with$(YEAR, {}), -20_000)).toMatchObject({ investor: 0, owner: -20_000, topUp: 0 });
  });

  it('is all the player’s without an investor', () => {
    expect(splitSale({ day: 900, investor: { rounds: [] } }, 700_000)).toEqual({ investor: 0, owner: 700_000, part: 0, promised: 0, topUp: 0 });
  });

  it('adds up in the company’s value and in the sale itself, to the dollar', () => {
    const state = near(1);
    const value = companyValue(state);
    expect(value.investor + value.takeHome).toBe(value.net);
    expect(value.net).toBe(value.price + value.cash - value.debt);
    state.buyout.offer = { day: 400, untilDay: 492, price: 3_333_333, earnings: 300_000, years: 11, built: 0 };
    expect(applyCommand(state, { type: 'acceptBuyout' }).ok).toBe(true);
    const sale = state.gameOver!.sale!;
    expect(sale.investor).toBe(Math.round((sale.price + sale.cash - sale.debt) / 2));
    expect(sale.takeHome).toBe(sale.price + sale.cash - sale.debt - sale.investor);
  });
});

describe('the promise', () => {
  it('grows every year on the year before, and by the day within one', () => {
    expect(INVESTOR_RETURN_BPS).toBe(800);
    expect(promisedMoney(with$(0, {}))).toBe(100_000);
    expect(promisedMoney(with$(2 * YEAR, {}))).toBe(116_640);
    expect(promisedMoney(with$(YEAR + 73, {}))).toBe(Math.round(108_000 * 1.016));
  });

  it('counts each round from the day its money came in', () => {
    expect(promisedMoney(with$(2 * YEAR, {}, { day: YEAR, amount: 200_000, valuation: 1 }))).toBe(116_640 + 216_000);
  });

  it('grows each round at its own yearly return', () => {
    expect(promisedMoney(with$(YEAR, {}, { amount: 1_200_000, valuation: 1, returnBps: 1_200 }))).toBe(108_000 + 1_344_000);
  });
});

describe('the yearly return', () => {
  it('is the rate that turns the money put in into the money paid out', () => {
    const state = with$(3 * YEAR, {}, { day: YEAR, amount: 200_000, valuation: 1 });
    expect(yearlyReturn(state, promisedMoney(state))).toBeCloseTo(INVESTOR_RETURN_BPS / WHOLE_BPS, 4);
    expect(yearlyReturn(state, 300_000)).toBeCloseTo(0, 6);
    expect(yearlyReturn(state, 150_000)!).toBeLessThan(-0.2);
    expect(yearlyReturn(state, 0)).toBe(-1);
  });

  it('says nothing in the first year, or without an investor', () => {
    expect(yearlyReturn(with$(YEAR - 1, {}), 500_000)).toBeNull();
    expect(yearlyReturn({ day: 4_000, investor: { rounds: [] } }, 500_000)).toBeNull();
  });
});

describe('raising money to grow', () => {
  it('waits for most of the town, customers, and a business that pays for itself', () => {
    expect(raiseTerms(near())).toMatchObject({ ok: true, reason: '', min: RAISE_MIN });
    expect(raiseTerms(near(RAISE_LIT_SHARE - 0.01)).reason).toBe('Light 60% of the town first');
    const losing = near();
    losing.finance.reports.push(month(20_000, 90_000));
    expect(raiseTerms(losing).reason).toBe('Earn more than you spend over 3 months first');
    const empty = near();
    empty.finance.reports.push(month(0, 1_000));
    expect(raiseTerms(empty).reason).toBe('Win paying customers first');
    expect(raiseTerms(newGame(1))).toMatchObject({ ok: false, min: 0, max: 0 });
  });

  it('values the company at what a sale would leave today, and leaves nobody poorer that day', () => {
    const state = near();
    const { net, takeHome } = companyValue(state);
    const terms = raiseTerms(state);
    expect(terms.valuation).toBe(net);
    expect(terms.max).toBeLessThanOrEqual(net * RAISE_VALUE_SHARE);
    expect(terms.max % RAISE_STEP).toBe(0);
    expect(applyCommand(state, { type: 'raiseMoney', amount: terms.max })).toEqual({ ok: true, cost: -terms.max });
    const after = companyValue(state);
    expect(after.net).toBe(net + terms.max);
    // To the hundredth of a percent the parts are kept in.
    expect(Math.abs(after.takeHome - takeHome)).toBeLessThanOrEqual(after.net / WHOLE_BPS);
    expect(state.investor.rounds.at(-1)).toEqual({ day: 400, amount: terms.max, valuation: net, ownsBps: quoteRaise(terms, terms.max).afterBps, returnBps: 1_000 });
  });

  it('gives the new money its share of the whole, and shrinks the old parts alike', () => {
    expect(ownsAfter(0, 300_000, 100_000)).toBe(2_500);
    expect(ownsAfter(5_000, 300_000, 100_000)).toBe(6_250);
  });

  it('costs a higher yearly return for a bigger share of what the company is worth, and never under what the first money was promised', () => {
    const state = near();
    const terms = raiseTerms(state);
    expect(terms.rates.map((r) => r.bps)).toEqual(RAISE_RATES.map((r) => r.bps));
    terms.rates.forEach(({ bps, upTo }, i) => {
      expect(bps).toBeGreaterThanOrEqual(INVESTOR_RETURN_BPS);
      expect(upTo % RAISE_STEP).toBe(0);
      expect(upTo).toBeLessThanOrEqual(terms.valuation * RAISE_RATES[i]!.share);
      expect(upTo + RAISE_STEP).toBeGreaterThan(terms.valuation * RAISE_RATES[i]!.share);
      expect([returnFor(terms, upTo), returnFor(terms, upTo + RAISE_STEP)]).toEqual([bps, RAISE_RATES[i + 1]?.bps ?? bps]);
    });
    expect(terms.rates.at(-1)!.upTo).toBe(terms.max);
    // The same million is dear for a small company and cheap for a big one.
    const big = near();
    big.finance.cash = 9_000_000;
    expect(quoteRaise(raiseTerms(big), terms.max).returnBps).toBe(INVESTOR_RETURN_BPS);
    applyCommand(state, { type: 'raiseMoney', amount: RAISE_MIN });
    expect(state.investor.rounds.map((r) => r.returnBps)).toEqual([800, 800]);
  });

  it('has no rate for less than the least they put in, or for more than they may own', () => {
    const small = near();
    small.finance.cash += 500_000 - companyValue(small).net;
    expect(raiseTerms(small)).toMatchObject({ valuation: 500_000, max: 250_000, rates: [{ bps: 900, upTo: 200_000 }, { bps: 1_000, upTo: 250_000 }] });
    const nearlyTheirs = near();
    nearlyTheirs.investor.rounds[0]!.ownsBps = 7_000;
    const terms = raiseTerms(nearlyTheirs);
    expect(terms.rates).toEqual([{ bps: 800, upTo: terms.max }]);
  });

  it('always leaves the player a quarter of the company', () => {
    const state = near();
    state.investor.rounds[0]!.ownsBps = 7_000;
    const terms = raiseTerms(state);
    expect(terms.ok).toBe(true);
    expect(quoteRaise(terms, terms.max).afterBps).toBeLessThanOrEqual(WHOLE_BPS - RAISE_OWNER_KEEPS_BPS);
    expect(quoteRaise(terms, terms.max + RAISE_STEP).afterBps).toBeGreaterThan(WHOLE_BPS - RAISE_OWNER_KEEPS_BPS);
    state.investor.rounds[0]!.ownsBps = WHOLE_BPS - RAISE_OWNER_KEEPS_BPS;
    expect(raiseTerms(state)).toMatchObject({ reason: 'The investor’s stake is already at the limit', why: 'limit' });
    // Owing more than it is worth is the bigger trouble.
    state.finance.cash = -9_000_000;
    expect(raiseTerms(state)).toMatchObject({ ok: false, reason: 'The company is worth too little yet' });
  });

  it('takes whole steps between the least and the most, and nothing else', () => {
    const state = near();
    const { min, max } = raiseTerms(state);
    const before = serialize(state);
    for (const amount of [min - RAISE_STEP, max + RAISE_STEP, min + 1, Number.NaN, Number.POSITIVE_INFINITY]) expect(applyCommand(state, { type: 'raiseMoney', amount }).ok, String(amount)).toBe(false);
    expect(applyCommand(state, { type: 'raiseMoney' } as never).ok).toBe(false);
    expect(serialize(state)).toBe(before);
  });

  it('is money in, not money earned', () => {
    const state = newGame(3);
    runDays(state, 40);
    const { cash } = state.finance;
    state.finance.reports = Array.from({ length: 12 }, () => month(50_000, 30_000));
    getService(state).passings = Math.ceil(townHomes(state).total * 0.7);
    expect(applyCommand(state, { type: 'raiseMoney', amount: 300_000 }).ok).toBe(true);
    expect(state.finance.cash).toBe(cash + 300_000);
    const { length } = state.finance.reports;
    while (state.finance.reports.length === length) tick(state);
    const report = state.finance.reports.at(-1)!;
    expect(report.totals.investment).toBe(300_000);
    expect(operatingCashFlow(report)).toBeLessThan(0);
  });

  it('turns down an open offer, and comes again only once the money has opened a town', () => {
    const state = near(0.9);
    state.buyout.offer = { day: 400, untilDay: 492, price: 3_000_000, earnings: 240_000, years: 11, built: 0 };
    expect(applyCommand(state, { type: 'raiseMoney', amount: RAISE_MIN }).ok).toBe(true);
    expect(state.buyout).toMatchObject({ offer: null, declined: 1 });
    expect(raiseTerms(state).reason).toBe('Open the next town with the money you raised first');
    expect(applyCommand(state, { type: 'openTown', town: 1 })).toMatchObject({ ok: true, cost: TOWN_OPEN_COST });
    // The new town is dark: that one comes first now.
    expect(raiseTerms(state).reason).toMatch(/^Light 60% of .+ first$/);
  });

  it('works for a company started on savings: their first investor', () => {
    const state = near(0.7, { difficulty: 'bootstrapped' });
    const { valuation, ownsBps } = raiseTerms(state);
    expect(ownsBps).toBe(0);
    expect(applyCommand(state, { type: 'raiseMoney', amount: 400_000 }).ok).toBe(true);
    expect(investorShare(state)).toBeCloseTo(400_000 / (valuation + 400_000), 3);
  });
});

describe('saves', () => {
  const raw = (state: GameState) => JSON.parse(serialize(state)) as Record<string, any>;
  /** A second round on day 0: near()'s reports are too bare to save. */
  const twice = (): GameState => {
    const state = newGame(1);
    state.investor.rounds.push({ day: 0, amount: 1_250_000, valuation: 2_500_000, ownsBps: 6_667, returnBps: 1_200 });
    return state;
  };

  it('keep the rounds', () => {
    const state = twice();
    expect(deserialize(serialize(state)).investor).toEqual(state.investor);
  });

  it('from before bigger amounts cost more are at the first rate', () => {
    const old = raw(twice());
    for (const r of old.investor.rounds) delete r.returnBps;
    expect(deserialize(JSON.stringify(old)).investor.rounds.map((r) => r.returnBps)).toEqual([800, 800]);
    for (const returnBps of [799, 10_001, 900.5, '800', null]) {
      const bad = raw(twice());
      bad.investor.rounds[1].returnBps = returnBps;
      expect(() => deserialize(JSON.stringify(bad)), String(returnBps)).toThrow();
    }
  });

  it('from before the money had an owner get their level’s investor, and a word about it', () => {
    const old = raw(newGame(1, { difficulty: 'angel' }));
    delete old.investor;
    const loaded = deserialize(JSON.stringify(old));
    expect(loaded.investor).toEqual(newInvestor('angel'));
    expect(Object.keys(loaded)).toEqual(Object.keys(newGame(1)));
    expect(loaded.notices.at(-1)).toMatchObject({ kind: 'rulesUpdated', message: expect.stringContaining('owns 60% of') });
    const own = raw(newGame(1, { difficulty: 'bootstrapped' }));
    delete own.investor;
    expect(deserialize(JSON.stringify(own)).investor).toEqual({ rounds: [] });
    expect(deserialize(JSON.stringify(own)).notices).toEqual([]);
  });

  it('of a company already sold stay as they were', () => {
    const state = newGame(1);
    state.buyout.offer = { day: 0, untilDay: 92, price: 900_000, earnings: 90_000, years: 10, built: 0 };
    applyCommand(state, { type: 'acceptBuyout' });
    expect(deserialize(serialize(state)).gameOver!.sale).toEqual({ price: 900_000, debt: 0, cash: 750_000, investor: 825_000, takeHome: 825_000 });
    const old = raw(state);
    delete old.investor;
    delete old.gameOver.sale.investor;
    old.gameOver.sale.takeHome = 1_650_000;
    const loaded = deserialize(JSON.stringify(old));
    expect(loaded.gameOver!.sale).toEqual({ price: 900_000, debt: 0, cash: 750_000, investor: 0, takeHome: 1_650_000 });
    expect(loaded.investor).toEqual({ rounds: [] });
  });

  it('are refused when the rounds make no sense', () => {
    const broken = (edit: (rounds: InvestmentRound[]) => void) => () => {
      const save = raw(twice());
      edit(save.investor.rounds);
      return deserialize(JSON.stringify(save));
    };
    expect(broken(() => undefined)).not.toThrow();
    expect(broken((r) => (r[1]!.day = 1))).toThrow(/investor.rounds\[1\].day/);
    expect(broken((r) => (r[0]!.amount = 0))).toThrow(/investor.rounds\[0\].amount/);
    expect(broken((r) => (r[1]!.valuation = 0))).toThrow(/investor.rounds\[1\].valuation/);
    expect(broken((r) => (r[1]!.ownsBps = 4_000))).toThrow(/investor.rounds\[1\].ownsBps/);
    expect(broken((r) => (r[1]!.ownsBps = 10_001))).toThrow(/investor.rounds\[1\].ownsBps/);
  });
});
