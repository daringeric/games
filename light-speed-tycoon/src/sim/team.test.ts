// The team on auto (team.ts): what each of them does without being asked, what
// nobody ever does without the player, and that hands-on nothing happens.

import { describe, expect, it, vi } from 'vitest';
import { applyCommand, newGame, runDays } from './game';
import { START_YEAR } from './balance';
import { ADVICE_KEYS, noticeNeedsAttention, planFor } from './advisor';
import * as incumbent from './incumbent';
import { bestIncumbentAnswer } from './incumbent';
import { mapTowns } from './region';
import { deserialize, serialize } from './save';
import { addLivePlant, makeGridCity, makeTestState } from './testing/fixtures';
import { strandedCabinets } from './team';
import { AUTO_TEAM, onAuto, seenTo, TEAM, trackOf } from './tracks';
import type { CabinetId, Command, GameState, MonthlyReport, TeamMember, Track } from './types';

/** A 6x6 town lit from the CO on day 100, with `share` of its parcels signed up. */
function litTown(share = 0, node?: number): { state: GameState; cabinet: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 6, rows: 6, coAt: [3, 3] }));
  state.day = 100;
  const cabinet = addLivePlant(state, { splitters: 8, ...(node === undefined ? {} : { node }) }) as CabinetId;
  state.finance.cash = 1_000_000;
  state.sales.accounts = state.city.parcels
    .filter((p) => (p.id * 37) % 100 < 100 * share)
    .map((p) => ({ parcel: p.id, cabinet, tierUnits: { fiber500: 0, fiber1g: p.units, fiber2g: 0 }, since: 0, locks: [] }));
  return { state, cabinet };
}

const put = (state: GameState, track: Track, ...who: TeamMember[]) => who.forEach((w) => expect(applyCommand(state, { type: 'setTrack', who: w, track }).ok).toBe(true));
const deeds = (state: GameState, who: TeamMember) => state.team.log.filter((d) => d.who === who).map((d) => d.kind);

describe('the switch', () => {
  it('starts everybody hands-on, but Belle in a game she runs the marketing of', () => {
    for (const who of TEAM) expect(trackOf(newGame(1), who), who).toBe('hands');
    const game = newGame(1, { belle: true });
    for (const who of TEAM) expect(onAuto(game, who), who).toBe(who === 'care');
  });

  it('is the one Belle already had: her marketing orders, either way round', () => {
    const state = newGame(1, { belle: true });
    put(state, 'hands', 'care');
    expect(state.marketing.orders).toMatchObject({ runs: false, pushes: 'ask' });
    applyCommand(state, { type: 'setMarketingOrders', runs: true });
    expect(trackOf(state, 'care')).toBe('auto');
    put(state, 'hands', 'care');
    put(state, 'auto', 'care');
    expect(state.marketing.orders).toMatchObject({ runs: true, pushes: 'ask' });
  });

  it('leaves the ad budget alone, with nothing spent yet too', () => {
    const state = newGame(1, { belle: true });
    const { budget } = state.marketing.orders;
    expect(budget).toBeGreaterThan(0);
    expect(state.sales.marketingPerMonth).toBe(0);
    put(state, 'hands', 'care');
    put(state, 'auto', 'care');
    expect(state.marketing.orders).toMatchObject({ runs: true, budget });
    // What the player spends hands-on is the budget from then on.
    put(state, 'hands', 'care');
    expect(applyCommand(state, { type: 'setMarketing', perMonth: 1_000 }).ok).toBe(true);
    put(state, 'auto', 'care');
    expect(state.marketing.orders.budget).toBe(1_000);
  });

  it('turns down people and tracks it does not know', () => {
    const state = newGame(1);
    for (const bad of [{ who: 'banker', track: 'auto' }, { who: 'investor', track: 'auto' }, { who: 'rival', track: 'hands' }, { who: 'mayor', track: 'auto' }, { who: 'crew', track: 'off' }, { who: 'crew' }]) expect(applyCommand(state, { type: 'setTrack', ...bad } as Command).ok).toBe(false);
  });

  it('is saved, with what they did', () => {
    const { state } = litTown();
    put(state, 'auto', 'engineer', 'crew');
    state.team.log.push({ day: 90, town: 0, who: 'engineer', kind: 'build', count: 40, cost: 90_000 });
    expect(deserialize(serialize(state)).team).toEqual(state.team);
  });

  it('comes with an older save: nobody new on auto', () => {
    const save = JSON.parse(serialize(newGame(3, { belle: true })));
    delete save.team;
    const state = deserialize(JSON.stringify(save));
    for (const who of TEAM) expect(onAuto(state, who), who).toBe(who === 'care');
    expect(state.marketing.orders.pushes).toBe('ask');
  });

  it('means nothing for the banker, the investor and the rival in a save from when they had it, and gives the area pushes back', () => {
    const save = JSON.parse(serialize(newGame(3, { belle: true })));
    for (const who of ['banker', 'investor', 'rival']) save.team.tracks[who] = 'auto';
    save.team.log = [{ day: 0, town: 0, who: 'banker', kind: 'repay', count: 1, cost: 5_000 }];
    save.marketing.orders.pushes = 'auto';
    const state = deserialize(JSON.stringify(save));
    for (const who of ['banker', 'investor', 'rival'] as const) expect(onAuto(state, who), who).toBe(false);
    expect(state.marketing.orders.pushes).toBe('ask');
  });
});

describe('Juno on auto', () => {
  it('gives a full cabinet a splitter within the week; hands-on it stays full', () => {
    for (const track of ['auto', 'hands'] as const) {
      const { state, cabinet } = litTown(0.4);
      const box = state.network.cabinets.find((c) => c.id === cabinet)!;
      box.splitters = 1;
      state.network.version++;
      state.sales.fullCabinets = [cabinet];
      put(state, track, 'engineer');
      runDays(state, 7);
      expect(state.network.cabinets.find((c) => c.id === cabinet)!.splitters > 1, track).toBe(track === 'auto');
    }
  });

  it('runs cable to a cabinet that stands in the dark', () => {
    const { state } = litTown(0, 0);
    state.network.spans = [];
    state.network.version++;
    expect(strandedCabinets(state)).toHaveLength(1);
    put(state, 'auto', 'engineer');
    runDays(state, 7);
    expect(deeds(state, 'engineer')).toContain('join');
    expect(strandedCabinets(state)).toHaveLength(0);
  });

  it('waits for the player where the CO has no port free, and never touches the CO or the internet circuits', () => {
    const { state, cabinet } = litTown(0.4);
    const box = state.network.cabinets.find((c) => c.id === cabinet)!;
    box.splitters = 1;
    state.network.olt.ponPorts = 1;
    state.network.version++;
    state.sales.fullCabinets = [cabinet];
    const before = JSON.stringify([state.network.olt, state.internet.circuits.map((c) => c.id)]);
    put(state, 'auto', 'engineer');
    runDays(state, 40);
    expect(JSON.stringify([state.network.olt, state.internet.circuits.map((c) => c.id)])).toBe(before);
    expect(state.network.cabinets.find((c) => c.id === cabinet)!.splitters).toBe(1);
  });
});

describe('the decisions', () => {
  it('stay the player’s with everybody on auto: nothing is built, priced, borrowed or paid back', () => {
    const { state } = litTown(0.3);
    put(state, 'auto', ...AUTO_TEAM);
    const { tiers, smbMultiplier } = state.sales.pricing;
    applyCommand(state, { type: 'setPricing', tiers: tiers.map((t) => ({ id: t.id, price: Math.round(t.price * 1.2), offered: t.offered })), smbMultiplier });
    state.debt.credit.balance = 20_000;
    const kept = () => JSON.stringify([state.sales.pricing.tiers.map((t) => t.price), state.sales.promo, state.customers.supportLevel, state.customers.referrals, state.customers.payoffs, state.network.cabinets.length, state.network.spans.length, state.debt.credit.balance, state.debt.loans, state.towns.length]);
    const before = kept();
    runDays(state, 200);
    expect(kept()).toBe(before);
  });

  it('and hands-on nothing happens at all', () => {
    const state = newGame(99, { belle: true });
    runDays(state, 200);
    expect(state.network.cabinets).toEqual([]);
    expect(state.team.log).toEqual([]);
  });
});

describe('what the player still hears about', () => {
  it('is a full cabinet Juno has no money for', () => {
    const { state, cabinet } = litTown();
    state.sales.fullCabinets = [cabinet];
    put(state, 'auto', 'engineer');
    const heard = () => [seenTo(state, ADVICE_KEYS.addSplitter(cabinet)), noticeNeedsAttention(state, { kind: 'cabinetFull', cabinet })];
    expect(heard()).toEqual([true, false]);
    state.finance.cash = 300;
    expect(heard()).toEqual([false, true]);
  });

  it('is a cable deal an intro promo answers best: that is a price', () => {
    const { state, cabinet } = litTown(0.5);
    put(state, 'auto', 'accountant');
    const key = ADVICE_KEYS.incumbentPromo(cabinet);
    const best = vi.spyOn(incumbent, 'bestIncumbentAnswer');
    const real = incumbent.bestIncumbentAnswer(state, cabinet);
    best.mockReturnValue({ ...real, kind: 'introPromo' });
    expect(seenTo(state, key)).toBe(false);
    best.mockReturnValue({ ...real, kind: 'retention' });
    expect(seenTo(state, key)).toBe(true);
    best.mockRestore();
  });
});

describe('the others on auto', () => {
  it('Penny sends a retention offer where it pays, once, and it is on record with what it comes to', () => {
    for (const track of ['auto', 'hands'] as const) {
      const { state, cabinet } = litTown(0.4);
      state.sales.incumbentPromos = [{ cabinet, price: 45, startDay: 95, endDay: 365, quietUntil: 700, answered: false, answeredWithPromo: false } as never];
      const pays = bestIncumbentAnswer(state, cabinet).kind === 'retention';
      expect(pays).toBe(true);
      put(state, track, 'accountant');
      runDays(state, 14);
      expect(state.sales.incumbentPromos[0]!.answered, track).toBe(track === 'auto');
      const [deed, ...more] = state.team.log;
      expect(more).toEqual([]);
      if (track === 'auto') expect(deed).toMatchObject({ who: 'accountant', kind: 'cableDeal' });
      if (deed) expect([deed.count > 0, deed.cost > 0]).toEqual([true, true]);
    }
  });

  it('Gus buries at most three streets a month', () => {
    const state = newGame(99);
    state.finance.cash = 3_000_000;
    const plan = planFor(state, 'firstBuild');
    for (const c of plan!.commands) applyCommand(state, c);
    put(state, 'auto', 'crew');
    runDays(state, 365 * 2);
    for (const deed of state.team.log) expect([deed.who, deed.kind, deed.count <= 3]).toEqual(['crew', 'bury', true]);
  });
});

describe('several towns', () => {
  it('are all looked after, whichever is in view', () => {
    const state = newGame(5);
    state.finance.cash = 9_000_000;
    const month = { totals: { revenue: 50_000, overhead: -20_000 }, net: 30_000, year: START_YEAR, passings: 0, cashEnd: 0 };
    state.finance.reports = [1, 2, 3].map((m) => ({ ...month, month: m }) as MonthlyReport);
    expect(applyCommand(state, { type: 'openTown', town: 1 }).ok).toBe(true);
    put(state, 'auto', 'care');
    expect(mapTowns(state, () => trackOf(state, 'care'))).toEqual(['auto', 'auto']);
  });
});
