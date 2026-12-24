// How the network holds up, and what is worth burying (reliability.ts): real
// towns, checked against the quote the player pays and the storms the game plays.

import { beforeAll, describe, expect, it } from 'vitest';
import { CONVERT_PAYBACK_YEARS } from './balance';
import { applyCommand, runDays } from './game';
import { getService, quoteBury } from './network';
import { areaReliability, buryPlan, daysSaved, knownReliability, reliabilityOf, reliabilitySteps, townReliability, worthBurying } from './reliability';
import type { Reliability } from './reliability';
import { serialize } from './save';
import { addLivePlant, makeGridCity, makeTestState } from './testing/fixtures';
import type { CabinetId, GameState } from './types';
import { stormRisk } from './weather';

/** A tree town all on poles: two cabinets, everyone signed up, one line of streets to each. */
function poleTown(): { state: GameState; near: CabinetId; far: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 8, rows: 4, coAt: [0, 0] }));
  state.day = 800;
  state.finance.cash = 5_000_000;
  const near = addLivePlant(state, { segments: [0, 1, 2, 3], node: 2, splitters: 8 }) as CabinetId;
  const far = addLivePlant(state, { segments: [4, 5, 6, 7], node: 7, splitters: 8 }) as CabinetId;
  for (const span of state.network.spans) span.method = 'aerial';
  state.network.version++;
  const { servingCabinet } = getService(state);
  state.sales.accounts = state.city.parcels.flatMap((p) => {
    const cabinet = servingCabinet.get(p.segment);
    return cabinet === undefined ? [] : [{ parcel: p.id, cabinet, tierUnits: { fiber500: 0, fiber1g: p.units, fiber2g: 0 }, since: 0, locks: [] }];
  });
  return { state, near, far };
}

describe('street by street', () => {
  let town: ReturnType<typeof poleTown>;
  let risk: Reliability;
  beforeAll(() => {
    town = poleTown();
    risk = reliabilityOf(town.state);
  });

  it('expects what the storms of the game would do, and changes nothing', () => {
    const { state } = poleTown();
    const before = serialize(state);
    const streets = reliabilityOf(state).streets;
    expect(serialize(state)).toBe(before);
    expect(streets).toHaveLength(state.network.spans.length);
    for (const s of streets) {
      const expected = stormRisk(state, state.city.segments[s.segment]!, 'aerial');
      expect(s.breaks).toBeCloseTo(expected.outagesPerYear, 10);
      expect(s.repairs).toBeCloseTo(expected.repairCostPerYear, 6);
      expect(s.savesRepairs).toBeGreaterThan(0);
      expect(s.savesRepairs).toBeLessThan(s.repairs);
    }
  });

  it('counts everyone fed through a street, not only the homes on it', () => {
    const feeds = [0, 4, 7].map((s) => risk.bySegment.get(s)!.feeds);
    // The first street carries the whole town, the last only its own.
    expect(feeds[0]).toBe(town.state.sales.accounts.length);
    expect(feeds[0]).toBeGreaterThan(feeds[1]!);
    expect(feeds[1]).toBeGreaterThan(0);
  });

  it('counts customers out once when one storm breaks two cables in a row', () => {
    const { state } = town;
    const alone = risk.streets.reduce((sum, s) => sum + stormRisk(state, state.city.segments[s.segment]!, 'aerial').outageDaysPerYear * s.feeds, 0);
    const together = risk.streets.reduce((sum, s) => sum + s.customerDays, 0);
    expect(together).toBeLessThan(alone * 0.95);
    expect(together).toBeGreaterThan(alone * 0.2);
    // Burying everything leaves only what a digger cuts.
    const left = risk.streets.reduce((sum, s) => sum + s.daysBuried, 0);
    expect(left).toBeLessThan(together * 0.4);
    const saved = daysSaved(risk, risk.streets);
    expect(saved).toBeGreaterThan((together - left) * 0.9);
    expect(saved).toBeLessThan((together - left) * 1.1);
  });

  it('saves more days the more it buries, and splits them by area', () => {
    const { near, far } = town;
    const some = risk.streets.slice(0, 3);
    expect(daysSaved(risk, some)).toBeGreaterThan(0);
    expect(daysSaved(risk, risk.streets)).toBeGreaterThan(daysSaved(risk, some));
    expect(daysSaved(risk, risk.streets, near) + daysSaved(risk, risk.streets, far)).toBeCloseTo(daysSaved(risk, risk.streets), 6);
    expect(daysSaved(risk, [])).toBe(0);
  });

  it('comes in steps, and is kept until the network changes', () => {
    const { state } = poleTown();
    expect(knownReliability(state)).toBeNull();
    let steps = 0;
    for (const it = reliabilitySteps(state); !it.next().done; ) steps++;
    expect(steps).toBeGreaterThan(10);
    const known = knownReliability(state);
    expect(known).not.toBeNull();
    expect(reliabilityOf(state)).toBe(known);
    state.network.spans[0]!.method = 'underground';
    state.network.version++;
    expect(knownReliability(state)).toBeNull();
    const after = reliabilityOf(state);
    expect(after.bySegment.get(0)).toMatchObject({ overhead: false, cost: 0, years: null });
    expect(after.bySegment.get(0)!.breaks).toBeLessThan(known!.bySegment.get(0)!.breaks);
  });
});

describe('what to bury', () => {
  it('orders the quickest payback first, inside the budget, for exactly what the order costs', () => {
    const { state } = poleTown();
    const risk = reliabilityOf(state);
    const worth = worthBurying(state, risk);
    expect(worth.length).toBeGreaterThan(2);
    for (const [i, s] of worth.entries()) {
      expect(s.years).toBeLessThanOrEqual(CONVERT_PAYBACK_YEARS);
      if (i > 0) expect(s.years!).toBeGreaterThanOrEqual(worth[i - 1]!.years!);
    }
    const all = buryPlan(state, risk, Number.POSITIVE_INFINITY)!;
    expect(all).toMatchObject({ more: 0 });
    expect(all.streets).toHaveLength(worth.length);
    for (const budget of [all.cost, all.cost * 0.7, all.cost * 0.5]) {
      const plan = buryPlan(state, risk, budget)!;
      expect(plan.cost).toBeLessThanOrEqual(budget);
      expect(plan.cost).toBe(quoteBury(state, plan.streets.map((s) => s.span)).cost);
      expect(plan.streets.length + plan.more).toBe(worth.length);
      expect(plan.years).toBeCloseTo(plan.cost / plan.saves, 10);
    }
    expect(buryPlan(state, risk, 10)).toBeNull();
  });

  it('leaves out streets already being buried, even with an old answer', () => {
    const { state } = poleTown();
    const risk = reliabilityOf(state);
    const plan = buryPlan(state, risk, Number.POSITIVE_INFINITY)!;
    expect(applyCommand(state, { type: 'burySpans', spans: plan.streets.map((s) => s.span) })).toEqual({ ok: true, cost: plan.cost });
    expect(buryPlan(state, risk, Number.POSITIVE_INFINITY)).toBeNull();
    // Done: fewer breaks and fewer days out than before.
    const before = townReliability(state, risk);
    runDays(state, 120);
    expect(state.network.spans.filter((s) => s.method === 'underground')).toHaveLength(plan.streets.length);
    const after = townReliability(state, reliabilityOf(state));
    expect(after.expectedBreaks).toBeLessThan(before.expectedBreaks);
    expect(after.expectedRepairs).toBeLessThan(before.expectedRepairs);
    expect(after.overhead).toBe(before.overhead - plan.streets.length);
  });

  it('plans one area with the streets its customers hang on, wherever they are', () => {
    const { state, far } = poleTown();
    const risk = reliabilityOf(state);
    const names = buryPlan(state, risk, Number.POSITIVE_INFINITY, far)!.streets.map((s) => s.segment);
    // The way there runs through the first area.
    expect(names.some((s) => s < 4)).toBe(true);
  });
});

describe('areas and the town', () => {
  it('adds up: the town is its areas', () => {
    const { state, near, far } = poleTown();
    const risk = reliabilityOf(state);
    const areas = areaReliability(state, risk);
    const town = townReliability(state, risk);
    expect(areas.map((a) => a.cabinet).sort()).toEqual([near, far].sort());
    const sum = (of: (a: (typeof areas)[number]) => number) => areas.reduce((total, a) => total + of(a), 0);
    expect(sum((a) => a.customers)).toBe(town.customers);
    expect(sum((a) => a.streets)).toBe(town.streets);
    expect(sum((a) => a.expectedRepairs)).toBeCloseTo(town.expectedRepairs, 6);
    expect(sum((a) => a.expectedDaysOut! * a.customers)).toBeCloseTo(town.expectedDaysOut! * town.customers, 6);
    // The far area hangs on the near one's streets too.
    expect(areas.find((a) => a.cabinet === far)!.expectedDaysOut!).toBeGreaterThan(areas.find((a) => a.cabinet === near)!.expectedDaysOut!);
  });

  it('counts the last year of repairs only, where they happened', () => {
    const { state, near, far } = poleTown();
    state.weather.repairs = [
      { day: state.day - 400, segment: 0, cause: 'storm', cost: 9_000 },
      { day: state.day - 30, segment: 0, cause: 'storm', cost: 2_000 },
      { day: state.day - 2, segment: 7, cause: 'digIn', cost: 700 },
    ];
    const risk = reliabilityOf(state);
    expect(townReliability(state, risk)).toMatchObject({ fixes: 2, repairs: 2_700, daysOut: null });
    const areas = new Map(areaReliability(state, risk).map((a) => [a.cabinet, a]));
    expect(areas.get(near)!.fixes + areas.get(far)!.fixes).toBe(2);
    expect(areas.get(far)).toMatchObject({ fixes: expect.any(Number) });
  });

  it('knows how long customers were without service, by area, from the month ends', () => {
    const { state, near, far } = poleTown();
    runDays(state, 28);
    // The last street of the far area goes down for a while.
    const last = state.network.spans.find((s) => s.segment === 7)!;
    last.outage = { cause: 'digIn', storm: null, startDay: state.day, daysLeft: 10, repairCost: 0 };
    state.network.version++;
    runDays(state, 70);
    const seen = state.finance.reports.flatMap((r) => r.customers?.areas ?? []);
    expect(seen.some((a) => a.cabinet === far && (a.out ?? 0) > 0)).toBe(true);
    const risk = reliabilityOf(state);
    const areas = new Map(areaReliability(state, risk).map((a) => [a.cabinet, a]));
    expect(areas.get(far)!.daysOut!).toBeGreaterThan(areas.get(near)!.daysOut ?? 0);
    expect(townReliability(state, risk).daysOut!).toBeGreaterThan(0);
    // Every customer-day in the report is in one of its areas.
    for (const r of state.finance.reports) if (r.ops && r.customers) expect(r.customers.areas.reduce((sum, a) => sum + (a.out ?? 0), 0)).toBe(r.ops.outageUnitDays);
  });
});
