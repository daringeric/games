// The investor: where the money a company starts with comes from. They own a
// part of it, and want a yearly return on what they put in. Nothing is paid
// until the company is sold; then they get their part of what is left after
// the loans, and never less than their money back grown at the yearly return
// each round was promised (8%, more on a big round later: raising.ts). So a
// slow company that sells for little leaves its owner less.
//
// A company started on the owner's savings has no investor until one is let
// in (raising.ts). Pure arithmetic on the state, no randomness.

import { INVESTOR_RETURN_BPS } from './balance';
import { difficultyLevel } from './company';
import type { DifficultyId, GameState, InvestmentRound, InvestorState } from './types';

/** Hundredths of a percent in a whole. */
export const WHOLE_BPS = 10_000;
const YEAR_DAYS = 365;

/** Who owns what on day 0: the level's investor, or nobody but the player. */
export function newInvestor(difficulty: DifficultyId): InvestorState {
  const { startCash, investorBps } = difficultyLevel(difficulty);
  return { rounds: investorBps > 0 ? [{ day: 0, amount: startCash, valuation: 0, ownsBps: investorBps, returnBps: INVESTOR_RETURN_BPS }] : [] };
}

/** The investor's part of the company today, 0..1. */
export function investorShare(state: Pick<GameState, 'investor'>): number {
  return (state.investor.rounds.at(-1)?.ownsBps ?? 0) / WHOLE_BPS;
}

/** What the investor has put in so far. */
export function investedMoney(state: Pick<GameState, 'investor'>): number {
  return state.investor.rounds.reduce((sum, r) => sum + r.amount, 0);
}

/** What $1 becomes in `days` at `rate` a year: compounded over whole years, in proportion for the rest. */
function growth(rate: number, days: number): number {
  let value = 1;
  let left = days;
  for (; left >= YEAR_DAYS; left -= YEAR_DAYS) value *= 1 + rate;
  return value * (1 + (rate * left) / YEAR_DAYS);
}

function grown(rounds: readonly InvestmentRound[], rateOf: (round: InvestmentRound) => number, day: number): number {
  return rounds.reduce((sum, r) => sum + r.amount * growth(rateOf(r), day - r.day), 0);
}

/** The least the investor takes from a sale on `day`: their money back, each round grown at its own yearly return. */
export function promisedMoney(state: Pick<GameState, 'investor' | 'day'>, day = state.day): number {
  return Math.round(grown(state.investor.rounds, (r) => r.returnBps / WHOLE_BPS, day));
}

/** How the money from a sale is shared out. */
export interface SaleSplit {
  /** What the investor gets: `part`, or `promised` when that is more, but never more than there is. */
  investor: number;
  /** What the owner walks away with. */
  owner: number;
  /** The investor's part of the money, by what they own. */
  part: number;
  promised: number;
  /** What the promise takes on top of `part`, out of the owner's money. */
  topUp: number;
}

/** Share out `net`: the price and the cash, less the loans. Nothing left means nothing for the investor. */
export function splitSale(state: Pick<GameState, 'investor' | 'day'>, net: number): SaleSplit {
  const promised = promisedMoney(state);
  const there = Math.max(0, net);
  const part = Math.round(there * investorShare(state));
  const investor = Math.min(there, Math.max(part, promised));
  return { investor, owner: net - investor, part, promised, topUp: investor - part };
}

/** The highest yearly return yearlyReturn looks for. */
const RETURN_MAX = 20;
const RETURN_STEPS = 50;

/**
 * The yearly return the investor makes if they are paid `payout` on `day`:
 * the rate at which everything they put in, each amount from its own day,
 * grows to it. -1 when they lose everything; null with nothing invested, or
 * less than a year after the first money came in (a yearly figure would say
 * little yet).
 */
export function yearlyReturn(state: Pick<GameState, 'investor' | 'day'>, payout: number, day = state.day): number | null {
  const { rounds } = state.investor;
  const [first] = rounds;
  if (!first || day - first.day < YEAR_DAYS) return null;
  if (payout <= 0) return -1;
  let low = -1;
  let high = RETURN_MAX;
  for (let i = 0; i < RETURN_STEPS; i++) {
    const middle = (low + high) / 2;
    if (grown(rounds, () => middle, day) < payout) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}
