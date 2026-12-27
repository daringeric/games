// Belle running the marketing (autoMarketing.ts): how much she spends and why,
// handing it to her and taking it back, area pushes off or suggested,
// and what a year of her brings next to a mix nobody touches.

import { describe, expect, it } from 'vitest';
import { snoozeAdvice } from './advisor';
import { bestPush, planSpend, pushKey } from './autoMarketing';
import { BELLE_CASH_SHARE, MARKETING_MAX_PER_MONTH } from './balance';
import { applyCommand, runDays } from './game';
import { currentMix, marketingImpact, mixTotal } from './marketing';
import { subscriberUnits } from './sales';
import { addLivePlant, makeGridCity, makeTestState } from './testing/fixtures';
import type { CabinetId, Command, GameState } from './types';

/** A 6x6 town lit from the CO on day 100, nobody signed up. */
function litTown(budget = 3_000): { state: GameState; cabinet: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 6, rows: 6, coAt: [3, 3] }));
  state.day = 100;
  const cabinet = addLivePlant(state, { splitters: 8 }) as CabinetId;
  state.finance.cash = 1_000_000;
  send(state, { type: 'setMarketing', perMonth: budget });
  return { state, cabinet };
}

function send(state: GameState, command: Command): void {
  const result = applyCommand(state, command);
  expect(result.ok ? '' : result.reason).toBe('');
}

const orders = (state: GameState) => state.marketing.orders;
const pushes = (state: GameState) => state.marketing.log.filter((d) => d.kind === 'push');

describe('how much is worth spending', () => {
  it('is nothing with no street lit, or with no cash', () => {
    const dark = makeTestState(makeGridCity({ cols: 4, rows: 4, coAt: [2, 2] }));
    orders(dark).budget = 1_000;
    expect(planSpend(dark)).toEqual({ spend: 0, why: 'dark' });
    const { state } = litTown();
    state.finance.cash = -1;
    expect(planSpend(state)).toEqual({ spend: 0, why: 'cash' });
  });

  it('stays within the budget and a share of the cash, and says which held it back', () => {
    const { state } = litTown(300);
    expect(planSpend(state)).toEqual({ spend: 300, why: 'full' });
    state.finance.cash = 200 / BELLE_CASH_SHARE;
    expect(planSpend(state)).toEqual({ spend: 200, why: 'cash' });
    state.finance.cash = 1_000_000;
    orders(state).ahead = 200;
    expect(planSpend(state)).toEqual({ spend: 100, why: 'push' });
  });

  it('holds the rest back once more would not pay for itself', () => {
    const { state } = litTown(MARKETING_MAX_PER_MONTH);
    const { spend, why } = planSpend(state);
    expect(spend).toBeGreaterThan(0);
    expect(spend).toBeLessThan(MARKETING_MAX_PER_MONTH);
    expect(why).toBe('pays');
  });
});

describe('who runs it', () => {
  it('plans the rest of the month as soon as Belle has it, within the budget she was given', () => {
    const { state } = litTown(MARKETING_MAX_PER_MONTH);
    send(state, { type: 'setMarketingOrders', runs: true });
    expect(orders(state)).toMatchObject({ runs: true, budget: MARKETING_MAX_PER_MONTH });
    const spent = state.sales.marketingPerMonth;
    expect(spent).toBeLessThan(MARKETING_MAX_PER_MONTH);
    expect(mixTotal(currentMix(state))).toBe(spent);
    expect(state.marketing.log.find((d) => d.kind === 'spend')).toMatchObject({ from: MARKETING_MAX_PER_MONTH, to: spent, why: 'pays' });
    // A smaller budget holds from today.
    send(state, { type: 'setMarketing', perMonth: 200 });
    expect(state.sales.marketingPerMonth).toBeLessThanOrEqual(200);
    expect(orders(state)).toMatchObject({ runs: true, budget: 200 });
  });

  it('goes back to the player with today’s spending, and keeps her budget for when she has it again', () => {
    const { state } = litTown(MARKETING_MAX_PER_MONTH);
    send(state, { type: 'setMarketingOrders', runs: true });
    const spent = state.sales.marketingPerMonth;
    send(state, { type: 'setMarketingOrders', runs: false });
    expect(orders(state)).toMatchObject({ runs: false, budget: MARKETING_MAX_PER_MONTH });
    expect(state.sales.marketingPerMonth).toBe(spent);
    send(state, { type: 'setMarketingOrders', runs: true });
    expect(orders(state)).toMatchObject({ runs: true, budget: MARKETING_MAX_PER_MONTH });
    expect(state.sales.marketingPerMonth).toBe(spent);
    send(state, { type: 'setMarketingMix', mix: { hangers: 0, mail: 500, social: 0, radio: 0, events: 0 } });
    expect(orders(state)).toMatchObject({ runs: false, budget: 500 });
  });

  it('turns down orders that make no sense, and changes nothing', () => {
    const { state } = litTown();
    const before = structuredClone(state.marketing);
    for (const command of [{ type: 'setMarketingOrders', runs: 'yes' }, { type: 'setMarketingOrders', pushes: 'always' }] as unknown as Command[]) {
      expect(applyCommand(state, command).ok).toBe(false);
    }
    send(state, { type: 'setMarketingOrders', runs: true });
    expect(applyCommand(state, { type: 'setMarketing', perMonth: MARKETING_MAX_PER_MONTH + 1 }).ok).toBe(false);
    expect(orders(state).budget).toBe(before.orders.budget);
  });

  it('starts by herself once the first street is lit', () => {
    const state = makeTestState(makeGridCity({ cols: 6, rows: 6, coAt: [3, 3] }));
    state.finance.cash = 1_000_000;
    send(state, { type: 'setMarketing', perMonth: 1_000 });
    send(state, { type: 'setMarketingOrders', runs: true });
    runDays(state, 20);
    expect(state.sales.marketingPerMonth).toBe(0);
    addLivePlant(state, { splitters: 8 });
    runDays(state, 8);
    expect(state.sales.marketingPerMonth).toBeGreaterThan(0);
  });
});

describe('area pushes', () => {
  it('are only ever suggested', () => {
    for (const mode of ['off', 'ask'] as const) {
      const { state, cabinet } = litTown();
      send(state, { type: 'setMarketingOrders', runs: true, pushes: mode });
      expect(bestPush(state)?.quote.cabinet, mode).toBe(cabinet);
      runDays(state, 40);
      expect(pushes(state), mode).toEqual([]);
    }
  });

  it('put off, are not suggested again until then', () => {
    const { state, cabinet } = litTown();
    expect(bestPush(state)).not.toBeNull();
    expect(snoozeAdvice(state, pushKey(cabinet)).ok).toBe(true);
    expect(bestPush(state)).toBeNull();
  });
});

describe('a year of Belle', () => {
  it('wins customers for no more each than the same budget on a mix nobody touches', () => {
    const run = (runs: boolean) => {
      const { state } = litTown(4_000);
      if (runs) send(state, { type: 'setMarketingOrders', runs: true });
      runDays(state, 365);
      return { customers: subscriberUnits(state), spend: marketingImpact(state).spend };
    };
    const belle = run(true);
    const left = run(false);
    expect(belle.spend).toBeLessThan(0.8 * left.spend);
    expect(belle.spend / belle.customers).toBeLessThan(left.spend / left.customers);
    expect(belle.customers).toBeGreaterThanOrEqual(0.85 * left.customers);
  });
});
