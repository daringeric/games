// Selling the company: how the game is won. Once a town is lit, its customers
// pay every month and the business earns more than it costs to run and to pay
// its loans, a national fiber company offers to buy it. Selling ends the game;
// saying no keeps it going, and the next offer is for what the company is
// worth by then: more if it earns more, less if buyers have cooled.
//
// The company is worth what its towns are worth together. A town is worth
// years of what it earns, or what has been built there while that is more: a
// new town counts from its first street, long before its customers pay for it.
//
// Pure functions of the state, but for stepMarket and reviewBuyout (the month
// close) and the two commands. Only stepMarket draws random numbers.

import {
  BUYOUT_AGAIN_DAYS,
  BUYOUT_BONUS_YEARS,
  BUYOUT_CRASH_CHANCE,
  BUYOUT_FLOW_MONTHS,
  BUYOUT_HAPPY_GOAL,
  BUYOUT_LIT_SHARE,
  BUYOUT_MARKET_RANGE,
  BUYOUT_MARKET_STEP,
  BUYOUT_MARKET_TENTHS,
  BUYOUT_MARKET_WOBBLE,
  BUYOUT_MOOD_CLOSES,
  BUYOUT_OPEN_DAYS,
  BUYOUT_REBOUND_CHANCE,
  BUYOUT_REGION_GOAL,
  BUYOUT_TAKE_GOAL,
  OLT_CARD_COST,
  OLT_START_CARDS,
  TOWN_OPEN_COST,
  TOWN_SITE_PER_MONTH,
} from './balance';
import { formatDate } from './calendar';
import { totalDebt } from './debt';
import { formatMoney } from './finance';
import { splitSale } from './investor';
import { operatingCashFlow } from './metrics';
import { getService } from './network';
import { postNotice } from './notices';
import { HOME_TOWN, mapTowns, sumTowns } from './region';
import type { Rng } from './rng';
import { subscriberUnits } from './sales';
import type { BuyoutMood, BuyoutOffer, BuyoutState, CommandResult, GameState, MonthlyReport } from './types';

/** The company that buys. */
export const BUYER_NAME = 'Summit Fiber';

/** No offer yet, none turned down, and an ordinary market for the first year. */
export function newBuyout(): BuyoutState {
  return { offer: null, declined: 0, nextDay: 0, market: { mood: 'steady', tenths: BUYOUT_MARKET_TENTHS.steady, closesLeft: 12 } };
}

function nextMood(mood: BuyoutMood, rng: Rng): BuyoutMood {
  const roll = rng.next();
  if (mood === 'hot') return roll < BUYOUT_CRASH_CHANCE ? 'cold' : 'steady';
  if (mood === 'cold') return roll < BUYOUT_REBOUND_CHANCE ? 'hot' : 'steady';
  return roll < 0.5 ? 'hot' : 'cold';
}

const MOOD_NEWS: Record<'buyersUp' | 'buyersDown', Record<BuyoutMood, string>> = {
  buyersUp: {
    hot: 'Big carriers are racing to buy fiber companies. Offers are heading up.',
    steady: 'Buyers are coming back. Offers are heading up to normal.',
    cold: '',
  },
  buyersDown: {
    hot: '',
    steady: 'The buying rush is over. Offers are heading down to normal.',
    cold: 'Interest rates jumped and buyers have cooled. Offers are heading down.',
  },
};

/**
 * One close of the market for companies like yours (rng: the 'market'
 * stream): what buyers pay moves toward its mood, with a wobble, and a mood
 * that has run its time gives way to another. The player hears of a change of
 * mood once the town is lit enough for it to matter. An open offer keeps its
 * price.
 */
export function stepMarket(state: GameState, rng: Rng): void {
  const { market } = state.buyout;
  market.closesLeft -= 1;
  if (market.closesLeft <= 0) {
    const from = market.mood;
    market.mood = nextMood(from, rng);
    market.closesLeft = rng.int(BUYOUT_MOOD_CLOSES[0], BUYOUT_MOOD_CLOSES[1]);
    const kind = BUYOUT_MARKET_TENTHS[market.mood] > BUYOUT_MARKET_TENTHS[from] ? 'buyersUp' : 'buyersDown';
    if (buyoutChecks(state).some((c) => c.id === 'lit' && c.ok)) postNotice(state, kind, MOOD_NEWS[kind][market.mood]);
  }
  const pull = BUYOUT_MARKET_TENTHS[market.mood] - market.tenths;
  const step = Math.max(-BUYOUT_MARKET_STEP, Math.min(BUYOUT_MARKET_STEP, pull));
  const wobble = rng.int(-BUYOUT_MARKET_WOBBLE, BUYOUT_MARKET_WOBBLE);
  market.tenths = Math.max(BUYOUT_MARKET_RANGE[0], Math.min(BUYOUT_MARKET_RANGE[1], market.tenths + step + wobble));
}

/** Which way what buyers pay is heading: a step or more from where its mood pulls it. */
export function marketTrend(state: GameState): 'up' | 'down' | 'flat' {
  const { mood, tenths } = state.buyout.market;
  const pull = BUYOUT_MARKET_TENTHS[mood] - tenths;
  return pull >= BUYOUT_MARKET_STEP ? 'up' : pull <= -BUYOUT_MARKET_STEP ? 'down' : 'flat';
}

export interface TownHomes {
  lit: number;
  total: number;
  share: number;
}

/** The homes and businesses that exist today in the town in view, and those of them on lit streets. */
export function townHomes(state: GameState): TownHomes {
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
  /** lit: the town furthest from it, which is the one `value` is for. */
  town?: number;
}

/**
 * The three conditions, in order: every town lit (BUYOUT_LIT_SHARE of the
 * homes that exist there today), customers paying (the last close's revenue above $0) and
 * the business paying for itself (operating cash flow less the scheduled loan
 * payments, averaged over the last BUYOUT_FLOW_MONTHS closes, above $0; not
 * met until there are that many).
 */
export function buyoutChecks(state: GameState): BuyoutCheck[] {
  const towns = mapTowns(state, (town) => ({ town, ...townHomes(state) }));
  const darkest = towns.reduce((low, t) => (t.share < low.share ? t : low));
  const { reports } = state.finance;
  const revenue = reports.at(-1)?.totals.revenue ?? 0;
  const recent = reports.slice(-BUYOUT_FLOW_MONTHS);
  let flow = 0;
  for (const report of recent) flow += operatingCashFlow(report) - (report.debt ? report.debt.annualDebtService / 12 : 0);
  const perMonth = recent.length > 0 ? Math.round(flow / recent.length) : 0;
  return [
    { id: 'lit', ok: darkest.total > 0 && darkest.share >= BUYOUT_LIT_SHARE, value: darkest.share, goal: BUYOUT_LIT_SHARE, town: darkest.town },
    { id: 'revenue', ok: revenue > 0, value: revenue, goal: 0 },
    { id: 'cashFlow', ok: recent.length >= BUYOUT_FLOW_MONTHS && perMonth > 0, value: perMonth, goal: 0 },
  ];
}

export type BuyoutExtraId = 'everyHome' | 'popular' | 'happy' | 'region';

/** Something that makes the company worth BUYOUT_BONUS_YEARS more years of its earnings. */
export interface BuyoutExtra {
  id: BuyoutExtraId;
  ok: boolean;
  /** A share, 0..1, and the share it takes (region: how many towns). */
  value: number;
  goal: number;
}

/** What one town adds to the price. */
export interface TownWorth {
  town: number;
  name: string;
  /** Its part of the company's earnings in a year, after its share of the office and the circuits, >= 0. */
  earnings: number;
  /** What has been paid for what stands there: cable, cabinets and the central office. */
  built: number;
  /** Years of its earnings, or what is built there when that is more; to the nearest $1,000. */
  value: number;
  by: 'earnings' | 'built';
}

/** What the company would sell for today. */
export interface CompanyValue {
  /** Every town that adds to the price or may one day, in id order. */
  towns: TownWorth[];
  /** What the towns earn in a year together: operating cash flow over the last twelve closes (scaled up to a year from fewer), without the losses of towns that do not pay for themselves yet; >= 0. */
  earnings: number;
  /** The part of it that is paid for in years: that of the towns worth more for what they earn. */
  paidEarnings: number;
  /** What the other towns add: what is built there. */
  built: number;
  /** Years of earnings a buyer pays, to a tenth: what the market pays and a bonus per extra met. */
  years: number;
  extras: BuyoutExtra[];
  /** What the towns are worth together: about paidEarnings x years + built. */
  price: number;
  /** What the company owes: paid off out of the price. */
  debt: number;
  cash: number;
  /** What there is to share out: price + cash - debt. */
  net: number;
  /** The investor's money out of it, and what the player walks away with (investor.splitSale). */
  investor: number;
  takeHome: number;
}

/** What has been paid for the network that stands in the town in view, or is on its way there. Not what it cost to connect customers: they count for what they pay. */
function builtHere(state: GameState): number {
  const { spans, cabinets, olt } = state.network;
  let sum = state.town === HOME_TOWN ? 0 : TOWN_OPEN_COST;
  sum += Math.max(0, olt.cards - OLT_START_CARDS) * OLT_CARD_COST;
  for (const span of spans) sum += span.cost;
  for (const cabinet of cabinets) sum += cabinet.cost;
  return sum;
}

/**
 * What each town earns in a year, in the order of `towns`: its own books over
 * the closes of `year`, less a share of what belongs to no town (the office,
 * the circuits) by how much it brings in. A town that loses money earns 0,
 * and its losses are not taken off the others: it is starting up, and counts
 * for what is built there.
 */
function yearlyEarnings(year: readonly MonthlyReport[], towns: readonly number[]): number[] {
  if (year.length === 0) return towns.map(() => 0);
  const own = new Map(towns.map((town) => [town, 0]));
  let company = 0;
  for (const report of year) {
    const flow = operatingCashFlow(report);
    company += flow;
    // While it was the only town, the books were its own.
    for (const t of report.towns ?? [{ town: HOME_TOWN, flow }]) own.set(t.town, (own.get(t.town) ?? 0) + t.flow - (t.town === HOME_TOWN ? 0 : TOWN_SITE_PER_MONTH));
  }
  let gains = 0;
  let losses = 0;
  for (const flow of own.values()) {
    if (flow > 0) gains += flow;
    else losses += flow;
  }
  const perYear = Math.max(0, Math.round(((company - losses) * 12) / year.length));
  // With one town the losses are the company's.
  if (gains <= 0) return towns.map(() => 0);
  let left = perYear;
  let weight = gains;
  return towns.map((town) => {
    const flow = Math.max(0, own.get(town) ?? 0);
    const part = weight > 0 ? Math.round((left * flow) / weight) : 0;
    left -= part;
    weight -= flow;
    return part;
  });
}

const toThousand = (dollars: number): number => Math.round(dollars / 1_000) * 1_000;

export function companyValue(state: GameState): CompanyValue {
  const year = state.finance.reports.slice(-12);
  let lit = 0;
  let total = 0;
  for (const homes of mapTowns(state, () => townHomes(state))) {
    lit += homes.lit;
    total += homes.total;
  }
  const units = sumTowns(state, subscriberUnits);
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
    extra('everyHome', total > 0 ? lit / total : 0, 1),
    extra('popular', lit > 0 ? units / lit : 0, BUYOUT_TAKE_GOAL),
    extra('happy', rated > 0 ? happy / rated : 0, BUYOUT_HAPPY_GOAL),
    extra('region', state.towns.length + 1, BUYOUT_REGION_GOAL),
  ];
  const tenths = state.buyout.market.tenths + 10 * BUYOUT_BONUS_YEARS * extras.filter((e) => e.ok).length;
  const years = tenths / 10;
  const standing = mapTowns(state, (town) => ({ town, name: state.city.name, built: builtHere(state) }));
  const earned = yearlyEarnings(year, standing.map((t) => t.town));
  const towns = standing.map((t, i): TownWorth => {
    const own = earned[i] ?? 0;
    const [byEarnings, byBuilt] = [toThousand((own * tenths) / 10), toThousand(t.built)];
    return { ...t, earnings: own, value: Math.max(byEarnings, byBuilt), by: byEarnings >= byBuilt ? 'earnings' : 'built' };
  });
  const sum = { earnings: 0, paidEarnings: 0, built: 0, price: 0 };
  for (const t of towns) {
    sum.earnings += t.earnings;
    sum.price += t.value;
    if (t.by === 'earnings') sum.paidEarnings += t.earnings;
    else sum.built += t.value;
  }
  const { price } = sum;
  const debt = totalDebt(state);
  const { cash } = state.finance;
  const net = price + cash - debt;
  const { investor, owner } = splitSale(state, net);
  return { towns, ...sum, years, extras, debt, cash, net, investor, takeHome: owner };
}

/** How the price of an offer comes about: "10.1 times what it earns in a year ($325,288)". */
export function offerWords({ earnings, years, built }: Pick<BuyoutOffer, 'earnings' | 'years' | 'built'>): string {
  const paid = `${years} times what it earns in a year (${formatMoney(earnings)})`;
  if (built === 0) return paid;
  return earnings > 0 ? `${paid}, and ${formatMoney(built)} for what you have built where that is worth more` : 'what you have built, which is worth more than what it earns so far';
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
  const { price, earnings, paidEarnings, built, years } = companyValue(state);
  if (price <= 0 || earnings <= 0) return;
  buyout.offer = { day: state.day, untilDay: state.day + BUYOUT_OPEN_DAYS, price, earnings: paidEarnings, years, built };
  postNotice(state, 'buyoutOffer', `${BUYER_NAME} offers ${formatMoney(price)} for ${state.company.name}: ${offerWords(buyout.offer)}. The offer stands until ${formatDate(buyout.offer.untilDay)}.`);
}

/** Take the open offer: the company is sold and the game ends, won. No cash moves; GameOver.sale has the figures. */
export function acceptBuyout(state: GameState): CommandResult {
  const { offer } = state.buyout;
  if (!offer) return { ok: false, reason: 'Nobody is offering to buy the company right now' };
  const debt = totalDebt(state);
  const { cash } = state.finance;
  const { investor, owner } = splitSale(state, offer.price + cash - debt);
  const sale = { price: offer.price, debt, cash, investor, takeHome: owner };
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
