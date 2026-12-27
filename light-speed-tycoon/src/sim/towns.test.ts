// Several towns in one company (region.ts, towns.ts): opening one, every town
// running whichever is in view, and money, circuits, the buyout and saves
// that belong to all of them.

import { describe, expect, it } from 'vitest';
import { planFor } from './advisor';
import { BUYOUT_LIT_SHARE, BUYOUT_REGION_GOAL, NEIGHBOR_TOWNS, OVERHEAD_BASE_PER_MONTH, START_YEAR, TOWN_OPEN_COST, TOWN_SITE_PER_MONTH } from './balance';
import { buyoutChecks, companyValue, townHomes } from './buyout';
import { buildOutPlan } from './coverage';
import { estimateCashAtClose } from './finance';
import { applyCommand, newGame, runDays, tick } from './game';
import { internetUse } from './internet';
import { operatingCashFlow } from './metrics';
import { getService } from './network';
import { noticeFrom, postNotice } from './notices';
import { fixedOverheadLines, officeCost } from './overhead';
import { inTown, mapTowns, showTown, sumTowns, townIds, townName } from './region';
import { subscriberUnits } from './sales';
import { deserialize, SaveError, serialize } from './save';
import { homesIn, neighborCity, openTownIds, quoteTown, townHistory, townSummaries } from './towns';
import type { GameState, MonthlyReport } from './types';

/** Three closed months that paid for themselves, so a new town may be opened. */
function paying(state: GameState): GameState {
  const month = { totals: { revenue: 50_000, overhead: -20_000 }, net: 30_000, year: START_YEAR, passings: 0, cashEnd: 0 };
  state.finance.reports = [1, 2, 3].map((m) => ({ ...month, month: m }) as MonthlyReport);
  return state;
}

/** Order cable and cabinets around the CO of the town in view, `areas` of them. */
function build(state: GameState, areas = 3): void {
  const { city } = state;
  const co = city.nodes[city.coNode]!;
  const near = [...city.nodes].sort((a, b) => Math.abs(a.x - co.x) + Math.abs(a.y - co.y) - Math.abs(b.x - co.x) - Math.abs(b.y - co.y) || a.id - b.id);
  let built = 0;
  for (const node of near) {
    if (built >= areas) break;
    const plan = buildOutPlan(state, node.id);
    if (plan.passings < 60) continue;
    if (plan.commands.every((c) => applyCommand(state, c).ok)) built++;
  }
  expect(built).toBe(areas);
}

/** A rich company with fiber in its first town and one more, `days` after opening it. */
function twoTowns(days = 0, seed = 5): GameState {
  const state = paying(newGame(seed));
  state.finance.cash = 9_000_000;
  build(state);
  expect(applyCommand(state, { type: 'openTown', town: 1 })).toEqual({ ok: true, cost: TOWN_OPEN_COST });
  build(state);
  runDays(state, days);
  return state;
}

describe('the neighbors', () => {
  it('are the same three towns every time, each with its own name, small to big', () => {
    const state = newGame(5);
    const cities = openTownIds(state).map((id) => neighborCity(state, id));
    expect(cities).toHaveLength(NEIGHBOR_TOWNS.length);
    expect(openTownIds(newGame(5)).map((id) => neighborCity(newGame(5), id))).toEqual(cities);
    const homes = cities.map((c) => homesIn(c, 2_000));
    expect([...homes].sort((a, b) => a - b)).toEqual(homes);
    for (let seed = 1; seed <= 40; seed++) {
      const game = newGame(seed);
      const names = [game.city.name, ...openTownIds(game).map((id) => neighborCity(game, id).name)];
      expect(new Set(names).size, names.join(', ')).toBe(4);
    }
  });
});

describe('opening a town', () => {
  it('waits until the company is cash flow positive and has the money', () => {
    const state = newGame(5);
    expect(quoteTown(state, 1).reasons).toEqual(['Earn more than you spend over 3 months first']);
    expect(applyCommand(state, { type: 'openTown', town: 1 }).ok).toBe(false);
    paying(state);
    expect(quoteTown(state, 1)).toMatchObject({ ok: true, reasons: [], cost: TOWN_OPEN_COST });
    state.finance.cash = TOWN_OPEN_COST - 1;
    expect(quoteTown(state, 1).reasons).toEqual([expect.stringContaining('Not enough cash')]);
    for (const town of [0, 4, -1, 1.5, Number.NaN]) expect(applyCommand(state, { type: 'openTown', town }).ok).toBe(false);
    expect(state.towns).toEqual([]);
  });

  it('pays for the CO, goes there with nothing built, and leaves the first town as it was', () => {
    const state = paying(newGame(5));
    build(state, 1);
    const home = structuredClone({ city: state.city, network: state.network, sales: state.sales, customers: state.customers });
    const { cash } = state.finance;
    const { co } = state.finance.capex;
    applyCommand(state, { type: 'openTown', town: 2 });
    expect(state.finance.cash).toBe(cash - TOWN_OPEN_COST);
    expect(state.finance.capex.co).toBe(co + TOWN_OPEN_COST);
    expect(state.finance.monthToDate.at(-1)).toMatchObject({ category: 'equipment', amount: -TOWN_OPEN_COST, town: 2 });
    expect(state.town).toBe(2);
    expect(state.city).toEqual(neighborCity(newGame(5), 2));
    expect([state.network.spans, state.network.cabinets, state.sales.accounts]).toEqual([[], [], []]);
    expect(townIds(state)).toEqual([0, 2]);
    expect(openTownIds(state)).toEqual([1, 3]);
    expect(applyCommand(state, { type: 'viewTown', town: 0 })).toEqual({ ok: true, cost: 0 });
    expect({ city: state.city, network: state.network, sales: state.sales, customers: state.customers }).toEqual(home);
    expect(applyCommand(state, { type: 'viewTown', town: 1 }).ok).toBe(false);
    expect(quoteTown(state, 2).reasons).toEqual([`You already have a central office in ${townName(state, 2)}`]);
  });

  it('is suggested once the towns there are mostly lit and the cash is there', () => {
    const state = paying(newGame(5));
    state.day = 400;
    state.finance.cash = 900_000;
    const light = (share: number) => (getService(state).passings = Math.ceil(townHomes(state).total * share));
    light(0.3);
    expect(planFor(state, 'openTown')).toBeNull();
    light(0.7);
    expect(planFor(state, 'openTown')).toMatchObject({ commands: [], advice: { severity: 'tip', cost: TOWN_OPEN_COST, action: { kind: 'openPanel', panel: 'towns' } } });
    state.finance.cash = TOWN_OPEN_COST;
    expect(planFor(state, 'openTown')).toBeNull();
  });
});

describe('every town runs', () => {
  it('and the one in view never changes what happens', () => {
    const there = twoTowns();
    const here = deserialize(serialize(there));
    applyCommand(here, { type: 'viewTown', town: 0 });
    const roaming = deserialize(serialize(there));
    for (let day = 0; day < 400; day++) {
      tick(there);
      tick(here);
      showTown(roaming, day % 3 === 0 ? 0 : 1);
      tick(roaming);
    }
    showTown(here, 1);
    showTown(roaming, 1);
    expect(serialize(here)).toBe(serialize(there));
    expect(serialize(roaming)).toBe(serialize(there));
    // Something did happen in both.
    for (const units of mapTowns(there, () => subscriberUnits(there))) expect(units).toBeGreaterThan(30);
  }, 60_000);

  it('just as it would alone, while cash and the circuits hold', () => {
    const alone = paying(newGame(5));
    alone.finance.cash = 9_000_000;
    build(alone);
    const both = twoTowns();
    for (const state of [alone, both]) {
      applyCommand(state, { type: 'orderCircuit', offer: 'gig10' });
      runDays(state, 300);
    }
    showTown(both, 0);
    expect(both.network.spans.map((s) => [s.segment, s.stage, s.liveDay])).toEqual(alone.network.spans.map((s) => [s.segment, s.stage, s.liveDay]));
    expect(both.sales.accounts).toEqual(alone.sales.accounts);
    expect(both.rng.sales).toBe(alone.rng.sales);
  }, 60_000);

  it('the same reloaded every week as straight through', () => {
    const straight = twoTowns();
    let reloaded = deserialize(serialize(straight));
    for (let week = 0; week < 20; week++) {
      runDays(straight, 7);
      runDays(reloaded, 7);
      reloaded = deserialize(serialize(reloaded));
    }
    expect(serialize(reloaded)).toBe(serialize(straight));
  }, 60_000);

  it('puts the town in view back even when something throws', () => {
    const state = twoTowns();
    expect(() => inTown(state, 0, () => { throw new Error('no'); })).toThrow('no');
    expect(state.town).toBe(1);
    expect(state.city.name).toBe(townName(state, 1));
    expect(() => showTown(state, 3)).toThrow(RangeError);
  });
});

describe('one company', () => {
  it('closes one month for all of them, with each town’s share', () => {
    const state = twoTowns(200);
    const report = state.finance.reports.at(-1)!;
    const towns = report.towns!;
    expect(towns.map((t) => t.town)).toEqual([0, 1]);
    const sum = (key: 'passings' | 'subscribers' | 'joined' | 'flow') => towns.reduce((n, t) => n + t[key], 0);
    expect(report.passings).toBe(sum('passings'));
    expect(report.stats).toMatchObject({ subscribers: sum('subscribers'), grossAdds: sum('joined'), ponPorts: 32 });
    expect(report.customers!.happy + report.customers!.okay + report.customers!.unhappy).toBe(sum('subscribers'));
    // The office and the circuits are nobody's own.
    expect(operatingCashFlow(report)).toBe(sum('flow') - officeCost(state) + (report.totals.internet ?? 0));
    expect(report.ops!.overhead!.base).toBe(OVERHEAD_BASE_PER_MONTH + TOWN_SITE_PER_MONTH);
    expect(-report.totals.overhead!).toBe(report.ops!.overhead!.base + report.ops!.overhead!.perCustomer + report.ops!.overhead!.perPlant);
    expect(towns.every((t) => t.passings > 0)).toBe(true);
    expect(fixedOverheadLines(state).perPlant).toBeGreaterThan(0);
  }, 60_000);

  it('knows the cash it will have at the close, to the dollar, on the last day', () => {
    const state = twoTowns(180);
    let checked = 0;
    for (let day = 0; day < 95; day++) {
      const closes = state.finance.reports.length;
      const expected = estimateCashAtClose(state);
      const before = structuredClone(state);
      tick(state);
      if (state.finance.reports.length === closes) continue;
      // Installs on the 1st come after the close; nothing is borrowed.
      expect(state.finance.reports.at(-1)!.cashEnd).toBe(expected);
      expect(before.finance.monthToDate.length).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it('sends every town out over the same circuits', () => {
    const state = twoTowns(250);
    const parts = mapTowns(state, () => subscriberUnits(state));
    expect(Math.min(...parts)).toBeGreaterThan(0);
    const both = internetUse(state).peakMbps;
    const one = { ...state, towns: [] };
    expect(both).toBeGreaterThan(internetUse(one).peakMbps);
    expect(internetUse(state).capacityMbps).toBe(internetUse(one).capacityMbps);
  }, 60_000);

  it('keeps each town’s own history, and says how each is doing', () => {
    const state = twoTowns(130);
    const there = townHistory(state);
    showTown(state, 0);
    const home = townHistory(state);
    // The first town's goes back to before the second was opened, once those reports have figures.
    expect(home).toHaveLength(there.length);
    expect(home.at(-1)!.customers + there.at(-1)!.customers).toBe(state.finance.reports.at(-1)!.stats!.subscribers);
    const towns = townSummaries(state);
    expect(towns.map((t) => [t.id, t.name])).toEqual([[0, state.city.name], [1, townName(state, 1)]]);
    expect(towns.reduce((n, t) => n + t.homes.lit, 0)).toBe(sumTowns(state, (s) => getService(s).passings));
    expect(towns.map((t) => t.flow)).toEqual(state.finance.reports.at(-1)!.towns!.map((t) => t.flow));
  }, 60_000);

  it('names the town in news from another one', () => {
    const state = twoTowns();
    const away = inTown(state, 0, () => postNotice(state, 'storm', 'A storm hit.'));
    const own = postNotice(state, 'storm', 'A storm hit.');
    const company = postNotice(state, 'milestone', 'Milestone');
    expect([noticeFrom(state, away), noticeFrom(state, own), noticeFrom(state, company)]).toEqual([townName(state, 0), null, null]);
    expect('town' in company).toBe(false);
  });

  it('is worth more as a region, but every town has to be lit', () => {
    const state = paying(newGame(5));
    state.day = 400;
    const light = (share: number) => (getService(state).passings = Math.ceil(townHomes(state).total * share));
    light(1);
    expect(buyoutChecks(state).map((c) => c.ok)).toEqual([true, true, true]);
    const { years } = companyValue(state);
    applyCommand(state, { type: 'openTown', town: 1 });
    expect(buyoutChecks(state)[0]).toMatchObject({ ok: false, value: 0, town: 1 });
    const bigger = companyValue(state);
    expect(bigger.extras.find((e) => e.id === 'region')).toEqual({ id: 'region', ok: true, value: BUYOUT_REGION_GOAL, goal: BUYOUT_REGION_GOAL });
    // The last homes are not all lit any more, which cost the year the region brought.
    expect(bigger.extras.find((e) => e.id === 'everyHome')!.ok).toBe(false);
    expect(bigger.years).toBe(years);
    light(BUYOUT_LIT_SHARE);
    expect(buyoutChecks(state)[0]!.ok).toBe(true);
  });
});

describe('saves', () => {
  const broken = (change: (save: GameState) => void) => () => {
    const save = JSON.parse(serialize(twoTowns())) as GameState;
    change(save);
    return deserialize(JSON.stringify(save));
  };

  it('keep every town', () => {
    const state = twoTowns(100);
    const loaded = deserialize(serialize(state));
    expect(loaded).toEqual(state);
    expect(serialize(loaded)).toBe(serialize(state));
  }, 60_000);

  it('from before there could be more than one load as the first town alone', () => {
    const save = JSON.parse(serialize(newGame(5))) as Partial<GameState>;
    delete save.town;
    delete save.towns;
    expect(serialize(deserialize(JSON.stringify(save)))).toBe(serialize(newGame(5)));
  });

  it('are refused when a town in the background is broken, saying which', () => {
    expect(broken((s) => (s.towns[0]!.network.olt.ponPorts = -1))).toThrow(/^Corrupt save: towns\[0\]\.network\.olt/);
    expect(broken((s) => (s.towns[0]!.id = 1))).toThrow(/towns\[0\]\.id/);
    expect(broken((s) => (s.towns = []))).toThrow(/the town the company started in/);
    expect(broken((s) => (s.town = 7))).toThrow(SaveError);
    expect(broken((s) => (s.towns[0]!.rng.sales = 0.5))).toThrow(/towns\[0\]\.rng\.sales/);
    expect(broken((s) => s.towns.push(s.towns[0]!))).toThrow(SaveError);
  });
});
