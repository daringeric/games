// What the Construction window says (construction.ts): jobs and repairs, the
// last year, each neighborhood, and the plan to bury the weakest cable.

import { describe, expect, it } from 'vitest';
import { applyCommand, runDays } from '../sim/game';
import { getService } from '../sim/network';
import { areaReliability, buryPlan, reliabilityOf, townReliability } from '../sim/reliability';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import type { CabinetId, GameState } from '../sim/types';
import { areaRows, breakRows, cheapestBury, constructionSays, daysOut, jobRows, keepCash, payback, placeNames, planEffect, planStreets, repairMonths, roughMoney } from './construction';

const ALL = Number.POSITIVE_INFINITY;

/** Two areas all on poles, everyone signed up, on day 800. */
function poleTown(): { state: GameState; near: CabinetId; far: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 8, rows: 4, coAt: [0, 0] }));
  state.day = 800;
  state.finance.cash = 1_000_000;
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

/** Break the cable on `segment` for `days` more days. */
function breakStreet(state: GameState, segment: number, days: number, cause: 'storm' | 'digIn' = 'digIn'): void {
  const span = state.network.spans.find((s) => s.segment === segment)!;
  span.outage = { cause, storm: null, startDay: state.day, daysLeft: days, repairCost: 1_500 };
  state.network.version++;
}

describe('words', () => {
  it('names places, money and time the way people say them', () => {
    const { state } = poleTown();
    expect(placeNames(state, [0, 1])).toBe('1st St');
    expect(placeNames(state, [0, 8])).toBe('1st St and 2nd St');
    expect(placeNames(state, [0, 8, 16])).toBe('1st St and 2 more streets');
    expect([83_078, 9_279, 84].map(roughMoney)).toEqual(['$83,000', '$9,300', '$80']);
    expect([0.4, 0.99, 1.04, 2.93].map(payback)).toEqual(['5 months', '1 year', '1 year', '2.9 years']);
    expect([0, 1 / 24, 0.42, 0.97, 1.66].map(daysOut)).toEqual(['none', '1 hour', '10 hours', '1 day', '1.7 days']);
  });
});

describe('happening now', () => {
  it('puts repairs first, the most customers waiting on top', () => {
    const { state } = poleTown();
    applyCommand(state, { type: 'layCable', segments: [8], method: 'aerial' });
    breakStreet(state, 7, 4, 'storm');
    breakStreet(state, 5, 9);
    const rows = jobRows(state);
    expect(rows.map((r) => r.what)).toEqual(['Repairing a dug-up cable', 'Repairing storm damage', 'New cable on poles']);
    expect(rows[0]).toMatchObject({ where: '1st St', when: '9 days left', tone: 'bad', show: { segment: 5 } });
    expect(rows[0]!.note).toMatch(/^\d+ customers offline$/);
    expect(rows[2]!.show).toHaveProperty('part');
    expect(rows[2]!.when).toMatch(/^Permit: \d+ days?$/);
  });

  it('shows a burying order as one job, from the permit to the last street', () => {
    const { state } = poleTown();
    applyCommand(state, { type: 'burySpans', spans: state.network.spans.slice(0, 3).map((s) => s.id) });
    expect(jobRows(state)).toMatchObject([{ what: 'Burying cable', where: '1st St', note: '3 blocks', done: null }]);
    let last = 0;
    for (let day = 0; day < 200 && jobRows(state).length > 0; day++) {
      const [job] = jobRows(state);
      expect(job!.done ?? 0).toBeGreaterThanOrEqual(last);
      expect(job!.done ?? 0).toBeLessThanOrEqual(1);
      last = job!.done ?? 0;
      runDays(state, 1);
    }
    expect(jobRows(state)).toEqual([]);
    expect(state.network.spans.filter((s) => s.method === 'underground')).toHaveLength(3);
  });
});

describe('the last year', () => {
  it('lists one row a storm and one a dug-up street, newest first, and adds them up by month', () => {
    const { state } = poleTown();
    state.weather.repairs = [
      { day: 500, segment: 0, cause: 'storm', cost: 1_000 },
      { day: 500, segment: 8, cause: 'storm', cost: 2_000 },
      { day: 500, segment: 1, cause: 'digIn', cost: 300 },
      { day: 790, segment: 7, cause: 'storm', cost: 700 },
    ];
    expect(breakRows(state).map((r) => [r.word, r.where, r.cost])).toEqual([
      ['Storm', '1st St', 700],
      ['Dug up', '1st St', 300],
      ['Storm', '1st St and 2nd St', 3_000],
    ]);
    const bars = repairMonths(state);
    expect(bars).toHaveLength(12);
    expect(bars.reduce((sum, b) => sum + b.cost, 0)).toBe(4_000);
    expect(bars.filter((b) => b.cost > 0).map((b) => b.cost)).toEqual([3_300, 700]);
  });
});

describe('what to bury', () => {
  it('puts the blocks under their street, with what broke there or how often it will', () => {
    const { state } = poleTown();
    const risk = reliabilityOf(state);
    const plan = buryPlan(state, risk, ALL)!;
    const [street] = planStreets(state, plan);
    expect(street).toMatchObject({ name: '1st St', cost: plan.streets.reduce((sum, s) => sum + s.cost, 0) });
    expect(street!.segments).toHaveLength(plan.streets.length);
    expect(street!.why).toMatch(/^Likely to break .+ \d+ customers depend on it\.$/);
    state.weather.repairs = [{ day: 700, segment: plan.streets[0]!.segment, cause: 'storm', cost: 2_500 }];
    expect(planStreets(state, plan)[0]!.why).toMatch(/^Broke once in two years \(\$2,500\)\./);
  });

  it('shows a year before and after, never below nothing, for the town or one area', () => {
    const { state, far } = poleTown();
    const risk = reliabilityOf(state);
    const town = townReliability(state, risk);
    const plan = buryPlan(state, risk, ALL)!;
    const effect = planEffect(risk, town, plan);
    expect(effect.repairs[0]).toBe(town.expectedRepairs);
    expect(effect.repairs[1]).toBeLessThan(effect.repairs[0]);
    expect(effect.repairs[1]).toBeGreaterThanOrEqual(0);
    expect(effect.days![1]).toBeLessThan(effect.days![0]);
    expect(effect.days![1]).toBeGreaterThanOrEqual(0);
    const area = areaReliability(state, risk).find((a) => a.cabinet === far)!;
    const there = planEffect(risk, area, buryPlan(state, risk, ALL, far)!, far);
    expect(there.repairs[0]).toBeLessThan(effect.repairs[0]);
    expect(there.days![1]).toBeLessThan(there.days![0]);
  });

  it('says what the cheapest street costs when the money does not reach', () => {
    const { state } = poleTown();
    const risk = reliabilityOf(state);
    const cheapest = cheapestBury(state, risk)!;
    expect(buryPlan(state, risk, cheapest)).not.toBeNull();
    expect(buryPlan(state, risk, cheapest - 1)).toBeNull();
    for (const span of state.network.spans) span.method = 'underground';
    state.network.version++;
    expect(cheapestBury(state, reliabilityOf(state))).toBeNull();
  });

  it('gives every area a word that fits its days offline, and its own plan', () => {
    const { state, near, far } = poleTown();
    const risk = reliabilityOf(state);
    const rows = areaRows(state, areaReliability(state, risk), risk);
    expect(rows.map((r) => r.id).sort()).toEqual([near, far].sort());
    for (const row of rows) {
      const days = row.figures.expectedDaysOut!;
      expect(row.word).toBe(days >= 2 ? 'Weak in storms' : days >= 0.75 ? 'Some storm trouble' : 'Holds up well');
      expect(row.plan!.cost).toBeGreaterThan(0);
    }
  });
});

describe('Gus', () => {
  it('speaks of what is broken first, then of the plan, then of a network that holds', () => {
    const { state } = poleTown();
    const say = () => {
      const risk = reliabilityOf(state);
      return constructionSays(state, jobRows(state), townReliability(state, risk), buryPlan(state, risk, ALL)).text;
    };
    expect(say()).toMatch(/^Bury these \d+ blocks\. Boring work, literally, and it pays back in .+\.$/);
    breakStreet(state, 2, 3);
    expect(say()).toBe('1st St is down. Crews are out splicing now.');
    breakStreet(state, 3, 3);
    expect(say()).toBe('2 streets are down. Crews are out splicing now.');
    for (const span of state.network.spans) Object.assign(span, { outage: null, method: 'underground' });
    state.network.version++;
    expect(say()).toBe('All buried, nice and grounded. Storms can’t rattle us!');
    expect(constructionSays(state, [], null, null).text).toBe('Let me check every street…');
    const empty = makeTestState();
    expect(constructionSays(empty, [], null, null).text).toBe('No cable yet. Lay a line and we’ll dig right in!');
  });

  it('keeps cash for the month in round hundreds', () => {
    const { state } = poleTown();
    expect(keepCash(state)).toBeGreaterThan(0);
    expect(keepCash(state) % 100).toBe(0);
  });
});
