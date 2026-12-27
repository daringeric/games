// Raising money to grow: near a sale the investor (or a first one) offers to
// put more in, for a bigger part of the company at what it is worth that day,
// so it can open the next town instead of being sold.
//
// The value is what an owner would be left with today (companyValue: price
// and cash, less the loans), so nobody loses by the deal itself: the player
// owns less of a company that is worth more by the money that came in. What
// it costs shows at the sale: the smaller part, and the yearly return they
// want on it, which is higher for a bigger share of what the company is worth.
// Pure but for the command.

import { BUYOUT_FLOW_MONTHS, INVESTOR_RETURN_BPS, RAISE_LIT_SHARE, RAISE_MIN, RAISE_OWNER_KEEPS_BPS, RAISE_RATES, RAISE_STEP, RAISE_VALUE_SHARE } from './balance';
import { buyoutChecks, companyValue, declineBuyout } from './buyout';
import { formatMoney, postEntry } from './finance';
import { WHOLE_BPS } from './investor';
import { townName } from './region';
import { openTownIds } from './towns';
import type { CommandResult, GameState } from './types';

/** The rate for amounts up to `upTo` (and over the step before). */
export interface RaiseRate {
  /** The yearly return they want, hundredths of a percent. */
  bps: number;
  /** Whole dollars, a whole RAISE_STEP. */
  upTo: number;
}

/** Why an investor puts nothing in today. */
export type RaiseBar = 'over' | 'noTown' | 'openFirst' | 'light' | 'customers' | 'cashFlow' | 'worth' | 'limit';

/** What an investor would do today. */
export interface RaiseTerms {
  ok: boolean;
  /** Why not, for the player; empty when ok. */
  reason: string;
  /** What they hold the company to be worth before their money, whole dollars. */
  valuation: number;
  /** The least and the most they put in, whole RAISE_STEPs (0 and 0 when not ok). */
  min: number;
  max: number;
  /** What they want for how much, cheapest first; the last one goes up to `max` (empty when not ok). */
  rates: RaiseRate[];
  /** What they own now, hundredths of a percent. */
  ownsBps: number;
  /** What stands in the way, for whoever says it in their own words; null when ok. */
  why: RaiseBar | null;
  /** The town to light first, when `why` is 'light'. */
  town: number | null;
}

/** Rounds that bought into a running company (not the money it started with). */
function growthRounds(state: GameState): number {
  return state.investor.rounds.filter((r) => r.valuation > 0).length;
}

/** The investor's part once `amount` comes in at `valuation`: they own the new money's share of the whole, and the old parts shrink alike. */
export function ownsAfter(ownsBps: number, valuation: number, amount: number): number {
  return WHOLE_BPS - Math.round(((WHOLE_BPS - ownsBps) * valuation) / (valuation + amount));
}

/**
 * Whether an investor would put money in, and how much. They want what a
 * buyer wants, but earlier: every town RAISE_LIT_SHARE lit, customers paying,
 * and the business paying for itself. There must be a town left to open; the
 * money of an earlier round must have opened its town first; and the player
 * keeps at least RAISE_OWNER_KEEPS_BPS of the company.
 */
export function raiseTerms(state: GameState): RaiseTerms {
  const ownsBps = state.investor.rounds.at(-1)?.ownsBps ?? 0;
  const { net: valuation } = companyValue(state);
  const no = (why: RaiseBar, reason: string, town: number | null = null): RaiseTerms => ({ ok: false, reason, valuation, min: 0, max: 0, rates: [], ownsBps, why, town });
  if (state.gameOver) return no('over', 'The game is over');
  if (openTownIds(state).length === 0) return no('noTown', 'There is no town left to open around here');
  if (growthRounds(state) > state.towns.length) return no('openFirst', 'Open the next town with the money you raised first');
  const [lit, revenue, cashFlow] = buyoutChecks(state);
  if (lit && lit.value < RAISE_LIT_SHARE) {
    const place = state.towns.length > 0 ? townName(state, lit.town ?? state.town) : 'the town';
    return no('light', `Light ${Math.round(RAISE_LIT_SHARE * 100)}% of ${place} first`, lit.town ?? state.town);
  }
  if (!revenue?.ok) return no('customers', 'Win paying customers first');
  if (!cashFlow?.ok) return no('cashFlow', `Earn more than you spend over ${BUYOUT_FLOW_MONTHS} months first`);
  const byValue = valuation * RAISE_VALUE_SHARE;
  if (byValue < RAISE_MIN) return no('worth', 'The company is worth too little yet');
  const byOwner = (valuation * (WHOLE_BPS - ownsBps)) / RAISE_OWNER_KEEPS_BPS - valuation;
  const max = Math.floor(Math.min(byValue, byOwner) / RAISE_STEP) * RAISE_STEP;
  if (max < RAISE_MIN) return no('limit', 'The investor’s stake is already at the limit');
  return { ok: true, reason: '', valuation, min: RAISE_MIN, max, rates: ratesFor(valuation, max), ownsBps, why: null, town: null };
}

/** RAISE_RATES in dollars for a company worth `valuation`, up to `max`; without the ones that would only be for less than the least they put in. */
function ratesFor(valuation: number, max: number): RaiseRate[] {
  const rates: RaiseRate[] = [];
  for (const { share, bps } of RAISE_RATES) {
    const upTo = Math.min(max, Math.floor((valuation * share) / RAISE_STEP) * RAISE_STEP);
    if (upTo >= RAISE_MIN && upTo > (rates.at(-1)?.upTo ?? 0)) rates.push({ bps, upTo });
  }
  return rates;
}

/** One amount on the slider. */
export interface RaiseQuote {
  amount: number;
  /** What the investor owns before and after, hundredths of a percent. */
  ownsBps: number;
  afterBps: number;
  /** The yearly return they want on it, hundredths of a percent. */
  returnBps: number;
}

/** The yearly return they want on a round of `amount`. */
export function returnFor(terms: Pick<RaiseTerms, 'rates'>, amount: number): number {
  return (terms.rates.find((r) => amount <= r.upTo) ?? terms.rates.at(-1))?.bps ?? INVESTOR_RETURN_BPS;
}

export function quoteRaise(terms: RaiseTerms, amount: number): RaiseQuote {
  return { amount, ownsBps: terms.ownsBps, afterBps: ownsAfter(terms.ownsBps, terms.valuation, amount), returnBps: returnFor(terms, amount) };
}

/** raiseMoney command: the money comes in at today's terms. An open offer to buy the company is turned down. */
export function raiseMoney(state: GameState, amount: number): CommandResult {
  const terms = raiseTerms(state);
  if (!terms.ok) return { ok: false, reason: terms.reason };
  if (!Number.isInteger(amount) || amount % RAISE_STEP !== 0 || amount < terms.min || amount > terms.max) {
    return { ok: false, reason: `The investor puts in ${formatMoney(terms.min)} to ${formatMoney(terms.max)}, in steps of ${formatMoney(RAISE_STEP)}` };
  }
  const { afterBps, returnBps } = quoteRaise(terms, amount);
  state.investor.rounds.push({ day: state.day, amount, valuation: terms.valuation, ownsBps: afterBps, returnBps });
  postEntry(state, 'investment', amount, `Investor: now owns ${Math.round(afterBps / 100)}%, wants ${returnBps / 100}% a year`);
  if (state.buyout.offer) declineBuyout(state);
  return { ok: true, cost: -amount };
}
