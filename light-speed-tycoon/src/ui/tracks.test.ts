// What still reaches the player (events.ts, suggestions.ts): on auto a
// character is quiet about what they handle, money trouble and outages always
// get through, and small things are never a pill over the map.

import { describe, expect, it } from 'vitest';
import { applyCommand } from '../sim/game';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import { AUTO_TEAM, seenTo, TEAM } from '../sim/tracks';
import type { CabinetId, GameState, Notice, TeamMember } from '../sim/types';
import { CAST } from './cast';
import { alertsOf, worthAPill } from './events';
import { nextStep } from './nextStep';
import { dealWords } from './dealBox';
import { deedWords, TRACK_WORDS } from './trackSwitch';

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
    auto(state, ...AUTO_TEAM);
    state.finance.cash = -10;
    state.network.spans[0]!.outage = { cause: 'digIn', daysLeft: 3, storm: null } as never;
    expect(keys(state)).toEqual(expect.arrayContaining(['cash', 'outage']));
  });
});

describe('pills', () => {
  it('are never about small things', () => {
    const { state } = litTown();
    for (const kind of ['circuitLive', 'cableDown', 'priceStep', 'serviceRestored', 'buyersUp', 'cablePrice', 'storm'] as const) expect(pill(state, kind), kind).toBe(false);
  });

  it('are about the rest while its owner is hands-on, and about money trouble and outages always', () => {
    const { state } = litTown();
    for (const on of [false, true]) {
      if (on) auto(state, ...AUTO_TEAM);
      for (const kind of ['cabinetFull', 'incumbentPromo'] as const) expect(pill(state, kind), `${kind} ${on}`).toBe(!on);
      for (const kind of ['insolvencyWarning', 'paymentMissed', 'loansCalled', 'digIn', 'serviceLost', 'milestone', 'buyoutOffer', 'oltFull', 'internetFull'] as const) expect(pill(state, kind), `${kind} ${on}`).toBe(true);
    }
  });
});

describe('the CO', () => {
  it('is the player’s: full, it gets an alert with Juno on auto too, and says it for the cabinets waiting on it', () => {
    const { state, cabinet } = litTown();
    auto(state, 'engineer');
    state.network.olt.ponPorts = 0;
    state.sales.fullCabinets = [cabinet];
    expect(keys(state)).toContain('coFull');
    expect(keys(state)).not.toContain('cabinetFull');
  });
});

describe('suggestions', () => {
  it('are left out only about what somebody on auto sees to', () => {
    const { state, cabinet } = litTown();
    const handled = ['addSplitter:cabinet:1', 'growCustomers:mix', 'say:bury', 'incumbentPromo:cabinet:1'];
    for (const key of handled) expect(seenTo(state, key), key).toBe(false);
    auto(state, ...AUTO_TEAM);
    for (const key of handled) expect(seenTo(state, key), key).toBe(true);
    // Always the player's.
    for (const key of ['addOltCard', 'orderCircuit', 'expand', 'pricing', 'support', `growCustomers:campaign:${cabinet}`, 'growCustomers:marketing', 'say:moreBudget', 'paymentShort', 'cashRunway']) expect(seenTo(state, key), key).toBe(false);
  });
});

describe('cable deals on Penny’s card', () => {
  /** A deal around the cabinet, with customers there to lose. */
  function dealTown(): { state: GameState; cabinet: CabinetId } {
    const { state, cabinet } = litTown();
    state.sales.accounts = state.city.parcels.slice(0, 40).map((p) => ({ parcel: p.id, cabinet, tierUnits: { fiber500: 0, fiber1g: p.units, fiber2g: 0 }, since: 0, locks: [] }));
    state.sales.incumbentPromos = [{ cabinet, price: 45, startDay: 90, endDay: 181, quietUntil: 400, answered: false, answeredWithPromo: false } as never];
    return { state, cabinet };
  }

  it('say what cable charges, what the offer gives, costs and keeps, and have the button', () => {
    const { state } = dealTown();
    const [deal] = dealWords(state);
    expect(deal!.title).toMatch(/^Cable deal near .+ & /);
    expect(deal!.deal).toMatch(/^Cable charges \$45 a month instead of \$\d+ until Jul 1, \d+\. Some of your \d+ customers there may switch\.$/);
    expect(deal!.answer).toMatch(/^A retention offer gives them \d+% off until then\. It costs about \$[\d,]+ in bills and keeps /);
    expect(deal!.send).toMatch(/^Send \d+% off$/);
  });

  it('say it was sent, and leave the button out while Penny does it', () => {
    const { state, cabinet } = dealTown();
    auto(state, 'accountant');
    expect(dealWords(state)[0]).toMatchObject({ sent: false, send: null });
    expect(applyCommand(state, { type: 'answerIncumbent', cabinet }).ok).toBe(true);
    expect(dealWords(state)[0]).toMatchObject({ sent: true, send: null });
    expect(dealWords(state)[0]!.answer).toMatch(/^Retention offer sent: /);
  });

  it('are gone when cable runs none', () => {
    expect(dealWords(litTown().state)).toEqual([]);
  });
});

describe('words', () => {
  it('name the job, what happens on either track and what stays the player’s, for everybody with a switch', () => {
    expect(Object.keys(TRACK_WORDS).sort()).toEqual([...AUTO_TEAM].sort());
    for (const who of AUTO_TEAM) expect(TRACK_WORDS[who]!.auto).toContain(CAST[who].name);
    expect(AUTO_TEAM.length).toBeLessThan(TEAM.length);
  });

  it('put a deed on one line', () => {
    expect(deedWords({ day: 0, town: 0, who: 'engineer', kind: 'build', count: 140, cost: 96_000 })).toMatch(/: New area, 140 homes, \$96,000$/);
    expect(deedWords({ day: 0, town: 0, who: 'accountant', kind: 'price', count: 1, cost: 0 })).toMatch(/: Price moved near the market$/);
  });

  it('keep the first steps with Juno on auto: building is the player’s', () => {
    const state = makeTestState();
    auto(state, 'engineer');
    expect(nextStep(state, true, { touch: false, narrow: false })).not.toBeNull();
  });
});
