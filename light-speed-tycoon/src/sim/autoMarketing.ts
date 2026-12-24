// Belle runs the marketing. The player sets a budget and Belle decides, on the
// first of each month, how much of it is worth spending and on what; what she
// holds back stays in the bank. So nobody has to keep checking the mix.
//
// - How much (planSpend): she goes up and down balance.BELLE_SPEND_STOPS from
//   today's spending for as long as the next dollars bring in more than they
//   cost, counting a customer as BELLE_CUSTOMER_MONTHS of what one brings in.
//   Never above the budget, nor above BELLE_CASH_SHARE of the cash.
// - On what: marketing.suggestMix, once a fair part of the money would move.
// - Area pushes (bestPush): the area where knocking on doors brings in most
//   for its price. She starts it herself, or suggests it (PushMode). One she
//   starts comes out of the budget: later months pay it off before anything
//   else is spent, so over the months the budget still holds.
//
// She knows what the player can know: the closed months and the quotes, never
// the town's hidden taste. Everything runs in every town the company has.
//
// Rules: pure sim (no DOM, Date, Math.random); arithmetic only.

import { ADVICE_KEYS, homesToWin, isSnoozed } from './advisor';
import {
  BELLE_CASH_SHARE,
  BELLE_CUSTOMER_MONTHS,
  BELLE_PUSH_CASH,
  BELLE_PUSH_MIN_CUSTOMERS,
  BELLE_PUSH_MONTHS,
  BELLE_SHIFT_SHARE,
  BELLE_SPEND_STOPS,
  BELLE_STEP_GAIN,
  CUSTOMER_QUOTE_MONTHS,
  MARKETING_MAX_PER_MONTH,
} from './balance';
import { dateOf } from './calendar';
import { quoteCampaign, quoteMarketingMix, runCampaign } from './customers';
import { formatMoney } from './finance';
import { CHANNEL_IDS, costVerdict, currentMix, customerWorth, noteDeed, scaleMix, setMarketingMix, suggestMix } from './marketing';
import { getService } from './network';
import { setMarketing } from './sales';
import type { CabinetId, CampaignQuote, ChannelId, CommandResult, GameState, MarketingMix, MarketingState, NodeId, PushMode, Sales, SpendReason } from './types';

const PUSH_MODES: readonly PushMode[] = ['off', 'ask', 'auto'];

/** What a month of marketing should be: the dollars, and why no more. */
export interface SpendPlan {
  spend: number;
  why: SpendReason;
}

/** The stops up to `most`, and `most` itself. */
function stopsUpTo(most: number): number[] {
  return [...BELLE_SPEND_STOPS.filter((s) => s < most), most];
}

/** How much of the budget is worth spending a month from today, and why no more (see the top of the file). Pure. */
export function planSpend(state: GameState): SpendPlan {
  const { budget, ahead } = state.marketing.orders;
  const { cash } = state.finance;
  if (getService(state).passings === 0) return { spend: 0, why: 'dark' };
  if (cash <= 0 || state.sales.installsPaused) return { spend: 0, why: 'cash' };
  const free = Math.max(0, budget - ahead);
  const affordable = Math.floor((cash * BELLE_CASH_SHARE) / 100) * 100;
  const most = Math.min(free, affordable);
  const limit: SpendReason = most < free ? 'cash' : free < budget ? 'push' : 'full';
  if (most <= 0) return { spend: 0, why: limit };
  const stops = stopsUpTo(most);
  const worth = (customerWorth(state) * BELLE_CUSTOMER_MONTHS) / CUSTOMER_QUOTE_MONTHS;
  const known = new Map<number, number>();
  const net = (i: number): number => {
    let value = known.get(i);
    if (value === undefined) {
      const dollars = stops[i] as number;
      const quote = quoteMarketingMix(state, suggestMix(state, dollars));
      value = dollars === 0 ? 0 : CUSTOMER_QUOTE_MONTHS * (quote.extraPerMonth * worth - dollars) - quote.splitterCost;
      known.set(i, value);
    }
    return value;
  };
  let at = 0;
  while (at + 1 < stops.length && (stops[at + 1] as number) <= state.sales.marketingPerMonth) at++;
  // A step has to be clearly worth it, so she does not go back and forth over nothing.
  const step = (from: number, to: number) => net(to) - net(from) > BELLE_STEP_GAIN * CUSTOMER_QUOTE_MONTHS * Math.abs((stops[to] as number) - (stops[from] as number));
  while (at + 1 < stops.length && step(at, at + 1)) at++;
  while (at > 0 && step(at, at - 1)) at--;
  const spend = stops[at] as number;
  return { spend, why: at === stops.length - 1 ? limit : homesToWin(state).few ? 'few' : 'pays' };
}

/** The area push to start next. */
export interface PushIdea {
  node: NodeId;
  quote: CampaignQuote;
}

/** Advice.key of a push in this cabinet's area: put off here, the advisor puts it off too. */
export const pushKey = (cabinet: CabinetId): string => ADVICE_KEYS.growCustomers('campaign', cabinet);

/**
 * The area push that costs least per customer, of those that can start today
 * and are a good buy (marketing.costVerdict); null with none. Areas the
 * player has put off are left out unless `all`. Pure.
 */
export function bestPush(state: GameState, all = false): PushIdea | null {
  let best: PushIdea | null = null;
  let least = Infinity;
  for (const cabinet of state.network.cabinets) {
    const quote = quoteCampaign(state, cabinet.id);
    if (!quote.ok || !quote.pays || quote.extraSignups < BELLE_PUSH_MIN_CUSTOMERS) continue;
    const each = (quote.cost + quote.splitterCost) / quote.extraSignups;
    const verdict = costVerdict(state, each);
    if ((verdict !== 'great' && verdict !== 'good') || each >= least) continue;
    if (!all && isSnoozed(state, { key: pushKey(cabinet.id), severity: 'tip' })) continue;
    best = { node: cabinet.node, quote };
    least = each;
  }
  return best;
}

/** Share of a mix's dollars that would move to turn it into another of the same total. */
function moved(from: MarketingMix, to: MarketingMix): number {
  let up = 0;
  let total = 0;
  for (const id of CHANNEL_IDS) {
    up += Math.max(0, to[id] - from[id]);
    total += to[id];
  }
  return total > 0 ? up / total : 0;
}

/** Belle's month: how much, then on what. Notes what she changed. */
function planMonth(state: GameState): void {
  const from = state.sales.marketingPerMonth;
  const { spend, why } = planSpend(state);
  if (spend !== from) noteDeed(state, { kind: 'spend', day: state.day, from, to: spend, why });
  const kept = scaleMix(currentMix(state), spend);
  const better = suggestMix(state, spend);
  const change = moved(kept, better) >= BELLE_SHIFT_SHARE;
  setMarketingMix(state, change ? better : kept);
  if (!change || from === 0 || spend === 0) return;
  const gain = (id: ChannelId) => better[id] - kept[id];
  const [to] = [...CHANNEL_IDS].sort((a, b) => gain(b) - gain(a));
  const [less] = [...CHANNEL_IDS].sort((a, b) => gain(a) - gain(b));
  if (to && less) noteDeed(state, { kind: 'shift', day: state.day, from: less, to, amount: Math.min(gain(to), -gain(less)) });
}

/** Start the best area push, if the budget and the cash allow one now. */
function startPush(state: GameState): void {
  const { orders } = state.marketing;
  if (orders.ahead > 0) return;
  const idea = bestPush(state, true);
  if (!idea || idea.quote.cost > BELLE_PUSH_MONTHS * orders.budget || idea.quote.cost * BELLE_PUSH_CASH > state.finance.cash) return;
  if (runCampaign(state, idea.quote.cabinet).ok) orders.ahead = idea.quote.cost;
}

/**
 * Belle's part of a day (game.tick, before marketing.stepMarketing). On the
 * first of a month she pays off a push she started, may start another, and
 * plans the month; once a week she looks for a push, and for homes to tell
 * when she is spending nothing.
 */
export function stepBelle(state: GameState): void {
  const { orders } = state.marketing;
  const first = dateOf(state.day).day === 1;
  if (!first && state.day % 7 !== 0) return;
  if (first) orders.ahead = Math.max(0, orders.ahead - orders.budget);
  const before = orders.ahead;
  if (orders.pushes === 'auto') startPush(state);
  if (orders.runs && (first || orders.ahead !== before || (state.sales.marketingPerMonth === 0 && orders.budget > orders.ahead))) planMonth(state);
}

/**
 * setMarketingOrders command: hand marketing to Belle (she plans the rest of
 * the month at once) or take it back (what is spent now becomes the budget),
 * and say who starts area pushes. Rejects anything else. Free.
 */
export function setOrders(state: GameState, runs: unknown, pushes: unknown): CommandResult {
  if (runs !== undefined && typeof runs !== 'boolean') return { ok: false, reason: 'Belle runs marketing or she does not: runs is true or false' };
  if (pushes !== undefined && !PUSH_MODES.includes(pushes as PushMode)) return { ok: false, reason: `Area pushes are off, ask or auto, not ${JSON.stringify(pushes)}` };
  const { orders } = state.marketing;
  if (pushes !== undefined) orders.pushes = pushes as PushMode;
  if (runs !== undefined && runs !== orders.runs) {
    orders.runs = runs;
    if (runs) planMonth(state);
    else orders.budget = state.sales.marketingPerMonth;
  }
  return { ok: true, cost: 0 };
}

/** setMarketing command: the budget Belle plans within, or what is spent when the player runs it (sales.setMarketing). */
export function setBudget(state: GameState, perMonth: number): CommandResult {
  const { orders } = state.marketing;
  if (!orders.runs) {
    const result = setMarketing(state, perMonth);
    if (result.ok) orders.budget = perMonth;
    return result;
  }
  if (!Number.isInteger(perMonth) || perMonth < 0 || perMonth > MARKETING_MAX_PER_MONTH) {
    return { ok: false, reason: `The marketing budget must be a whole number of dollars from $0 to ${formatMoney(MARKETING_MAX_PER_MONTH)} a month` };
  }
  orders.budget = perMonth;
  planMonth(state);
  return { ok: true, cost: 0 };
}

/** A town nothing is lit in yet, marketed by Belle within its budget: she spends nothing until there is somebody to tell. */
export function handToBelle(sales: Sales, marketing: MarketingState): void {
  sales.marketingPerMonth = 0;
  marketing.mix = scaleMix(marketing.mix, 0);
  marketing.orders.runs = true;
}

/** setMarketingMix command: the player sets the mix, so Belle stops running it. */
export function takeOverMix(state: GameState, mix: MarketingMix): CommandResult {
  const result = setMarketingMix(state, mix);
  if (result.ok) {
    state.marketing.orders.runs = false;
    state.marketing.orders.budget = state.sales.marketingPerMonth;
  }
  return result;
}
