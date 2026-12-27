// Two tracks for everybody on the team: hands-on, the player makes the calls
// in that person's part of the business and they speak up about it; on auto
// they manage it themselves and keep quiet about what they are handling.
// team.ts does the managing. Belle's track is the one she already had: the
// marketing orders of the town in view.
//
// Money trouble and outages get through on either track (LOUD_ADVICE here,
// and the alerts and notices the UI never holds back: ui/tracks.ts).
//
// Rules: pure sim.

import type { AdviceId, GameState, TeamMember, TeamState, Track } from './types';

export const TEAM: readonly TeamMember[] = ['engineer', 'care', 'crew', 'accountant', 'banker', 'investor', 'rival'];
export const TRACKS: readonly Track[] = ['auto', 'hands'];

/** Most entries TeamState.log keeps. */
export const TEAM_LOG_MAX = 30;

/** A new team: everybody hands-on (Belle's track is in the marketing orders). */
export function newTeam(): TeamState {
  return { tracks: { engineer: 'hands', crew: 'hands', accountant: 'hands', banker: 'hands', investor: 'hands', rival: 'hands' }, log: [] };
}

export function trackOf(state: GameState, who: TeamMember): Track {
  if (who === 'care') return state.marketing.orders.runs ? 'auto' : 'hands';
  return state.team.tracks[who];
}

export const onAuto = (state: GameState, who: TeamMember): boolean => trackOf(state, who) === 'auto';

/** Whose job each piece of advice is. */
export const ADVICE_OWNER: Readonly<Record<AdviceId, TeamMember>> = {
  addSplitter: 'engineer',
  addOltCard: 'engineer',
  orderCircuit: 'engineer',
  expand: 'engineer',
  firstBuild: 'engineer',
  openTown: 'engineer',
  outages: 'crew',
  stormUnderground: 'crew',
  support: 'care',
  growCustomers: 'care',
  cashRunway: 'accountant',
  takeRate: 'accountant',
  pricing: 'accountant',
  lineup: 'accountant',
  redCpp: 'accountant',
  incumbentPromo: 'accountant',
  paymentShort: 'banker',
  loansCalled: 'banker',
  covenantCure: 'banker',
  frozenSweep: 'banker',
};

/** Money trouble and outages: said on auto too. */
const LOUD_ADVICE: ReadonlySet<AdviceId> = new Set<AdviceId>(['cashRunway', 'paymentShort', 'loansCalled', 'covenantCure', 'frozenSweep', 'outages']);

/** Whether advice reaches the player unasked: its owner is hands-on, or it is money trouble or an outage. */
export function speaksUp(state: GameState, id: AdviceId): boolean {
  return LOUD_ADVICE.has(id) || !onAuto(state, ADVICE_OWNER[id]);
}
