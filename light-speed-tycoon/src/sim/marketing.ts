// The marketing mix: five channels the monthly budget is split over, by the
// player or by Belle (autoMarketing.ts), and what each brings. The player's question is "which mix works in this
// town?", answered by trying, reading the month's results and moving money.
//
// How a channel's dollars turn into customers:
//
// 1. Pull before the street (channelPull): d = its dollars a month per home
//    passed (per home in town for a townWide one), value x d / (1 + d /
//    halfAt): each channel has diminishing returns of its own, so a spread
//    beats all-in. Times its wear (wearFactor: a channel used heavily month
//    after month wears out toward its floor, and recovers when rested).
// 2. Times what only the town knows (the player learns it from closed
//    months): the town's taste for the channel, rolled at new game inside
//    the channel's own spread and drifting slowly, and this month's result
//    (flop, weak, solid, hit) at the channel's published odds, divided by the
//    odds' average so a typical month is worth the published value.
// 3. Times the street's fit (channelFit): door hangers do best on newly lit
//    streets, events where customers are happy.
// 4. A street's pull is the sum over channels, in effective dollars per home
//    a month. It raises awareness (customers.marketingAwarenessPerDay of the
//    pull, as the plain budget did) and speeds up switching among those who
//    know you (marketingSwitchFactor): this is what keeps marketing worth
//    something in a town that has heard of you already. Months of it make a
//    brand, which lifts the take-rate target a little
//    (marketingTargetFactor).
//
// Attribution (sales.stepSales, creditSignups): the part of a street's
// signups marketing brought is what they exceed the same day without it (the
// street's organic awareness, StreetAwareness.organic, no switching speed-up
// and no target lift), less the homes that would have joined on their own
// soon (customers.joinAnyway). It is split over the funded channels
// by their pull there, summed over the month, and stored at its close.
//
// Hidden from the player: MarketingState.taste, and month.outcomes and
// month.signupsMilli until the close. Quotes and advice play forward with
// expectedPulls (published averages, today's wear and learnedWorth from the
// closed months) and never read them; stepSales and stepCustomers use
// actualPulls.
//
// Randomness: the 'marketing' stream only (the month's results on its first
// daily step, the taste's drift at each close, campaign results in
// customers.runCampaign); the taste itself comes from its own derived seed,
// so a save from before the mix gets the town a new game would have had.
//
// Rules: pure sim (no DOM, Date, Math.random); arithmetic only; saved
// numbers are integers.

import {
  BELLE_LOG_MAX,
  CAMPAIGN_ODDS,
  CAMPAIGN_RESULT_STRENGTH,
  CUSTOMER_QUOTE_MONTHS,
  EVENTS_FIT_BASE,
  EVENTS_FIT_HAPPY,
  HANGER_FIT_NEW,
  HANGER_FIT_OLD,
  HANGER_NEW_DAYS,
  HANGER_OLD_DAYS,
  MARKETING_AVERAGE_MONTHS,
  MARKETING_BRAND_DAYS,
  MARKETING_BRAND_HALF,
  MARKETING_CHANNELS,
  MARKETING_DEFAULT_MIX,
  MARKETING_DEFAULT_PER_MONTH,
  MARKETING_HISTORY_MONTHS,
  MARKETING_LEARN_MONTHS,
  MARKETING_MAX_PER_MONTH,
  MARKETING_READ_MIN,
  MARKETING_READ_PER_HOME,
  MARKETING_RESULT_STRENGTH,
  MARKETING_SWITCH_HALF,
  MARKETING_SWITCH_MAX,
  MARKETING_TARGET_LIFT,
  MARKETING_TASTE_DRIFT,
  MARKETING_VERDICT_MIN_MONTHS,
  MARKETING_VERDICT_RETURN,
  MARKETING_WEAR_MIN_HOMES,
  type MarketingChannelSpec,
} from './balance';
import { dateOf } from './calendar';
import { streetHappiness } from './customers';
import { formatMoney } from './finance';
import { getService } from './network';
import { perCustomerCost } from './overhead';
import { deriveSeed, Rng, withRng } from './rng';
import { monthlyRecurringRevenue, subscriberUnits, tierMix } from './sales';
import type {
  ChannelId,
  ChannelReport,
  CommandResult,
  GameState,
  MarketingChannelMonth,
  MarketingDeed,
  MarketingMix,
  MarketingMonth,
  MarketingMonthRecord,
  MarketingOrders,
  MarketingOutcome,
  MarketingReport,
  MarketingResult,
  MarketingState,
  MarketingVerdict,
  NodeId,
  ParcelId,
  SegmentId,
  ServiceSnapshot,
} from './types';

/** Every channel, in the order used everywhere (balance.MARKETING_CHANNELS). */
export const CHANNEL_IDS: readonly ChannelId[] = MARKETING_CHANNELS.map((c) => c.id);
/** Every monthly result, worst first. */
export const MARKETING_OUTCOMES: readonly MarketingOutcome[] = ['flop', 'weak', 'solid', 'hit'];
/** Fatigue and brand are saved in parts per million. */
export const MARKETING_PPM = 1_000_000;
/** The hidden taste is saved x 1000. */
export const TASTE_ONE = 1000;

const SPECS = Object.fromEntries(MARKETING_CHANNELS.map((c) => [c.id, c])) as Record<ChannelId, MarketingChannelSpec>;

/** A channel's published character: name, hint and odds (balance.MARKETING_CHANNELS). */
export function channelSpec(id: ChannelId): MarketingChannelSpec {
  return SPECS[id];
}

export function isChannelId(value: unknown): value is ChannelId {
  return typeof value === 'string' && (CHANNEL_IDS as readonly string[]).includes(value);
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function perChannel<T>(make: (id: ChannelId) => T): Record<ChannelId, T> {
  const out = {} as Record<ChannelId, T>;
  for (const id of CHANNEL_IDS) out[id] = make(id);
  return out;
}

function sumOf(mix: Readonly<Record<ChannelId, number>>): number {
  let sum = 0;
  for (const id of CHANNEL_IDS) sum += mix[id];
  return sum;
}

/** Whole numbers per channel in proportion to `weights`, summing exactly to `total` (largest remainder, ties to the earlier channel; all 0 with no weight). */
function shareOut(weights: Readonly<Record<ChannelId, number>>, total: number): Record<ChannelId, number> {
  const all = sumOf(weights);
  if (!(all > 0) || !(total > 0)) return perChannel(() => 0);
  const raw = perChannel((id) => (weights[id] * total) / all);
  const out = perChannel((id) => Math.floor(raw[id]));
  const order = [...CHANNEL_IDS].sort((a, b) => raw[b] - out[b] - (raw[a] - out[a]) || CHANNEL_IDS.indexOf(a) - CHANNEL_IDS.indexOf(b));
  let left = total - sumOf(out);
  for (let i = 0; left > 0; i = (i + 1) % order.length, left--) out[order[i] as ChannelId] += 1;
  return out;
}

// ---------------------------------------------------------------------------
// The mix
// ---------------------------------------------------------------------------

/** `perMonth` whole dollars in the default mix's proportions (MARKETING_DEFAULT_MIX), summing exactly. */
export function defaultMix(perMonth: number): MarketingMix {
  return shareOut(MARKETING_DEFAULT_MIX, perMonth);
}

/** `mix` scaled to a new total, keeping its proportions and summing exactly (the default mix when it is all 0). */
export function scaleMix(mix: MarketingMix, perMonth: number): MarketingMix {
  return sumOf(mix) > 0 ? shareOut(mix, perMonth) : defaultMix(perMonth);
}

/** A mix's dollars a month. */
export function mixTotal(mix: MarketingMix): number {
  return sumOf(mix);
}

/** Today's mix. Sums to Sales.marketingPerMonth: a stored mix that does not (a budget set by hand) is read scaled to it. */
export function currentMix(state: GameState): MarketingMix {
  const { mix } = state.marketing;
  const total = state.sales.marketingPerMonth;
  return sumOf(mix) === total ? mix : scaleMix(mix, total);
}

/**
 * A town's hidden taste (x 1000 per channel): the channels are dealt evenly
 * spaced places from least to most liked, each nudged a little, and a
 * channel's place moves it by up to its tasteSpread. So every town has
 * favorites worth finding, and none simply likes or hates marketing.
 */
function rollTaste(seed: number): Record<ChannelId, number> {
  const rng = new Rng(deriveSeed(seed, 'marketing-taste'));
  const steps = CHANNEL_IDS.length - 1;
  const places = rng.shuffle(CHANNEL_IDS.map((_, i) => (2 * i) / steps - 1));
  return perChannel((id) => {
    const place = clamp((places[CHANNEL_IDS.indexOf(id)] ?? 0) + (rng.next() - 0.5) / steps, -1, 1);
    return Math.round(TASTE_ONE * (1 + SPECS[id].tasteSpread * place));
  });
}

/**
 * The marketing state of a new game: the default mix, the town's taste,
 * nothing worn, no history. A save from before the mix gets the same at its
 * own budget, with the marketing dollar-days its open month has accrued.
 */
export function newMarketing(seed: number, perMonth: number = MARKETING_DEFAULT_PER_MONTH, dollarDays = 0): MarketingState {
  return {
    mix: defaultMix(perMonth),
    taste: rollTaste(seed),
    fatigue: perChannel(() => 0),
    brand: 0,
    month: { ...emptyMarketingMonth(), dollarDays: defaultMix(dollarDays) },
    history: [],
    orders: newOrders(perMonth),
    log: [],
  };
}

/** Orders that change nothing: the player runs the mix, and is asked about area pushes. */
export function newOrders(perMonth: number): MarketingOrders {
  return { runs: false, budget: perMonth, pushes: 'ask', ahead: 0 };
}

export function emptyMarketingMonth(): MarketingMonth {
  return { dollarDays: perChannel(() => 0), signupsMilli: perChannel(() => 0), outcomes: null, pushes: { spend: 0, signupsMilli: 0 } };
}

/** What is wrong with a mix (every channel a whole number of dollars >= 0, together at most MARKETING_MAX_PER_MONTH, nothing else in it), or null. */
export function mixProblem(mix: unknown): string | null {
  if (typeof mix !== 'object' || mix === null) return 'A marketing mix gives each channel its dollars a month';
  const entries = mix as Record<string, unknown>;
  for (const key of Object.keys(entries)) if (!isChannelId(key)) return `There is no marketing channel ${JSON.stringify(key)}`;
  let total = 0;
  for (const id of CHANNEL_IDS) {
    const dollars = entries[id];
    if (typeof dollars !== 'number' || !Number.isInteger(dollars) || dollars < 0) return `${SPECS[id].name} needs a whole number of dollars a month, $0 or more`;
    total += dollars;
  }
  return total > MARKETING_MAX_PER_MONTH ? `Total marketing budget can't exceed ${formatMoney(MARKETING_MAX_PER_MONTH)} a month (this mix is ${formatMoney(total)})` : null;
}

/**
 * setMarketingMix command: `mix` must pass mixProblem (else rejected, state
 * untouched). Sets the mix and Sales.marketingPerMonth to its sum. Free; it
 * accrues from the next day. A channel first funded mid-month gets the result
 * already rolled for it this month.
 */
export function setMarketingMix(state: GameState, mix: MarketingMix): CommandResult {
  const problem = mixProblem(mix);
  if (problem !== null) return { ok: false, reason: problem };
  state.marketing.mix = perChannel((id) => mix[id]);
  state.sales.marketingPerMonth = sumOf(mix);
  return { ok: true, cost: 0 };
}

// ---------------------------------------------------------------------------
// Pull: what the dollars are worth
// ---------------------------------------------------------------------------

/** The average of a set of results at the odds (x 1000). */
function averageResult(odds: Readonly<Record<MarketingOutcome, number>>, strength: Readonly<Record<MarketingOutcome, number>>): number {
  let sum = 0;
  let weight = 0;
  for (const o of MARKETING_OUTCOMES) {
    sum += odds[o] * strength[o];
    weight += odds[o];
  }
  return weight > 0 ? sum / weight : TASTE_ONE;
}

const AVERAGE_RESULT = perChannel((id) => averageResult(SPECS[id].odds, MARKETING_RESULT_STRENGTH));

/** What a month's result does to a channel against its published average: 1 on average over its odds. */
export function resultFactor(channel: ChannelId, outcome: MarketingOutcome): number {
  return MARKETING_RESULT_STRENGTH[outcome] / AVERAGE_RESULT[channel];
}

/** A neighborhood campaign's strength for its result (1 on average, 1 for solid). */
export function campaignResultFactor(outcome: MarketingOutcome): number {
  return CAMPAIGN_RESULT_STRENGTH[outcome] / 1000;
}

/** One result drawn from odds in percent (one draw). */
function rollOutcome(rng: Rng, odds: Readonly<Record<MarketingOutcome, number>>): MarketingOutcome {
  let total = 0;
  for (const o of MARKETING_OUTCOMES) total += odds[o];
  let r = rng.next() * total;
  for (const o of MARKETING_OUTCOMES) {
    if (r < odds[o]) return o;
    r -= odds[o];
  }
  return 'solid';
}

/** A neighborhood campaign's result (customers.runCampaign; one draw of the marketing stream). */
export function rollCampaign(state: GameState): MarketingOutcome {
  return withRng(state, 'marketing', (rng) => rollOutcome(rng, CAMPAIGN_ODDS));
}

/** Remember an area push (customers.runCampaign): in the month's totals and the log, as the customers its quote gave it times how it turned out. */
export function notePush(state: GameState, node: NodeId, cost: number, customers: number, outcome: MarketingOutcome): void {
  const signupsMilli = Math.round(1000 * customers * campaignResultFactor(outcome));
  const { pushes } = state.marketing.month;
  pushes.spend += cost;
  pushes.signupsMilli += signupsMilli;
  noteDeed(state, { kind: 'push', day: state.day, node, cost, signupsMilli, outcome });
}

/** Add to the log, dropping the oldest past BELLE_LOG_MAX. */
export function noteDeed(state: GameState, deed: MarketingDeed): void {
  state.marketing.log = [...state.marketing.log, deed].slice(-BELLE_LOG_MAX);
}

/** Units in town today (parcels already built), lit or not: who a townWide channel reaches. */
export function homesInTown(state: GameState): number {
  let units = 0;
  for (const parcel of state.city.parcels) if (parcel.appearsDay <= state.day) units += parcel.units;
  return units;
}

/** The homes a channel's dollars are spread over. */
interface Reach {
  passings: number;
  town: number;
}

function reachOf(state: GameState): Reach {
  return { passings: Math.max(1, getService(state).passings), town: Math.max(1, homesInTown(state)) };
}

function dollarsPerHome(spec: MarketingChannelSpec, dollars: number, reach: Reach): number {
  return dollars / (spec.townWide ? reach.town : reach.passings);
}

/** A channel's published pull (effective dollars per home a month) for `dollars` a month, fresh, before taste, luck and the street's fit. */
export function channelPull(channel: ChannelId, dollars: number, passings: number, town: number): number {
  const spec = SPECS[channel];
  if (!(dollars > 0)) return 0;
  const d = dollarsPerHome(spec, dollars, { passings: Math.max(1, passings), town: Math.max(1, town) });
  return (spec.value * d) / (1 + d / spec.halfAt);
}

/** What is left of a channel at `fatigue` (0..1): 1 fresh, its wearFloor fully worn out. */
export function wearFactor(channel: ChannelId, fatigue: number): number {
  return 1 - (1 - SPECS[channel].wearFloor) * clamp(fatigue, 0, 1);
}

/** Where a channel's wear settles at `dollars` a month: x^2 / (1 + x^2), x = dollars per home / wearAt (over at least MARKETING_WEAR_MIN_HOMES homes). */
function wearGoal(spec: MarketingChannelSpec, dollars: number, reach: Reach): number {
  const x = dollarsPerHome(spec, dollars, { passings: Math.max(MARKETING_WEAR_MIN_HOMES, reach.passings), town: Math.max(MARKETING_WEAR_MIN_HOMES, reach.town) }) / spec.wearAt;
  return (x * x) / (1 + x * x);
}

/** How well door hangers suit a street lit `age` days ago. */
export function hangerFit(age: number): number {
  const t = clamp((age - HANGER_NEW_DAYS) / (HANGER_OLD_DAYS - HANGER_NEW_DAYS), 0, 1);
  return HANGER_FIT_NEW + (HANGER_FIT_OLD - HANGER_FIT_NEW) * t;
}

/** How well town events suit a street whose customers are this happy (share; 0 with none). */
export function eventsFit(happyShare: number): number {
  return EVENTS_FIT_BASE + EVENTS_FIT_HAPPY * clamp(happyShare, 0, 1);
}

/** What the channels' fit depends on for one street. */
export interface StreetFit {
  /** Days since it was lit. */
  age: number;
  /** Share of its customers who are happy (0 with none). */
  happyShare: number;
}

/** How well a channel suits a street: 1 as published. */
export function channelFit(channel: ChannelId, street: StreetFit): number {
  return channel === 'hangers' ? hangerFit(street.age) : channel === 'events' ? eventsFit(street.happyShare) : 1;
}

/** Each channel's pull across the network, before a street's fit. */
export type ChannelPulls = Record<ChannelId, number>;

/** What the channels really pull today: wear, the town's taste and this month's results (as published before they are rolled). For the daily steps only. */
export function actualPulls(state: GameState): ChannelPulls {
  const { marketing } = state;
  const mix = currentMix(state);
  const reach = reachOf(state);
  const outcomes = marketing.month.outcomes;
  return perChannel((id) =>
    mix[id] > 0
      ? channelPull(id, mix[id], reach.passings, reach.town) *
        wearFactor(id, marketing.fatigue[id] / MARKETING_PPM) *
        (marketing.taste[id] / TASTE_ONE) *
        (outcomes ? resultFactor(id, outcomes[id]) : 1)
      : 0,
  );
}

/** The pull on a street: the channels' pulls times their fit there. */
export function streetPull(pulls: ChannelPulls, street: StreetFit): number {
  return pulls.mail + pulls.social + pulls.radio + pulls.hangers * hangerFit(street.age) + pulls.events * eventsFit(street.happyShare);
}

/** Marketing's speed-up of switching where the pull is `pull` and `awareness` (0..1) of the homes know you: 1 for none. */
export function marketingSwitchFactor(pull: number, awareness: number): number {
  return pull > 0 ? 1 + ((MARKETING_SWITCH_MAX * pull) / (pull + MARKETING_SWITCH_HALF)) * awareness : 1;
}

/** How much a brand (0..1) lifts the take-rate target: 1 for none, at most 1 + MARKETING_TARGET_LIFT. */
export function brandFactor(brand: number): number {
  return 1 + MARKETING_TARGET_LIFT * clamp(brand, 0, 1);
}

/** Today's lift of every street's take-rate target from months of marketing (stepSales, the reasons, the forecasts). */
export function marketingTargetFactor(state: GameState): number {
  return brandFactor(state.marketing.brand / MARKETING_PPM);
}

/** Where the brand settles at a steady pull (0..1) with this share of your customers happy: people who are let down undo the ads. */
export function brandGoal(pull: number, happyShare: number): number {
  return pull > 0 ? (pull / (pull + MARKETING_BRAND_HALF)) * clamp(happyShare, 0, 1) : 0;
}

/** Share of all customers who are happy today (0 before the first one). */
function happyShareOf(state: GameState): number {
  let happy = 0;
  let units = 0;
  for (const row of streetHappiness(state).values()) {
    happy += row.happy;
    units += row.units;
  }
  return units > 0 ? happy / units : 0;
}

const streetHomes = new WeakMap<ServiceSnapshot, Map<SegmentId, number>>();

/** Homes passed per lit street (once per service snapshot). */
export function homesByStreet(state: GameState, service: ServiceSnapshot = getService(state)): ReadonlyMap<SegmentId, number> {
  let homes = streetHomes.get(service);
  if (!homes) {
    homes = new Map();
    for (const id of service.passedParcels as Iterable<ParcelId>) {
      const parcel = state.city.parcels[id];
      if (parcel) homes.set(parcel.segment, (homes.get(parcel.segment) ?? 0) + parcel.units);
    }
    streetHomes.set(service, homes);
  }
  return homes;
}

/** Each channel's share of a street's pull (they sum to 1; all 0 with no pull). */
export function pullShares(pulls: ChannelPulls, street: StreetFit): Record<ChannelId, number> {
  const total = streetPull(pulls, street);
  return perChannel((id) => (total > 0 ? (pulls[id] * channelFit(id, street)) / total : 0));
}

/** Credit signups to channels (stepSales): `milli` signups x 1000 of a street, split over the channels by `shares`. */
export function creditSignups(state: GameState, milli: number, shares: Readonly<Record<ChannelId, number>>): void {
  if (!(milli > 0)) return;
  const { signupsMilli } = state.marketing.month;
  for (const id of CHANNEL_IDS) signupsMilli[id] += Math.round(milli * shares[id]);
}

// ---------------------------------------------------------------------------
// The day and the month
// ---------------------------------------------------------------------------

/**
 * One day of marketing, run by tick() just before customers.stepCustomers.
 * The month's first step rolls every channel's result (funded or not, so
 * what a player funds never shifts the stream); then each channel wears or
 * recovers and the brand grows or fades by one day at today's mix and
 * customers' happiness.
 */
export function stepMarketing(state: GameState): void {
  const { marketing } = state;
  if (marketing.month.outcomes === null) marketing.month.outcomes = withRng(state, 'marketing', (rng) => perChannel((id) => rollOutcome(rng, SPECS[id].odds)));
  const mix = currentMix(state);
  const reach = reachOf(state);
  for (const id of CHANNEL_IDS) {
    const goal = wearGoal(SPECS[id], mix[id], reach) * MARKETING_PPM;
    marketing.fatigue[id] = clamp(Math.round(marketing.fatigue[id] + (goal - marketing.fatigue[id]) / SPECS[id].wearDays), 0, MARKETING_PPM);
  }
  const pull = sumOf(actualPulls(state));
  const goal = pull > 0 ? brandGoal(pull, happyShareOf(state)) * MARKETING_PPM : 0;
  marketing.brand = clamp(Math.round(marketing.brand + (goal - marketing.brand) / MARKETING_BRAND_DAYS), 0, MARKETING_PPM);
}

/** Accrue one day of the mix (sales.accrueDay, beside the budget's own accrual). */
export function accrueMarketing(state: GameState): void {
  const mix = currentMix(state);
  const { dollarDays } = state.marketing.month;
  for (const id of CHANNEL_IDS) dollarDays[id] += mix[id];
}

/** The least a channel must get in a month to show what it is worth here (dollars). */
function readMinimum(state: GameState, spec: MarketingChannelSpec): number {
  const reach = reachOf(state);
  return Math.max(MARKETING_READ_MIN, MARKETING_READ_PER_HOME * (spec.townWide ? reach.town : reach.passings));
}

/**
 * Marketing's part of a month close (finance.closeMonth, right after
 * sales.closeSalesMonth posted `posted` dollars of marketing): one history
 * record with each funded channel's dollars (summing exactly to `posted`),
 * credited signups, result and what a dollar did against the published
 * average; the town's taste drifts a little; the month resets.
 */
export function closeMarketingMonth(state: GameState, posted: number, lastDay: number): void {
  const { marketing } = state;
  const { month } = marketing;
  const ended = dateOf(lastDay);
  const spend = shareOut(sumOf(month.dollarDays) > 0 ? month.dollarDays : currentMix(state), posted);
  const channels: MarketingChannelMonth[] = [];
  for (const id of CHANNEL_IDS) {
    if (!(spend[id] > 0)) continue;
    const outcome = month.outcomes?.[id] ?? 'solid';
    const worth = spend[id] >= readMinimum(state, SPECS[id]) ? Math.round((marketing.taste[id] / TASTE_ONE) * resultFactor(id, outcome) * 100) : null;
    channels.push({ channel: id, spend: spend[id], signupsMilli: month.signupsMilli[id], outcome, worth });
  }
  marketing.history = [...marketing.history, { year: ended.year, month: ended.month, channels, pushes: month.pushes }].slice(-MARKETING_HISTORY_MONTHS);
  withRng(state, 'marketing', (rng) => {
    for (const id of CHANNEL_IDS) {
      const spread = Math.round(SPECS[id].tasteSpread * TASTE_ONE);
      marketing.taste[id] = clamp(marketing.taste[id] + rng.int(-MARKETING_TASTE_DRIFT, MARKETING_TASTE_DRIFT), TASTE_ONE - spread, TASTE_ONE + spread);
    }
  });
  marketing.month = emptyMarketingMonth();
}

// ---------------------------------------------------------------------------
// What the player can know: learned worth and the report
// ---------------------------------------------------------------------------

/**
 * What the closed months have shown a channel to be worth here, 1 as
 * published: the average of its months' worth with each month's luck taken
 * out (its result is known by then), trusted by n / (n +
 * MARKETING_LEARN_MONTHS). Reads the history only.
 */
export function learnedWorth(state: GameState, channel: ChannelId): number {
  let n = 0;
  let sum = 0;
  for (const month of state.marketing.history) {
    for (const row of month.channels) {
      if (row.channel !== channel || row.worth === null) continue;
      n++;
      sum += row.worth / 100 / resultFactor(channel, row.outcome);
    }
  }
  return n > 0 ? 1 + (n / (n + MARKETING_LEARN_MONTHS)) * (sum / n - 1) : 1;
}

/** One channel in a forecast (marketingOutlook). */
export interface ChannelOutlook {
  channel: ChannelId;
  /** Expected pull while fresh: the published pull x learnedWorth. */
  pull: number;
  /** Wear today and where it settles at this mix, 0..1. */
  fatigue: number;
  wearGoal: number;
}

/**
 * What a mix can be expected to pull, from what the player can know
 * (published averages, today's wear, the closed months). Forecasts play it
 * forward with wearAfter. `passings`: over that many homes passed instead of
 * today's. Never reads the taste or this month's results.
 */
export function marketingOutlook(state: GameState, mix: MarketingMix, passings?: number): ChannelOutlook[] {
  const reach = reachOf(state);
  if (passings !== undefined) reach.passings = Math.max(1, passings);
  return CHANNEL_IDS.map((channel) => ({
    channel,
    pull: mix[channel] > 0 ? channelPull(channel, mix[channel], reach.passings, reach.town) * learnedWorth(state, channel) : 0,
    fatigue: state.marketing.fatigue[channel] / MARKETING_PPM,
    wearGoal: wearGoal(SPECS[channel], mix[channel], reach),
  }));
}

/** A channel's wear `days` on at a steady mix (a forecast step: the share of the way to its goal that a daily 1 / wearDays covers). */
export function wearAfter(channel: ChannelId, fatigue: number, goal: number, days: number): number {
  return fatigue + (goal - fatigue) * Math.min(1, days / (SPECS[channel].wearDays + days / 2));
}

/** The brand `days` on at a steady pull and happy share. */
export function brandAfter(brand: number, pull: number, happyShare: number, days: number): number {
  return brand + (brandGoal(pull, happyShare) - brand) * Math.min(1, days / (MARKETING_BRAND_DAYS + days / 2));
}

/** Each channel's pull expected today at a mix, before a street's fit (`passings` as marketingOutlook). */
export function expectedPulls(state: GameState, mix: MarketingMix = currentMix(state), passings?: number): ChannelPulls {
  const outlook = marketingOutlook(state, mix, passings);
  const pulls = perChannel(() => 0);
  for (const c of outlook) pulls[c.channel] = c.pull * wearFactor(c.channel, c.fatigue);
  return pulls;
}

function resultOf(spend: number, signupsMilli: number): MarketingResult {
  const signups = signupsMilli / 1000;
  return { spend, signups, costPerCustomer: spend > 0 && signups >= 0.05 ? Math.round(spend / signups) : null };
}

/** What a customer brings a month: the average bill (a new household's at the list prices before the first customer) less the running cost per customer, at least $1. */
function customerMargin(state: GameState): number {
  const units = subscriberUnits(state);
  let bill = units > 0 ? monthlyRecurringRevenue(state) / units : 0;
  if (units === 0) {
    const mix = tierMix(state.sales.pricing);
    for (const tier of state.sales.pricing.tiers) bill += mix[tier.id] * tier.price;
  }
  return Math.max(1, bill - perCustomerCost(state));
}

/**
 * What a new customer brings over the quotes' horizon: CUSTOMER_QUOTE_MONTHS
 * of the average bill less the running cost per customer, whole dollars. The
 * one yardstick for growth money: a channel or a campaign
 * (customers.quoteCampaign's `pays`) that costs more per customer does not
 * pay for itself.
 */
export function customerWorth(state: GameState): number {
  return Math.round(customerMargin(state) * CUSTOMER_QUOTE_MONTHS);
}

/** How good a price per customer is (null: it brought nobody): how many times over a customer brings it back within the quotes' horizon (customerWorth; MARKETING_VERDICT_RETURN). For a channel, a whole mix or a campaign. */
export function costVerdict(state: GameState, costPerCustomer: number | null): Exclude<MarketingVerdict, 'new'> {
  return verdictOn(costPerCustomer, customerWorth(state));
}

function verdictOn(costPerCustomer: number | null, worth: number): Exclude<MarketingVerdict, 'new'> {
  if (costPerCustomer === null) return 'poor';
  for (const verdict of ['great', 'good', 'fair'] as const) if (costPerCustomer * MARKETING_VERDICT_RETURN[verdict] <= worth) return verdict;
  return 'poor';
}

/** How well each channel suits the network today: channelFit averaged over the lit homes not signed up yet (1 with none). */
function networkFit(state: GameState): Record<ChannelId, number> {
  const homes = homesByStreet(state);
  const happy = streetHappiness(state);
  const fit = perChannel(() => 0);
  let open = 0;
  for (const entry of state.customers.streets) {
    const units = homes.get(entry.segment) ?? 0;
    const signed = happy.get(entry.segment);
    const left = units - (signed?.units ?? 0);
    if (!(left > 0)) continue;
    const street: StreetFit = { age: state.day - entry.litDay, happyShare: signed && signed.units > 0 ? signed.happy / signed.units : 0 };
    for (const id of CHANNEL_IDS) fit[id] += left * channelFit(id, street);
    open += left;
  }
  return perChannel((id) => (open > 0 ? fit[id] / open : 1));
}

/** Parts suggestMix splits a budget into. */
const SUGGEST_PARTS = 20;

/**
 * A better split of `perMonth` (today's budget unless given), from what the
 * player can know: the money goes a twentieth at a time to the channel whose
 * next dollars pull most in the long run, by its published value, what the
 * closed months have shown (learnedWorth), how it suits the network today
 * and the wear that much spending settles at. Never reads the taste or this
 * month's results. Sums exactly to the budget. Pure.
 */
export function suggestMix(state: GameState, perMonth: number = state.sales.marketingPerMonth): MarketingMix {
  const reach = reachOf(state);
  const fit = networkFit(state);
  const worth = perChannel((id) => learnedWorth(state, id) * fit[id]);
  const pullAt = (id: ChannelId, dollars: number): number => channelPull(id, dollars, reach.passings, reach.town) * wearFactor(id, wearGoal(SPECS[id], dollars, reach)) * worth[id];
  const mix = perChannel(() => 0);
  let left = Math.max(0, Math.floor(perMonth));
  const part = Math.max(1, Math.ceil(left / SUGGEST_PARTS));
  while (left > 0) {
    const dollars = Math.min(part, left);
    let best: ChannelId = CHANNEL_IDS[0]!;
    let most = -Infinity;
    for (const id of CHANNEL_IDS) {
      const gain = pullAt(id, mix[id] + dollars) - pullAt(id, mix[id]);
      if (gain > most) {
        most = gain;
        best = id;
      }
    }
    mix[best] += dollars;
    left -= dollars;
  }
  return mix;
}

/**
 * Marketing at a glance (see MarketingReport): per channel, today's dollars,
 * the last closed month, a month's average over the last
 * MARKETING_AVERAGE_MONTHS, its wear, its fit and a verdict; and the totals.
 * Only what the player can know: no taste, and nothing of the month under
 * way (its results show at the close). Pure.
 */
export function marketingReport(state: GameState): MarketingReport {
  const { marketing } = state;
  const mix = currentMix(state);
  const recent = marketing.history.slice(-MARKETING_AVERAGE_MONTHS);
  const lastMonth = recent.at(-1) ?? null;
  const worth = customerWorth(state);
  const fit = networkFit(state);
  const channels: ChannelReport[] = CHANNEL_IDS.map((channel) => {
    const rows = recent.flatMap((m) => m.channels.filter((c) => c.channel === channel));
    const latest = lastMonth?.channels.find((c) => c.channel === channel);
    const average = averageOf(rows, rows.length);
    return {
      channel,
      spend: mix[channel],
      last: latest ? { ...resultOf(latest.spend, latest.signupsMilli), outcome: latest.outcome } : null,
      average,
      fatigue: marketing.fatigue[channel] / MARKETING_PPM,
      fit: fit[channel],
      verdict: rows.filter((r) => r.worth !== null).length < MARKETING_VERDICT_MIN_MONTHS || average === null ? 'new' : verdictOn(average.costPerCustomer, worth),
    };
  });
  const all = (m: MarketingMonthRecord): MarketingResult => {
    const total = m.channels.reduce((t, c) => ({ spend: t.spend + c.spend, milli: t.milli + c.signupsMilli }), { spend: 0, milli: 0 });
    return resultOf(total.spend, total.milli);
  };
  return {
    channels,
    total: {
      spend: state.sales.marketingPerMonth,
      last: lastMonth ? { ...all(lastMonth), year: lastMonth.year, month: lastMonth.month } : null,
      average: averageOf(recent.flatMap((m) => m.channels), recent.length),
    },
  };
}

/** What a stretch of marketing came to, area pushes included (marketingImpact). */
export interface MarketingImpact {
  /** Closed months counted. */
  months: number;
  spend: number;
  /** Customers it brought who would not have joined, or not for a year: credited signups, and what the pushes should bring in all. */
  customers: number;
  costPerCustomer: number | null;
}

/** What marketing has come to over the last `months` closed months (CUSTOMER_QUOTE_MONTHS). Pure. */
export function marketingImpact(state: GameState, months: number = CUSTOMER_QUOTE_MONTHS): MarketingImpact {
  const recent = state.marketing.history.slice(-months);
  let spend = 0;
  let milli = 0;
  for (const m of recent) {
    spend += m.pushes.spend + m.channels.reduce((t, c) => t + c.spend, 0);
    milli += m.pushes.signupsMilli + m.channels.reduce((t, c) => t + c.signupsMilli, 0);
  }
  const total = resultOf(spend, milli);
  return { months: recent.length, spend, customers: total.signups, costPerCustomer: total.costPerCustomer };
}

function averageOf(rows: readonly MarketingChannelMonth[], months: number): (MarketingResult & { months: number }) | null {
  if (months === 0) return null;
  let spend = 0;
  let milli = 0;
  for (const row of rows) {
    spend += row.spend;
    milli += row.signupsMilli;
  }
  const total = resultOf(spend, milli);
  return { spend: Math.round(spend / months), signups: total.signups / months, costPerCustomer: total.costPerCustomer, months };
}
