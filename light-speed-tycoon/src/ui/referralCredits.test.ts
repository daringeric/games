// The Marketing panel's referral credits (referralCredits.ts), the pure part:
// what they bring, cost and are worth, in words, against the sim's quote.

import { describe, expect, it } from 'vitest';
import { REFERRAL_CREDIT } from '../sim/balance';
import { quoteReferrals } from '../sim/customers';
import { roughMoney } from '../sim/sales';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import type { CabinetId, GameState, ReferralQuote } from '../sim/types';
import { CUSTOMERS_JARGON, horizonWords } from './customersPanel';
import { formatMoney } from './format';
import { aboutCount, referralLines, REFERRALS_WHAT } from './referralCredits';

/** A 4x4 town lit from the CO with a cabinet there, half its parcels subscribed. */
function litTown(): { state: GameState; cabinet: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 4, rows: 4, coAt: [2, 2] }));
  const cabinet = addLivePlant(state, { splitters: 8 }) as CabinetId;
  state.day = 200;
  state.finance.cash = 1_000_000;
  state.sales.accounts = state.city.parcels
    .filter((p) => p.id % 2 === 0)
    .map((p) => ({ parcel: p.id, cabinet, tierUnits: { fiber500: 0, fiber1g: 1, fiber2g: 0 }, since: 0, locks: [] }));
  return { state, cabinet };
}

describe('referral credits', () => {
  const rq = (over: Partial<ReferralQuote> = {}): ReferralQuote => ({
    on: true,
    ok: true,
    reasons: [],
    referralsPerMonth: 3.2,
    costPerMonth: 3.2 * 2 * REFERRAL_CREDIT,
    extraPerMonth: 1.1,
    splitterCost: 0,
    costPerCustomer: 145,
    netValue: 480,
    pays: true,
    ...over,
  });

  it('words referral credits: what they would bring and whether turning them on (or keeping them) pays', () => {
    const lines = referralLines(false, rq());
    expect(lines).toEqual({
      on: false,
      state: 'Off',
      forecast: `About 3 referrals a month, about ${roughMoney(3.2 * 2 * REFERRAL_CREDIT)} a month in credits: about 1 more customer a month (about ${formatMoney(145)} each).`,
      verdict: `Turning them on: worth about ${roughMoney(480)} over ${horizonWords()}.`,
    });
    expect(referralLines(true, rq({ netValue: -300, pays: false })).verdict).toBe(`Keeping them on: costs about ${roughMoney(300)} more than it brings in over ${horizonWords()}.`);
    expect(referralLines(true, rq({ netValue: 10 })).verdict).toBe(`Keeping them on: about break-even over ${horizonWords()}.`);
    expect(referralLines(false, rq({ referralsPerMonth: 0, costPerMonth: 0, extraPerMonth: 0, costPerCustomer: null })).forecast).toBe(
      'Hardly any referrals expected now, so credits would cost little and bring few customers.',
    );
    expect(referralLines(true, rq()).state).toBe('On');
    // Fewer extra customers than the count's floor: never "no more customers a month (about $987 each)".
    for (const extraPerMonth of [0.011, 0.03, 0.05]) {
      const few = referralLines(false, rq({ referralsPerMonth: 0.6, costPerMonth: 30, extraPerMonth, costPerCustomer: Math.round(30 / extraPerMonth) }));
      expect(few.forecast).toBe(`About 1 referral a month, about ${roughMoney(30)} a month in credits: almost all would have joined anyway.`);
      expect(few.forecast).not.toMatch(/no more customers|each\)/);
    }
    // A few dollars of credits never round to "about $0".
    expect(referralLines(false, rq({ referralsPerMonth: 0.07, costPerMonth: 3.7, extraPerMonth: 0.01, costPerCustomer: 370 })).forecast).toBe(
      'Less than one referral a month, a few dollars a month in credits: almost all would have joined anyway.',
    );
    const { state } = litTown();
    const real = referralLines(state.customers.referrals, quoteReferrals(state, true));
    expect(real.state).toBe(state.customers.referrals ? 'On' : 'Off');
  });

  it('uses no jargon', () => {
    const { state } = litTown();
    const lines = referralLines(false, quoteReferrals(state, true));
    for (const text of [lines.forecast, lines.verdict, REFERRALS_WHAT, aboutCount(3)]) expect(text, text).not.toMatch(CUSTOMERS_JARGON);
  });
});
