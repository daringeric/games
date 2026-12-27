// Two tracks for the people with day-to-day work (AUTO_TEAM): hands-on, the
// player does it and they speak up about it; on auto they do it themselves and
// keep quiet about it (HANDLED). Everything else is always the player's,
// whatever the track: where to build, the CO, the core internet, prices, budgets, support, area pushes,
// loans, investors, towns and selling. So the banker, the investor and the
// rival have no track (owner decision). team.ts does the work. Belle's track is
// the one she already had: the marketing orders of the town in view.
//
// Rules: pure sim.

import { SPLITTER_COST } from './balance';
import { fundingHint } from './debt';
import { bestIncumbentAnswer } from './incumbent';
import type { GameState, TeamMember, TeamState, Track } from './types';

export const TEAM: readonly TeamMember[] = ['engineer', 'care', 'crew', 'accountant', 'banker', 'investor', 'rival'];
/** Those with work to put on auto. */
export const AUTO_TEAM: readonly TeamMember[] = ['engineer', 'care', 'crew', 'accountant'];
export const TRACKS: readonly Track[] = ['auto', 'hands'];

/** Most entries TeamState.log keeps. */
export const TEAM_LOG_MAX = 30;

/** A new team: everybody hands-on (Belle's track is in the marketing orders). */
export function newTeam(): TeamState {
  return { tracks: { engineer: 'hands', crew: 'hands', accountant: 'hands', banker: 'hands', investor: 'hands', rival: 'hands' }, log: [] };
}

export const hasAuto = (who: TeamMember): boolean => AUTO_TEAM.includes(who);

/** Saves may still have the others on auto, from when everybody had the switch: it means nothing. */
export function trackOf(state: GameState, who: TeamMember): Track {
  if (!hasAuto(who)) return 'hands';
  if (who === 'care') return state.marketing.orders.runs ? 'auto' : 'hands';
  return state.team.tracks[who];
}

export const onAuto = (state: GameState, who: TeamMember): boolean => trackOf(state, who) === 'auto';

/** What each of them sees to on auto, by how the key of the advice or suggestion about it starts. */
const HANDLED: Partial<Record<TeamMember, readonly string[]>> = {
  engineer: ['addSplitter'],
  care: ['growCustomers:mix', 'growCustomers:hint'],
  crew: ['stormUnderground', 'say:bury'],
  accountant: ['incumbentPromo'],
};

/** Whether cash covers `cost` and still leaves the usual cushion. */
export const cashCovers = (state: GameState, cost: number): boolean => fundingHint(state, cost).kind === 'cash';

/** Whether Juno is on auto with the money for the next cabinet upgrade. Without it the player has to hear about full cabinets. */
export const junoUpgrades = (state: GameState): boolean => onAuto(state, 'engineer') && cashCovers(state, SPLITTER_COST);

/** Whether `who`, on auto, can do what this is about: Juno needs the cash, and an intro promo is a price, so not Penny's to set. */
function ableTo(state: GameState, who: TeamMember, key: string): boolean {
  if (who === 'engineer') return junoUpgrades(state);
  if (who === 'accountant') return bestIncumbentAnswer(state, Number(key.split(':').at(-1))).kind !== 'introPromo';
  return true;
}

/** Whether somebody on auto is seeing to this already, so there is nothing for the player to hear or do. */
export function seenTo(state: GameState, key: string): boolean {
  return AUTO_TEAM.some((who) => onAuto(state, who) && HANDLED[who]!.some((start) => key.startsWith(start)) && ableTo(state, who, key));
}
