// Words about the investor and what they want back (sim/investor.ts), shared
// by the windows and by what Preston says. No DOM.

import { INVESTOR_RETURN_BPS } from '../sim/balance';
import type { GameState } from '../sim/types';
import { formatMoney } from './format';

/** A yearly return in words: "8% a year". */
export const rateWords = (bps: number): string => `${bps / 100}% a year`;

/** What the investor wants on the money a company starts with. */
export const WANTS = rateWords(INVESTOR_RETURN_BPS);

export const wholePercent = (share: number): string => `${Math.round(share * 100)}%`;

/** What paying another way leaves the player: "You keep your 50%." */
export const keepWords = (share: number): string => (share > 0 ? `You keep your ${wholePercent(1 - share)}.` : 'It all stays yours.');

/** What they put in at each yearly return, lowest first. */
export function byRate(state: Pick<GameState, 'investor'>): { bps: number; amount: number }[] {
  const sums = new Map<number, number>();
  for (const r of state.investor.rounds) sums.set(r.returnBps, (sums.get(r.returnBps) ?? 0) + r.amount);
  return [...sums].map(([bps, amount]) => ({ bps, amount })).sort((a, b) => a.bps - b.bps);
}

/** What they want in all: "8% a year", or "8% to 12% a year" when rounds differ. */
export function wantsWords(state: Pick<GameState, 'investor'>): string {
  const rates = byRate(state);
  const [low, high] = [rates[0]?.bps ?? INVESTOR_RETURN_BPS, rates.at(-1)?.bps ?? INVESTOR_RETURN_BPS];
  return low === high ? rateWords(low) : `${low / 100}% to ${rateWords(high)}`;
}

/** What they put in: "$750,000", or "$750,000 at 8% a year and $1,200,000 at 12% a year". */
export function putIn(state: Pick<GameState, 'investor'>): string {
  const rates = byRate(state);
  if (rates.length < 2) return formatMoney(rates[0]?.amount ?? 0);
  const parts = rates.map((r) => `${formatMoney(r.amount)} at ${rateWords(r.bps)}`);
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}`;
}

/** Every town of a company with several: "both towns", "all 3 towns". */
export function everyTown(state: Pick<GameState, 'towns'>): string {
  const towns = state.towns.length + 1;
  return towns === 2 ? 'both towns' : `all ${towns} towns`;
}

/** That they put it in; with several towns, that it is in all of them, not only in the one in view: "put $750,000 into the whole company, both towns,". */
export const putInWords = (state: Pick<GameState, 'investor' | 'towns'>): string => (state.towns.length > 0 ? `put ${putIn(state)} into the whole company, ${everyTown(state)}` : `put in ${putIn(state)}`);
