// Paying for the next town, three ways: the company's own cash, a bank loan,
// or an investor's money (raising.ts). Each has its price: cash is gone from
// the town already being built, a loan is paid back every month, an investor
// takes a part of the company and wants a yearly return when it is sold.
//
// What each way would bring today; the money itself comes with its own
// command (takeTermLoan, raiseMoney) just before openTown. Pure.

import { BANK_PREFILL_HEADROOM, RAISE_STEP, TERM_LOAN_MIN, TERM_LOAN_YEARS, TOWN_OPEN_COST } from './balance';
import { maxSafeTermLoan, termCapacity, trailingArr } from './debt';
import { formatMoney } from './finance';
import { raiseTerms } from './raising';
import type { GameState, TermYears } from './types';

export type PayWay = 'cash' | 'loan' | 'investor';

/** The loan for a town is the longest on offer: the smallest payments while nobody there pays yet. */
export const TOWN_LOAN_YEARS: TermYears = TERM_LOAN_YEARS.reduce((a, b) => (b > a ? b : a));
const TOWN_LOAN_STEP = 10_000;

/** One way to pay, today. */
export interface PayTerms {
  way: PayWay;
  ok: boolean;
  /** Why not, for the player; empty when ok. */
  reason: string;
  /** The least and the most it brings, and the steps between; all 0 for cash, which is there already. */
  min: number;
  max: number;
  step: number;
  /** A sensible amount to start from. */
  start: number;
}

const no = (way: PayWay, reason: string): PayTerms => ({ way, ok: false, reason, min: 0, max: 0, step: 0, start: 0 });

function cashTerms(state: GameState): PayTerms {
  const short = TOWN_OPEN_COST - state.finance.cash;
  if (short > 0) return no('cash', `You have ${formatMoney(state.finance.cash)}, ${formatMoney(short)} short`);
  return { way: 'cash', ok: true, reason: '', min: 0, max: 0, step: 0, start: 0 };
}

/** At least what the cash falls short of opening the town, at most what keeps the company inside the bank's limits; starting with room to spare. */
function loanTerms(state: GameState): PayTerms {
  const steps = (amount: number) => Math.floor(amount / TOWN_LOAN_STEP) * TOWN_LOAN_STEP;
  const { covenant, acceleration } = state.debt;
  if (acceleration !== null) return no('loan', 'The bank has called your loans');
  if (covenant.stage === 'frozen') return no('loan', 'The bank has stopped your borrowing for now');
  if (trailingArr(state) <= 0) return no('loan', 'The bank lends once customers are paying you');
  if (termCapacity(state) === 0) return no('loan', 'You have borrowed all the bank will lend for now');
  const max = steps(maxSafeTermLoan(state, TOWN_LOAN_YEARS));
  const min = Math.max(TERM_LOAN_MIN, Math.ceil((TOWN_OPEN_COST - state.finance.cash) / TOWN_LOAN_STEP) * TOWN_LOAN_STEP);
  if (max < TERM_LOAN_MIN) return no('loan', 'Another loan would break the bank’s limits');
  if (max < min) return no('loan', `The bank would lend ${formatMoney(max)}, too little to open a town`);
  const roomy = steps(maxSafeTermLoan(state, TOWN_LOAN_YEARS, BANK_PREFILL_HEADROOM));
  return { way: 'loan', ok: true, reason: '', min, max, step: TOWN_LOAN_STEP, start: Math.min(max, Math.max(min, roomy)) };
}

/** Starting at the most they put in at their lowest rate. */
function investorTerms(state: GameState): PayTerms {
  const { ok, reason, min, max, rates } = raiseTerms(state);
  if (!ok) return no('investor', reason);
  return { way: 'investor', ok, reason, min, max, step: RAISE_STEP, start: rates[0]?.upTo ?? min };
}

/** The three ways, always in the same order. */
export function payTerms(state: GameState): [cash: PayTerms, loan: PayTerms, investor: PayTerms] {
  return [cashTerms(state), loanTerms(state), investorTerms(state)];
}

/** What is left to build with once the town is open, with `money` brought in for it. */
export function leftToBuild(state: GameState, money: number): number {
  return state.finance.cash + money - TOWN_OPEN_COST;
}
