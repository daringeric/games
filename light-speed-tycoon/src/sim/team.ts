// The team on auto (tracks.ts says who is). Upkeep once a week and the bigger
// decisions once a month, everybody on auto does the job the player would do
// hands-on:
//
// - Juno joins cabinets that got no light, adds splitters, line cards and
//   circuits before they run out, finishes the streets around cabinets that
//   stand, and builds the next area. From cash only, and never below the
//   reserve the advisor asks for.
// - Belle runs the marketing (autoMarketing.ts), support, referral credits and
//   bundle payoffs.
// - Gus buries overhead cable that costs more to keep fixing.
// - Penny keeps prices near the market and answers cable's deals.
// - Sterling pays back the bank from spare cash. He never borrows.
// - Preston and Rex have nothing to manage: on auto they only speak when asked.
//
// Nobody on auto ever borrows, takes an investor's money, opens a town or
// sells: those stay the player's. What each of them did is in TeamState.log.
//
// It is the advisor's own advice carried out (advisor.planFor), so it keeps
// the promises made there. Rules: pure sim (no DOM, Date, Math.random).

import { buildTrough, planFor } from './advisor';
import type { AdvicePlan } from './advisor';
import { setOrders } from './autoMarketing';
import { CPP_TARGET, OLT_CARD_COST, SPLITTER_COST, TIER_DEFAULTS } from './balance';
import { dateOf } from './calendar';
import { buildOutPlan, smallerBuildPlan } from './coverage';
import { quotePayoffs, whyNotSwitched } from './customers';
import { fundingHint } from './debt';
import { runwayMonths } from './finance';
import { getFeed } from './feed';
import { getService, plannedService, ponPortsUsed, quoteCable } from './network';
import { mapTowns } from './region';
import { buryPlan, reliabilityOf } from './reliability';
import type { BuryPlan, Reliability } from './reliability';
import { segmentsAtNode } from './streets';
import { onAuto, TEAM, TEAM_LOG_MAX, TRACKS } from './tracks';
import type { AdviceId, Cabinet, Command, CommandResult, GameState, PayoffQuote, TeamDeedKind, TeamMember, Track } from './types';

type Apply = (state: GameState, command: Command) => CommandResult;

/** Splitters Juno adds in one town in a week, at most. */
const SPLITTERS_A_WEEK = 6;

/** Gus buries streets that pay for themselves within this many years and save at least this much a year, with at most this share of the cash. */
const BURY_YEARS = 5;
const BURY_SAVES = 1_000;
export const BURY_SHARE = 0.5;

/** Homes tied to a cable bundle that are worth paying off. */
const TIED_WORTH_IT = 15;

/** Juno leaves this many of the usual cushions in the bank when he builds. */
const BUILD_CUSHIONS = 3;

/** Sterling leaves this many of the usual cushions in the bank, and pays back at least this much at a time. */
const REPAY_CUSHIONS = 2;
const REPAY_MIN = 1_000;

/** setTrack command. Belle's track is her marketing orders, in every town. Free. */
export function setTrack(state: GameState, who: unknown, track: unknown): CommandResult {
  if (!TEAM.includes(who as TeamMember)) return { ok: false, reason: `Nobody on the team is called ${JSON.stringify(who)}` };
  if (!TRACKS.includes(track as Track)) return { ok: false, reason: `A track is auto or hands, not ${JSON.stringify(track)}` };
  const member = who as TeamMember;
  const auto = track === 'auto';
  if (member === 'care') mapTowns(state, () => setOrders(state, auto, auto ? 'auto' : 'ask'));
  else state.team.tracks[member] = track as Track;
  return { ok: true, cost: 0 };
}

// ---------------------------------------------------------------------------
// What is worth doing, for the people on auto and for what they suggest hands-on
// ---------------------------------------------------------------------------

/** Whether cash covers `cost` and still leaves the usual cushion. */
export const cashCovers = (state: GameState, cost: number): boolean => fundingHint(state, cost).kind === 'cash';

/** Cabinets that are finished but light nothing, with no cable to the CO in place or on order (a break is not one). */
export function strandedCabinets(state: GameState): Cabinet[] {
  const live = state.network.cabinets.filter((c) => c.stage === 'live');
  if (live.length === 0) return [];
  const { activeCabinets } = getService(state);
  const cutOff = getFeed(state).dark;
  const dark = live.filter((c) => !activeCabinets.has(c.id) && !cutOff.has(c.id));
  if (dark.length === 0) return [];
  const { connectedSegments } = plannedService(state);
  return dark.filter((c) => !segmentsAtNode(state.city, c.node).some((id) => connectedSegments.has(id)));
}

/** Whether Juno, on auto, has the money for the next upgrade or cable he owes: if not, the player has to hear about it. */
export function junoCanPay(state: GameState, need: 'splitter' | 'card' | 'join'): boolean {
  const { olt } = state.network;
  if (need === 'join') return strandedCabinets(state).every((c) => cashCovers(state, joinPlan(state, c).cost));
  const card = need === 'card' || ponPortsUsed(state) >= olt.ponPorts ? OLT_CARD_COST : 0;
  return cashCovers(state, card + (need === 'splitter' ? SPLITTER_COST : 0));
}

/** Overhead streets that cost more to keep fixing than to bury, with half the cash and a cushion left; null when nothing is. Pure. */
export function worthwhileBurial(state: GameState, risk: Reliability, budget: number): BuryPlan | null {
  const plan = buryPlan(state, risk, budget);
  if (!plan || plan.years > BURY_YEARS || plan.saves < BURY_SAVES || !cashCovers(state, plan.cost)) return null;
  return plan;
}

/** Paying off cable bundles, when it is not done yet and brings in more than it costs. Pure. */
export function worthwhilePayoffs(state: GameState): { tied: number; quote: PayoffQuote } | null {
  if (state.customers.payoffs) return null;
  const { tied } = whyNotSwitched(state).overall;
  if (tied < TIED_WORTH_IT) return null;
  const quote = quotePayoffs(state);
  return quote.netValue > 0 && quote.homes >= 1 ? { tied, quote } : null;
}

/** The cable that joins a stranded cabinet to the CO, each street the cheaper way to own. */
function joinPlan(state: GameState, cabinet: Cabinet): { commands: Command[]; cost: number } {
  const plan = buildOutPlan(state, cabinet.node);
  const feeder = new Set(plan.feeder);
  const commands: Command[] = [];
  let cost = 0;
  for (const method of ['aerial', 'underground'] as const) {
    const segments = plan[method].filter((id) => feeder.has(id));
    if (segments.length === 0) continue;
    commands.push({ type: 'layCable', segments, method });
    cost += quoteCable(state, segments, method).cost;
  }
  return { commands, cost };
}

// ---------------------------------------------------------------------------
// Doing it
// ---------------------------------------------------------------------------

/** One person's work in the town in view: orders things and writes them down. */
class Work {
  constructor(
    private readonly state: GameState,
    private readonly apply: Apply,
    private readonly who: TeamMember,
  ) {}

  /** Order it all; whether everything went through. */
  order(kind: TeamDeedKind, commands: readonly Command[], count = 1): boolean {
    if (commands.length === 0) return false;
    let cost = 0;
    let done = 0;
    for (const command of commands) {
      const result = this.apply(this.state, command);
      if (!result.ok) break;
      cost += Math.max(0, result.cost);
      done++;
    }
    if (done > 0) {
      const { log } = this.state.team;
      log.push({ day: this.state.day, town: this.state.town, who: this.who, kind, count, cost: Math.round(cost) });
      while (log.length > TEAM_LOG_MAX) log.shift();
    }
    return done === commands.length;
  }

  /** Carry out a piece of advice, if there is any now that cash covers and `is` allows. */
  follow(id: AdviceId, kind: TeamDeedKind, is: (plan: AdvicePlan) => boolean = () => true): boolean {
    const plan = planFor(this.state, id, false);
    return plan !== null && is(plan) && this.order(kind, plan.commands);
  }
}

/** Juno, weekly: nothing full, nothing dark. */
function keepUp(state: GameState, work: Work): void {
  for (const cabinet of strandedCabinets(state)) {
    const { commands, cost } = joinPlan(state, cabinet);
    if (cashCovers(state, cost)) work.order('join', commands);
  }
  work.follow('addOltCard', 'card');
  for (let i = 0; i < SPLITTERS_A_WEEK && work.follow('addSplitter', 'splitter'); i++);
  const circuit = planFor(state, 'orderCircuit', false);
  if (circuit) work.order(circuit.commands.some((c) => c.type === 'cancelCircuit') ? 'dropCircuit' : 'circuit', circuit.commands);
}

/**
 * Juno, monthly: the rest of the streets around a cabinet that stands, then
 * the next area. One job at a time, and nobody is there to put the brakes on:
 * he waits until the last one is built, keeps BUILD_CUSHIONS in the bank, and
 * opens another area only once the last month paid its own way.
 */
function buildOn(state: GameState, work: Work): void {
  const { cabinets, spans } = state.network;
  if (cabinets.length === 0) {
    const start = planFor(state, 'firstBuild', false);
    if (start) work.order('build', start.commands, homesOf(state, start));
    return;
  }
  if ([...cabinets, ...spans].some((x) => x.stage !== 'live')) return;
  if (state.sales.installsPaused || state.debt.covenant.stage !== 'compliant') return;
  const keep = BUILD_CUSHIONS * fundingHint(state, 0).cushion;
  const spare = state.finance.cash - keep;
  if (spare <= 0) return;
  let best: ReturnType<typeof smallerBuildPlan> = null;
  for (const { node } of cabinets) {
    const plan = smallerBuildPlan(state, node, spare);
    if (!plan || plan.commands.length === 0 || plan.cpp === null || plan.cpp > CPP_TARGET) continue;
    if (best?.cpp != null && plan.cpp >= best.cpp) continue;
    if (state.finance.cash - plan.cost >= buildTrough(state, plan)) best = plan;
  }
  if (best) {
    work.order('finish', best.commands, best.passings);
    return;
  }
  // null: the last month did not burn cash.
  if (runwayMonths(state) !== null) return;
  const next = planFor(state, 'expand', false);
  if (next && next.spend <= spare) work.order('build', next.commands, homesOf(state, next));
}

/** Homes a new area lights, for the log. */
function homesOf(state: GameState, plan: AdvicePlan): number {
  const at = plan.commands.find((c) => c.type === 'placeCabinet');
  return at?.type === 'placeCabinet' ? (smallerBuildPlan(state, at.node, plan.spend)?.passings ?? 1) : 1;
}

/** Penny, monthly: every plan near what the market bears, and a cheap one for the homes that need it. */
function setPrices(state: GameState, work: Work): void {
  work.follow('lineup', 'plan');
  for (let i = 0; i < TIER_DEFAULTS.length; i++) {
    const { tiers, smbMultiplier } = state.sales.pricing;
    const id = planFor(state, 'pricing', false)?.advice.key.split(':')[1];
    const market = TIER_DEFAULTS.find((t) => t.id === id)?.price;
    if (market === undefined) return;
    if (!work.order('price', [{ type: 'setPricing', tiers: tiers.map((t) => ({ id: t.id, price: t.id === id ? market : t.price, offered: t.offered })), smbMultiplier }])) return;
  }
}

/** Sterling, monthly: whatever keeps the bank happy, then the credit line from spare cash. */
function payBack(state: GameState, work: Work): void {
  work.follow('covenantCure', 'repay');
  const spare = state.finance.cash - REPAY_CUSHIONS * fundingHint(state, 0).cushion;
  const amount = Math.floor(Math.min(state.debt.credit.balance, spare));
  if (amount >= Math.min(REPAY_MIN, Math.max(1, state.debt.credit.balance))) work.order('repay', [{ type: 'repayCredit', amount }]);
}

/** Belle, monthly, besides the marketing: support, referral credits and bundle payoffs. */
function lookAfter(state: GameState, work: Work): void {
  work.follow('support', 'support');
  work.follow('growCustomers', 'referrals', (plan) => plan.advice.key === 'growCustomers:referrals');
  if (worthwhilePayoffs(state)) work.order('payoffs', [{ type: 'setPayoffs', on: true }]);
}

/** Days of the month Juno plans a build and Gus a burial: a while after the close, so no day has everybody's sums to do. */
const BUILD_DAY = 5;
const BURY_DAY = 12;

/** The team's part of a day (game.tick, last): upkeep once a week, the bigger decisions once a month. */
export function stepTeam(state: GameState, apply: Apply): void {
  if (state.gameOver) return;
  const { day } = dateOf(state.day);
  const month = day === 1;
  const week = month || state.day % 7 === 0;
  const auto = (who: TeamMember) => onAuto(state, who);
  const work = (who: TeamMember) => new Work(state, apply, who);
  // The bank first: what is owed comes before what is new.
  if (month && auto('banker')) payBack(state, work('banker'));
  if (!week && day !== BUILD_DAY && day !== BURY_DAY) return;
  mapTowns(state, () => {
    if (week && auto('engineer')) keepUp(state, work('engineer'));
    if (week && auto('accountant')) work('accountant').follow('incumbentPromo', 'cableDeal');
    if (month && auto('accountant')) setPrices(state, work('accountant'));
    if (month && auto('care')) lookAfter(state, work('care'));
    if (day === BUILD_DAY && auto('engineer')) buildOn(state, work('engineer'));
    if (day === BURY_DAY && auto('crew') && state.network.spans.some((s) => s.method === 'aerial' && s.stage === 'live')) {
      const plan = worthwhileBurial(state, reliabilityOf(state), Math.floor(state.finance.cash * BURY_SHARE));
      if (plan) work('crew').order('bury', [{ type: 'burySpans', spans: plan.streets.map((s) => s.span) }], plan.streets.length);
    }
  });
}
