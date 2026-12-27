// The team on auto (team.ts): what each of them does without being asked, what
// nobody ever does without the player, and that hands-on nothing happens.

import { describe, expect, it } from 'vitest';
import { applyCommand, newGame, runDays } from './game';
import { START_YEAR } from './balance';
import { mapTowns } from './region';
import { deserialize, serialize } from './save';
import { addLivePlant, makeGridCity, makeTestState } from './testing/fixtures';
import { strandedCabinets } from './team';
import { onAuto, TEAM, trackOf } from './tracks';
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
    expect(state.marketing.orders).toMatchObject({ runs: true, pushes: 'auto' });
  });

  it('turns down people and tracks it does not know', () => {
    const state = newGame(1);
    for (const bad of [{ who: 'mayor', track: 'auto' }, { who: 'crew', track: 'off' }, { who: 'crew' }]) expect(applyCommand(state, { type: 'setTrack', ...bad } as Command).ok).toBe(false);
  });

  it('is saved, with what they did', () => {
    const { state } = litTown();
    put(state, 'auto', 'engineer', 'rival');
    state.team.log.push({ day: 90, town: 0, who: 'engineer', kind: 'build', count: 40, cost: 90_000 });
    expect(deserialize(serialize(state)).team).toEqual(state.team);
  });

  it('comes with an older save: nobody new on auto, and Belle starts the area pushes herself if she ran things', () => {
    const save = JSON.parse(serialize(newGame(3, { belle: true })));
    delete save.team;
    save.marketing.orders.pushes = 'ask';
    const state = deserialize(JSON.stringify(save));
    for (const who of TEAM) expect(onAuto(state, who), who).toBe(who === 'care');
    expect(state.marketing.orders.pushes).toBe('auto');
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

  it('builds a town from nothing, keeps the company going for years, and never borrows', () => {
    const state = newGame(99, { belle: true });
    put(state, 'auto', ...TEAM);
    runDays(state, 365 * 3);
    expect(state.gameOver).toBeNull();
    expect(state.network.cabinets.length).toBeGreaterThan(0);
    expect(deeds(state, 'engineer').length).toBeGreaterThan(0);
    expect(state.debt.loans).toEqual([]);
    expect(state.debt.credit.balance).toBe(0);
    expect(state.towns).toEqual([]);
  });

  it('builds nothing hands-on', () => {
    const state = newGame(99, { belle: true });
    runDays(state, 200);
    expect(state.network.cabinets).toEqual([]);
    expect(state.team.log).toEqual([]);
  });
});

describe('the others on auto', () => {
  it('Penny brings a price far from the market back near it', () => {
    for (const track of ['auto', 'hands'] as const) {
      const { state } = litTown(0.3);
      const { tiers, smbMultiplier } = state.sales.pricing;
      const market = tiers.map((t) => t.price);
      applyCommand(state, { type: 'setPricing', tiers: tiers.map((t) => ({ id: t.id, price: Math.round(t.price * 1.5), offered: t.offered })), smbMultiplier });
      put(state, track, 'accountant');
      runDays(state, 31);
      expect(JSON.stringify(state.sales.pricing.tiers.map((t) => t.price)) === JSON.stringify(market), track).toBe(track === 'auto');
    }
  });

  it('Sterling pays the credit line back from spare cash, and leaves a cushion', () => {
    const { state } = litTown(0.4);
    state.debt.credit.balance = 20_000;
    put(state, 'auto', 'banker');
    runDays(state, 31);
    expect(state.debt.credit.balance).toBe(0);
    expect(deeds(state, 'banker')).toContain('repay');
    const poor = litTown(0.4).state;
    poor.debt.credit.balance = 20_000;
    poor.finance.cash = 3_000;
    put(poor, 'auto', 'banker');
    runDays(poor, 31);
    expect(deeds(poor, 'banker')).toEqual([]);
  });
});

describe('several towns', () => {
  /** A rich company with an empty second town, Juno on auto, seen from `view`. */
  function twoTowns(view: number): GameState {
    const state = newGame(5);
    state.finance.cash = 9_000_000;
    const month = { totals: { revenue: 50_000, overhead: -20_000 }, net: 30_000, year: START_YEAR, passings: 0, cashEnd: 0 };
    state.finance.reports = [1, 2, 3].map((m) => ({ ...month, month: m }) as MonthlyReport);
    expect(applyCommand(state, { type: 'openTown', town: 1 }).ok).toBe(true);
    applyCommand(state, { type: 'viewTown', town: view });
    put(state, 'auto', 'engineer', 'care');
    runDays(state, 40);
    return state;
  }

  it('are all looked after, whichever is in view', () => {
    const [home, away] = [twoTowns(0), twoTowns(1)];
    for (const state of [home, away]) {
      expect(new Set(state.team.log.filter((d) => d.kind === 'build').map((d) => d.town))).toEqual(new Set([0, 1]));
      expect(mapTowns(state, () => trackOf(state, 'care'))).toEqual(['auto', 'auto']);
    }
    expect(home.team).toEqual(away.team);
  });
});
