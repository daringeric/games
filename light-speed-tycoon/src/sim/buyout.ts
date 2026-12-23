// Selling the company: how the game is won. Once a town is lit, its customers
// pay every month and the business earns more than it costs to run and to pay
// its loans, a national fiber company offers to buy it. Selling ends the game;
// saying no keeps it going, and the next offer is for what the company is
// worth by then.
//
// Pure functions of the state, but for reviewBuyout (the month close) and the
// two commands. Nothing here draws a random number.

import {
  BUYOUT_AGAIN_DAYS,
  BUYOUT_BONUS_YEARS,
  BUYOUT_FLOW_MONTHS,
  BUYOUT_HAPPY_GOAL,
  BUYOUT_LIT_SHARE,
  BUYOUT_OPEN_DAYS,
  BUYOUT_TAKE_GOAL,
  BUYOUT_YEARS,
} from './balance';
import { formatDate } from './calendar';
import { totalDebt } from './debt';
import { formatMoney } from './finance';
import { operatingCashFlow } from './metrics';
import { getService } from './network';
import { postNotice } from './notices';
import type { BuyoutState, CommandResult, GameState } from './types';

/** The company that buys. */
export const BUYER_NAME = 'Summit Fiber';

/** No offer yet, and none turned down. */
export function newBuyout(): BuyoutState {
  return { offer: null, declined: 0, nextDay: 0 };
}

/** The town's homes and businesses that exist today, and those of them on lit streets. */
export function townHomes(state: GameState): { lit: number; total: number; share: number } {
  let total = 0;
  for (const parcel of state.city.parcels) if (parcel.appearsDay <= state.day) total += parcel.units;
  const lit = getService(state).passings;
  return { lit, total, share: total > 0 ? lit / total : 0 };
}

export type BuyoutCheckId = 'lit' | 'revenue' | 'cashFlow';

/** One of the three things a buyer wants to see. */
export interface BuyoutCheck {
  id: BuyoutCheckId;
  ok: boolean;
  /** Where it stands: a share of homes (lit), or dollars a month. */
  value: number;
  /** What it takes, in the same measure. */
  goal: number;
}

/**
 * The three conditions, in order: the town lit (BUYOUT_LIT_SHARE of the homes
 * that exist today), customers paying (the last close's revenue above $0) and
 * the business paying for itself (operating cash flow less the scheduled loan
 * payments, averaged over the last BUYOUT_FLOW_MONTHS closes, above $0; not
 * met until there are that many).
 */
export function buyoutChecks(state: GameState): BuyoutCheck[] {
  const homes = townHomes(state);
  const { reports } = state.finance;
  const revenue = reports.at(-1)?.totals.revenue ?? 0;
  const recent = reports.slice(-BUYOUT_FLOW_MONTHS);
  let flow = 0;
  for (const report of recent) flow += operatingCashFlow(report) - (report.debt ? report.debt.annualDebtService / 12 : 0);
  const perMonth = recent.length > 0 ? Math.round(flow / recent.length) : 0;
  return [
    { id: 'lit', ok: homes.total > 0 && homes.share >= BUYOUT_LIT_SHARE, value: homes.share, goal: BUYOUT_LIT_SHARE },
    { id: 'revenue', ok: revenue > 0, value: revenue, goal: 0 },
    { id: 'cashFlow', ok: recent.length >= BUYOUT_FLOW_MONTHS && perMonth > 0, value: perMonth, goal: 0 },
  ];
}

export type BuyoutExtraId = 'everyHome' | 'popular' | 'happy';

/** Something that makes the company worth BUYOUT_BONUS_YEARS more years of its earnings. */
export interface BuyoutExtra {
  id: BuyoutExtraId;
  ok: boolean;
  /** A share, 0..1, and the share it takes. */
  value: number;
  goal: number;
}

/** What the company would sell for today. */
export interface CompanyValue {
  /** Operating cash flow over the last twelve closes (scaled up to a year from fewer), >= 0. */
  earnings: number;
  /** Years of earnings a buyer pays: BUYOUT_YEARS and a bonus per extra met. */
  years: number;
  extras: BuyoutExtra[];
  /** earnings x years, to the nearest $1,000. */
  price: number;
  /** What the company owes: paid off out of the price. */
  debt: number;
  cash: number;
  /** What the owner walks away with: price + cash - debt. */
  takeHome: number;
}

export function companyValue(state: GameState): CompanyValue {
  const year = state.finance.reports.slice(-12);
  let sum = 0;
  for (const report of year) sum += operatingCashFlow(report);
  const earnings = year.length > 0 ? Math.max(0, Math.round((sum * 12) / year.length)) : 0;
  const homes = townHomes(state);
  let units = 0;
  for (const account of state.sales.accounts) units += account.tierUnits.fiber500 + account.tierUnits.fiber1g + account.tierUnits.fiber2g;
  // Over the year, so one stormy month does not cost the company a year's earnings.
  let happy = 0;
  let rated = 0;
  for (const { customers } of year) {
    if (!customers) continue;
    happy += customers.happy;
    rated += customers.happy + customers.okay + customers.unhappy;
  }
  const extra = (id: BuyoutExtraId, value: number, goal: number): BuyoutExtra => ({ id, ok: value >= goal, value, goal });
  const extras = [
    extra('everyHome', homes.share, 1),
    extra('popular', homes.lit > 0 ? units / homes.lit : 0, BUYOUT_TAKE_GOAL),
    extra('happy', rated > 0 ? happy / rated : 0, BUYOUT_HAPPY_GOAL),
  ];
  const years = BUYOUT_YEARS + BUYOUT_BONUS_YEARS * extras.filter((e) => e.ok).length;
  const price = Math.round((earnings * years) / 1_000) * 1_000;
  const debt = totalDebt(state);
  const { cash } = state.finance;
  return { earnings, years, extras, price, debt, cash, takeHome: price + cash - debt };
}

/**
 * The buyer's look at the books, at the end of every month close (nothing once
 * the game is over): an offer nobody answered by its last day lapses, and the
 * buyer stays away BUYOUT_AGAIN_DAYS; with no offer open, all three
 * buyoutChecks met and the wait over, a new one is made for today's
 * companyValue, open for BUYOUT_OPEN_DAYS.
 */
export function reviewBuyout(state: GameState): void {
  if (state.gameOver) return;
  const { buyout } = state;
  if (buyout.offer && state.day > buyout.offer.untilDay) {
    buyout.offer = null;
    buyout.nextDay = state.day + BUYOUT_AGAIN_DAYS;
    postNotice(state, 'buyoutLapsed', `${BUYER_NAME} has taken its offer back. It may look again after ${formatDate(buyout.nextDay)}.`);
  }
  if (buyout.offer || state.day < buyout.nextDay || !buyoutChecks(state).every((c) => c.ok)) return;
  const { price, earnings, years } = companyValue(state);
  if (price <= 0) return;
  buyout.offer = { day: state.day, untilDay: state.day + BUYOUT_OPEN_DAYS, price, earnings, years };
  postNotice(state, 'buyoutOffer', `${BUYER_NAME} offers ${formatMoney(price)} for ${state.company.name}: ${years} years of what it earns. The offer stands until ${formatDate(buyout.offer.untilDay)}.`);
}

/** Take the open offer: the company is sold and the game ends, won. No cash moves; GameOver.sale has the figures. */
export function acceptBuyout(state: GameState): CommandResult {
  const { offer } = state.buyout;
  if (!offer) return { ok: false, reason: 'Nobody is offering to buy the company right now' };
  const debt = totalDebt(state);
  const { cash } = state.finance;
  const sale = { price: offer.price, debt, cash, takeHome: offer.price + cash - debt };
  const message = `${BUYER_NAME} bought ${state.company.name} for ${formatMoney(offer.price)}. You walk away with ${formatMoney(sale.takeHome)}.`;
  state.gameOver = { day: state.day, reason: 'sold', message, sale };
  state.buyout.offer = null;
  postNotice(state, 'gameOver', message);
  return { ok: true, cost: 0 };
}

/** Turn the open offer down: the buyer comes back after BUYOUT_AGAIN_DAYS, for what the company is worth then. */
export function declineBuyout(state: GameState): CommandResult {
  const { buyout } = state;
  if (!buyout.offer) return { ok: false, reason: 'Nobody is offering to buy the company right now' };
  buyout.offer = null;
  buyout.declined += 1;
  buyout.nextDay = state.day + BUYOUT_AGAIN_DAYS;
  return { ok: true, cost: 0 };
}
