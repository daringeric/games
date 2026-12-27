// What still reaches the player (events.ts, suggestions.ts): on auto a
// character is quiet about what they handle, money trouble and outages always
// get through, and small things are never a pill over the map.

import { describe, expect, it } from 'vitest';
import { applyCommand } from '../sim/game';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import { TEAM } from '../sim/tracks';
import type { CabinetId, GameState, Notice, TeamMember } from '../sim/types';
import { CAST } from './cast';
import { alertsOf, worthAPill } from './events';
import { nextStep } from './nextStep';
import { seenTo, speaksUnasked } from './suggestions';
import type { Suggestion } from './suggestions';
import { deedWords, ON_AUTO } from './trackSwitch';

function litTown(node?: number): { state: GameState; cabinet: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 6, rows: 6, coAt: [3, 3] }));
  state.day = 100;
  const cabinet = addLivePlant(state, { splitters: 8, ...(node === undefined ? {} : { node }) }) as CabinetId;
  state.finance.cash = 1_000_000;
  return { state, cabinet };
}
const auto = (state: GameState, ...who: TeamMember[]) => who.forEach((w) => applyCommand(state, { type: 'setTrack', who: w, track: 'auto' }));
const keys = (state: GameState) => alertsOf(state).map((a) => a.key);
const pill = (state: GameState, kind: Notice['kind']) => worthAPill({ id: 1, day: 100, kind, message: '' } as Notice, state);
const about = (who: Suggestion['who'], key: string | null): Suggestion => ({ who, key, mood: 'friendly', text: '', detail: '', buttons: [] });

describe('alerts', () => {
  it('leave out what Juno sees to on auto, unless the money is not there', () => {
    const { state, cabinet } = litTown();
    state.sales.fullCabinets = [cabinet];
    expect(keys(state)).toContain('cabinetFull');
    auto(state, 'engineer');
    expect(keys(state)).not.toContain('cabinetFull');
    state.finance.cash = 500;
    expect(keys(state)).toContain('cabinetFull');
  });

  it('call a cabinet dark only while no cable to it is ordered, on either track', () => {
    const { state } = litTown(0);
    const spans = state.network.spans;
    state.network.spans = [];
    state.network.version++;
    expect(keys(state)).toContain('dark');
    auto(state, 'engineer');
    expect(keys(state)).not.toContain('dark');
    applyCommand(state, { type: 'setTrack', who: 'engineer', track: 'hands' });
    state.network.spans = spans.map((s) => ({ ...s, stage: 'constructing' as const }));
    state.network.version++;
    expect(keys(state)).not.toContain('dark');
  });

  it('always show money trouble and outages', () => {
    const { state } = litTown();
    auto(state, ...TEAM);
    state.finance.cash = -10;
    state.network.spans[0]!.outage = { cause: 'digIn', daysLeft: 3, storm: null } as never;
    expect(keys(state)).toEqual(expect.arrayContaining(['cash', 'outage']));
  });
});

describe('pills', () => {
  it('are never about small things', () => {
    const { state } = litTown();
    for (const kind of ['circuitLive', 'priceStep', 'serviceRestored', 'buyersUp', 'cablePrice', 'storm'] as const) expect(pill(state, kind), kind).toBe(false);
  });

  it('are about the rest while its owner is hands-on, and about money trouble and outages always', () => {
    const { state } = litTown();
    for (const on of [false, true]) {
      if (on) auto(state, ...TEAM);
      for (const kind of ['cabinetFull', 'incumbentPromo', 'loanPaidOff'] as const) expect(pill(state, kind), `${kind} ${on}`).toBe(!on);
      for (const kind of ['insolvencyWarning', 'paymentMissed', 'loansCalled', 'digIn', 'serviceLost', 'milestone', 'buyoutOffer'] as const) expect(pill(state, kind), `${kind} ${on}`).toBe(true);
    }
  });
});

describe('suggestions', () => {
  it('keep quiet on auto, but for money trouble; what they handle is not said at all', () => {
    const { state } = litTown();
    const say = about('engineer', 'addSplitter:cabinet:1');
    expect(speaksUnasked(state, say)).toBe(true);
    auto(state, ...TEAM);
    expect([speaksUnasked(state, say), seenTo(state, say)]).toEqual([false, true]);
    // Only the player opens a town: still there to be asked about.
    const town = about('engineer', 'openTown');
    expect([speaksUnasked(state, town), seenTo(state, town)]).toEqual([false, false]);
    expect(speaksUnasked(state, about('accountant', 'cashRunway'))).toBe(true);
    expect(speaksUnasked(state, about('banker', 'paymentShort'))).toBe(true);
  });

  it('have Belle ask about an area push on auto only when told to ask', () => {
    const { state, cabinet } = litTown();
    auto(state, 'care');
    const push = about('care', `growCustomers:campaign:${cabinet}`);
    expect(speaksUnasked(state, push)).toBe(false);
    applyCommand(state, { type: 'setMarketingOrders', pushes: 'ask' });
    expect(speaksUnasked(state, push)).toBe(true);
  });
});

describe('words', () => {
  it('say what everybody does on auto, by name', () => {
    for (const who of TEAM) expect(ON_AUTO[who]).toContain(CAST[who].name);
  });

  it('put a deed on one line', () => {
    expect(deedWords({ day: 0, town: 0, who: 'engineer', kind: 'build', count: 140, cost: 96_000 })).toMatch(/: New area, 140 homes, \$96,000$/);
    expect(deedWords({ day: 0, town: 0, who: 'accountant', kind: 'price', count: 1, cost: 0 })).toMatch(/: Price moved near the market$/);
  });

  it('leave out the first steps while Juno builds', () => {
    const state = makeTestState();
    expect(nextStep(state, true, { touch: false, narrow: false })).not.toBeNull();
    auto(state, 'engineer');
    expect(nextStep(state, true, { touch: false, narrow: false })).toBeNull();
  });
});
