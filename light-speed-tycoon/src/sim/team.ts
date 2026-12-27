// The team on auto (tracks.ts says who is): the day-to-day work, once a week or
// once a month, so the player is left with the decisions.
//
// - Juno upgrades full cabinets, and runs cable to those that got no light. He
//   never lights a new street, and the CO (line cards, internet circuits) is
//   the player's: with no port free there, the cabinets wait for that.
// - Belle splits the marketing budget over the ads that work (autoMarketing.ts).
// - Gus buries the overhead streets that cost most to keep fixing, a few at a
//   time.
// - Penny sends a retention offer where the cable company runs a deal, if it
//   pays. Never an intro promo: that is a price.
//
// Where to build, the CO, prices, budgets, support, area pushes, loans, investors,
// towns and selling stay the player's. What each of them did is in
// TeamState.log.
//
// It is the advisor's own advice carried out (advisor.planFor), so it keeps
// the promises made there. Rules: pure sim (no DOM, Date, Math.random).

import { planFor } from './advisor';
import { setOrders } from './autoMarketing';
import { SPLITTER_COST } from './balance';
import { dateOf } from './calendar';
import { buildOutPlan } from './coverage';
import { quotePayoffs, whyNotSwitched } from './customers';
import { fundingHint } from './debt';
import { getFeed } from './feed';
import { getService, plannedService, quoteCable } from './network';
import { activePromos, bestIncumbentAnswer } from './incumbent';
import { mapTowns } from './region';
import { buryPlan, reliabilityOf } from './reliability';
import type { BuryPlan, Reliability } from './reliability';
import { segmentsAtNode } from './streets';
import { hasAuto, onAuto, TEAM, TEAM_LOG_MAX, TRACKS } from './tracks';
import type { AdviceId, Cabinet, Command, CommandResult, GameState, PayoffQuote, TeamDeedKind, TeamMember, Track } from './types';

type Apply = (state: GameState, command: Command) => CommandResult;

/** Splitters Juno adds in one town in a week, at most. */
const SPLITTERS_A_WEEK = 6;

/** Gus suggests burying streets that pay for themselves within this many years and save at least this much a year, with at most this share of the cash. */
const BURY_YEARS = 5;
const BURY_SAVES = 1_000;
export const BURY_SHARE = 0.5;
/** On auto he buries at most this many streets a month, with at most this share of the cash. */
const BURY_A_MONTH = 3;
const BURY_AUTO_SHARE = 0.1;

/** Homes tied to a cable bundle that are worth paying off. */
const TIED_WORTH_IT = 15;

/** setTrack command. Belle's track is her marketing orders, in every town. Free. */
export function setTrack(state: GameState, who: unknown, track: unknown): CommandResult {
  if (!TEAM.includes(who as TeamMember)) return { ok: false, reason: `Nobody on the team is called ${JSON.stringify(who)}` };
  if (!TRACKS.includes(track as Track)) return { ok: false, reason: `A track is auto or hands, not ${JSON.stringify(track)}` };
  const member = who as TeamMember;
  if (!hasAuto(member)) return { ok: false, reason: 'That part of the business is always yours' };
  if (member === 'care') mapTowns(state, () => setOrders(state, track === 'auto', undefined));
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
export function junoCanPay(state: GameState, need: 'splitter' | 'join'): boolean {
  return need === 'join' ? strandedCabinets(state).every((c) => cashCovers(state, joinPlan(state, c).cost)) : cashCovers(state, SPLITTER_COST);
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

  /** Order it all; whether everything went through. `costs`: what it comes to, when that is not paid today. */
  order(kind: TeamDeedKind, commands: readonly Command[], count = 1, costs = 0): boolean {
    if (commands.length === 0) return false;
    let cost = costs;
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

  /** Carry out a piece of advice, if there is any now that cash covers. */
  follow(id: AdviceId, kind: TeamDeedKind): boolean {
    const plan = planFor(this.state, id, false);
    return plan !== null && this.order(kind, plan.commands);
  }
}

/** Juno, weekly: no cabinet full, none dark. */
function keepUp(state: GameState, work: Work): void {
  for (const cabinet of strandedCabinets(state)) {
    const { commands, cost } = joinPlan(state, cabinet);
    if (cashCovers(state, cost)) work.order('join', commands);
  }
  for (let i = 0; i < SPLITTERS_A_WEEK && work.follow('addSplitter', 'splitter'); i++);
}

/** Penny, weekly: a retention offer for every deal of cable's it pays to answer. */
function answerDeals(state: GameState, work: Work): void {
  if (state.finance.cash < 0) return;
  for (const { cabinet, answered } of activePromos(state)) {
    if (answered) continue;
    const { kind, retention } = bestIncumbentAnswer(state, cabinet);
    if (kind === 'retention') work.order('cableDeal', [{ type: 'answerIncumbent', cabinet }], retention.units, retention.totalCost);
  }
}

/** Gus, monthly: the streets that cost most to keep fixing, a few of them, while cash covers it. */
function buryWorst(state: GameState, work: Work): void {
  if (!state.network.spans.some((s) => s.method === 'aerial' && s.stage === 'live')) return;
  const plan = buryPlan(state, reliabilityOf(state), Math.floor(state.finance.cash * BURY_AUTO_SHARE));
  if (!plan || plan.years > BURY_YEARS || !cashCovers(state, plan.cost)) return;
  const streets = plan.streets.slice(0, BURY_A_MONTH);
  work.order('bury', [{ type: 'burySpans', spans: streets.map((s) => s.span) }], streets.length);
}

/** Day of the month Gus looks: a while after the close, which has sums enough. */
const BURY_DAY = 12;

/** The team's part of a day (game.tick, last). */
export function stepTeam(state: GameState, apply: Apply): void {
  if (state.gameOver) return;
  const { day } = dateOf(state.day);
  const week = day === 1 || state.day % 7 === 0;
  if (!week && day !== BURY_DAY) return;
  const auto = (who: TeamMember) => onAuto(state, who);
  if (!auto('engineer') && !auto('accountant') && !auto('crew')) return;
  const work = (who: TeamMember) => new Work(state, apply, who);
  mapTowns(state, () => {
    if (week && auto('engineer')) keepUp(state, work('engineer'));
    if (week && auto('accountant')) answerDeals(state, work('accountant'));
    if (day === BURY_DAY && auto('crew')) buryWorst(state, work('crew'));
  });
}
