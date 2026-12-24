import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  HAPPINESS_SLOW_INTERNET,
  INTERNET_CIRCUITS_MAX,
  INTERNET_INCLUDED_MBPS,
  INTERNET_NEARLY_FULL,
  INTERNET_OFFERS,
  INTERNET_STRAIN_DAYS,
  INTERNET_USE_GROWTH_PER_YEAR,
  INTERNET_USE_MBPS,
  INTERNET_WORST_OVER,
} from './balance';
import { MONTH_LENGTHS, dateOf } from './calendar';
import { happinessReport, regularChurnReader } from './customers';
import { estimateCashAtClose, estimateMonthOperatingCashFlow } from './finance';
import { applyCommand, runDays, tick } from './game';
import {
  STRAIN_MAX,
  circuitOffer,
  formatGbps,
  internetForecast,
  internetUse,
  monthlyCircuitRent,
  newInternet,
  quoteCancelCircuit,
  quoteCircuit,
  spareCircuit,
  suggestCircuit,
  usePerCustomer,
} from './internet';
import { fixedCostsPerMonth } from './overhead';
import { SaveError, deserialize, serialize } from './save';
import { subscriberUnits } from './sales';
import { addLivePlant, makeGridCity, makeTestState } from './testing/fixtures';
import type { GameState } from './types';

/** A lit town with cash and a few accounts. */
function town(days = 40): GameState {
  const state = makeTestState(makeGridCity({ cols: 3, rows: 2 }));
  addLivePlant(state, { splitters: 4 });
  state.finance.cash = 500_000;
  runDays(state, days);
  expect(subscriberUnits(state)).toBeGreaterThan(0);
  return state;
}

/** The same town with its accounts big enough to use `share` of what the live circuits carry today. */
function using(state: GameState, share: number): GameState {
  const { capacityMbps } = internetUse(state);
  const units = Math.round((share * capacityMbps) / usePerCustomer('fiber500', state.day));
  const [first, ...rest] = state.sales.accounts;
  for (const a of rest) a.tierUnits = { fiber500: 1, fiber1g: 0, fiber2g: 0 };
  first!.tierUnits = { fiber500: units - rest.length, fiber1g: 0, fiber2g: 0 };
  // A building that big, so the town still loads.
  Object.assign(state.city.parcels[first!.parcel]!, { kind: 'mdu', units: units - rest.length });
  return state;
}

const [small, big] = INTERNET_OFFERS as [(typeof INTERNET_OFFERS)[number], (typeof INTERNET_OFFERS)[number]];

describe('use at the busiest hour', () => {
  it('is every customer by plan, growing through the years, against the circuit that comes with the CO', () => {
    const state = makeTestState();
    expect(internetUse(state)).toEqual({ peakMbps: 0, capacityMbps: INTERNET_INCLUDED_MBPS, orderedMbps: 0, share: 0 });
    const live = town();
    const units = { fiber500: 10, fiber1g: 20, fiber2g: 5 };
    live.sales.accounts = [{ ...live.sales.accounts[0]!, tierUnits: units }];
    live.day = 730;
    const base = 10 * INTERNET_USE_MBPS.fiber500 + 20 * INTERNET_USE_MBPS.fiber1g + 5 * INTERNET_USE_MBPS.fiber2g;
    expect(internetUse(live).peakMbps).toBeCloseTo(base * (1 + 2 * INTERNET_USE_GROWTH_PER_YEAR), 6);
  });

  it('counts live circuits as room and those on order apart', () => {
    const state = makeTestState();
    state.day = 100;
    state.internet.circuits = [{ id: 1, offer: small.id, liveDay: 100 }, { id: 2, offer: big.id, liveDay: 101 }];
    expect(internetUse(state)).toMatchObject({ capacityMbps: INTERNET_INCLUDED_MBPS + small.mbps, orderedMbps: big.mbps });
  });

  it('reads in Gbps', () => {
    expect([0, 85, 850, 1_000, 1_234, 11_000].map(formatGbps)).toEqual(['0 Gbps', '0.09 Gbps', '0.85 Gbps', '1 Gbps', '1.23 Gbps', '11 Gbps']);
  });
});

describe('ordering and giving up', () => {
  it('takes the setup fee now, goes live on its day with a notice, and bills rent only from then', () => {
    const state = town();
    const { cash } = state.finance;
    const id = state.nextId;
    expect(applyCommand(state, { type: 'orderCircuit', offer: small.id })).toEqual({ ok: true, cost: small.setup });
    expect(state.finance.cash).toBe(cash - small.setup);
    expect(state.finance.monthToDate.at(-1)).toMatchObject({ category: 'internet', amount: -small.setup });
    expect(state.internet.circuits).toEqual([{ id, offer: small.id, liveDay: state.day + small.days }]);
    runDays(state, small.days - 1);
    expect(internetUse(state).capacityMbps).toBe(INTERNET_INCLUDED_MBPS);
    const rentSoFar = () => state.finance.reports.reduce((sum, r) => sum + (r.totals.internet ?? 0), 0) + state.finance.monthToDate.filter((e) => e.category === 'internet').reduce((sum, e) => sum + e.amount, 0);
    expect(rentSoFar()).toBe(-small.setup);
    tick(state);
    expect(internetUse(state).capacityMbps).toBe(INTERNET_INCLUDED_MBPS + small.mbps);
    expect(state.notices.filter((n) => n.kind === 'circuitLive')).toHaveLength(1);

    // To the end of a month: the days it was live, over the month's days.
    const liveDate = dateOf(state.day);
    while (dateOf(state.day).month === liveDate.month) tick(state);
    const length = MONTH_LENGTHS[liveDate.month - 1]!;
    const rent = Math.round((small.rent * (length - liveDate.day + 1)) / length);
    expect(rentSoFar()).toBe(-small.setup - rent);
    // A whole month: the whole rent.
    const next = dateOf(state.day).month;
    while (dateOf(state.day).month === next) tick(state);
    expect(state.finance.reports.at(-1)!.totals.internet).toBe(-small.rent);
  });

  it('is refused without the cash, past the most the CO takes, and for a circuit nobody sells', () => {
    const state = town();
    state.finance.cash = small.setup - 1;
    expect(quoteCircuit(state, small.id).ok).toBe(false);
    expect(applyCommand(state, { type: 'orderCircuit', offer: small.id })).toMatchObject({ ok: false, reason: expect.stringMatching(/^Not enough cash: need \$1,000, have \$999$/) });
    state.finance.cash = 500_000;
    for (let i = 0; i < INTERNET_CIRCUITS_MAX; i++) expect(applyCommand(state, { type: 'orderCircuit', offer: small.id }).ok).toBe(true);
    expect(applyCommand(state, { type: 'orderCircuit', offer: small.id })).toMatchObject({ ok: false, reason: expect.stringContaining('give one up first') });
    expect(applyCommand(state, { type: 'orderCircuit', offer: 'gig400' as never })).toMatchObject({ ok: false, reason: expect.stringContaining('Unknown circuit') });
    expect(applyCommand(state, { type: 'orderCircuit' } as never).ok).toBe(false);
    expect(applyCommand(state, { type: 'cancelCircuit', circuit: 99_999 })).toMatchObject({ ok: false, reason: expect.stringContaining('Unknown circuit') });
    expect(applyCommand(state, { type: 'cancelCircuit' } as never).ok).toBe(false);
  });

  it('gives one up at once: no more rent, nothing back, and what it was used for has to fit the rest', () => {
    const state = using(town(), 0.9);
    state.internet.circuits = [{ id: 7, offer: small.id, liveDay: state.day }, { id: 8, offer: big.id, liveDay: state.day + 5 }];
    expect(quoteCancelCircuit(state, 7)).toMatchObject({ ok: true, saves: small.rent, capacityAfter: INTERNET_INCLUDED_MBPS });
    expect(quoteCancelCircuit(state, 7).shareAfter).toBeCloseTo(0.9, 1);
    // On order: it carries nothing yet, so nothing changes today.
    expect(quoteCancelCircuit(state, 8).capacityAfter).toBe(INTERNET_INCLUDED_MBPS + small.mbps);
    const { cash } = state.finance;
    expect(applyCommand(state, { type: 'cancelCircuit', circuit: 7 })).toEqual({ ok: true, cost: 0 });
    expect(state.internet.circuits.map((c) => c.id)).toEqual([8]);
    expect(state.finance.cash).toBe(cash);
  });

  it('counts its rent in the month still to close, and in a month of running costs', () => {
    const state = town();
    const before = { cash: estimateCashAtClose(state), flow: estimateMonthOperatingCashFlow(state), fixed: fixedCostsPerMonth(state) };
    state.internet.circuits = [{ id: 7, offer: big.id, liveDay: state.day + 3 }];
    expect(monthlyCircuitRent(state)).toBe(big.rent);
    expect(fixedCostsPerMonth(state)).toBe(before.fixed + big.rent);
    const date = dateOf(state.day);
    const length = MONTH_LENGTHS[date.month - 1]!;
    const rent = Math.round((big.rent * (length - date.day - 2)) / length);
    expect(estimateCashAtClose(state)).toBe(before.cash - rent);
    expect(estimateMonthOperatingCashFlow(state)).toBe(before.flow - rent);
  });
});

describe('slow evenings', () => {
  it('build up over weeks while use is over the circuits, and ease once there is room', () => {
    const state = using(town(), 1 + INTERNET_WORST_OVER);
    const full = structuredClone(state);
    for (let i = 0; i < 10; i++) {
      using(state, 1 + INTERNET_WORST_OVER);
      tick(state);
    }
    expect(state.internet.strain).toBe(10 * Math.round(STRAIN_MAX / INTERNET_STRAIN_DAYS));
    expect(state.internet.slowSince).toBe(full.day + 1);
    expect(state.notices.filter((n) => n.kind === 'internetFull')).toHaveLength(1);
    // A little over is a little slow: strain settles in proportion.
    const mild = structuredClone(full);
    for (let i = 0; i < INTERNET_STRAIN_DAYS; i++) {
      using(mild, 1 + INTERNET_WORST_OVER / 4);
      tick(mild);
    }
    expect(mild.internet.strain / STRAIN_MAX).toBeGreaterThan(0.2);
    expect(mild.internet.strain / STRAIN_MAX).toBeLessThan(0.3);
    // Room again: it wears off at the same pace.
    const { strain } = state.internet;
    state.internet.circuits = [{ id: 900, offer: big.id, liveDay: state.day }];
    tick(state);
    expect(state.internet.slowSince).toBeNull();
    expect(state.internet.strain).toBeLessThan(strain);
    runDays(state, 10);
    expect(state.internet.strain).toBe(0);
  });

  it('cost everyone happiness, and the network customers', () => {
    const state = town();
    const account = state.sales.accounts[0]!;
    const paid = state.sales.pricing.tiers[0]!.price;
    const calm = { happy: happinessReport(state).happy, churn: regularChurnReader(state)(account, 'fiber500', paid).regular };
    expect(calm.happy).toBeGreaterThan(0);
    state.internet.strain = STRAIN_MAX;
    const report = happinessReport(state);
    expect(report.unhappy).toBe(subscriberUnits(state));
    expect(report.reasons[0]).toMatchObject({ reason: 'slowInternet', bucket: 'unhappy' });
    expect(regularChurnReader(state)(account, 'fiber500', paid).regular).toBeGreaterThan(HAPPINESS_SLOW_INTERNET * calm.churn);
  });
});

describe('looking ahead', () => {
  it('projects use with the pace customers have been joining at, and more of it each', () => {
    const state = town(70);
    const today = internetUse(state).peakMbps;
    expect(internetForecast(state, 0)).toBeCloseTo(today, 6);
    expect(internetForecast(state, 365)).toBeGreaterThan(today * (1 + INTERNET_USE_GROWTH_PER_YEAR * 0.8));
    state.sales.accounts = [];
    expect(internetForecast(state, 365)).toBe(0);
  });

  it('suggests a circuit in time, the size that costs less for the year ahead, and none once it is on order', () => {
    const state = using(town(), 0.3);
    expect(suggestCircuit(state)).toBeNull();
    using(state, INTERNET_NEARLY_FULL);
    expect(suggestCircuit(state)).toBe(small.id);
    state.internet.circuits = [{ id: 1, offer: small.id, liveDay: state.day + 20 }];
    expect(suggestCircuit(state)).toBeNull();
    // Far more than small ones can carry: the big one.
    state.internet.circuits = [];
    using(state, 5);
    expect(suggestCircuit(state)).toBe(big.id);
    // Three small ones already: the big one replaces them, for little more than a fourth.
    state.internet.circuits = [1, 2, 3].map((id) => ({ id, offer: small.id, liveDay: 0 }));
    using(state, 0.9);
    expect(suggestCircuit(state)).toBe(big.id);
  });

  it('knows a circuit the town can do without, and never one it needs', () => {
    const state = using(town(), 0.5);
    expect(spareCircuit(state)).toBeNull();
    state.internet.circuits = [{ id: 1, offer: small.id, liveDay: 0 }];
    expect(spareCircuit(state)?.id).toBe(1);
    using(state, 0.75);
    expect(spareCircuit(state)).toBeNull();
    // One on order is not in use yet: nothing to give up.
    state.internet.circuits = [{ id: 1, offer: small.id, liveDay: state.day + 9 }];
    expect(spareCircuit(using(state, 0.2))).toBeNull();
  });
});

describe('saves', () => {
  const before = (state: GameState): Record<string, any> => {
    const save = JSON.parse(serialize(state));
    delete save.internet;
    return save;
  };

  it('a town from before circuits gets one that carries what it already uses, and is told', () => {
    const quiet = deserialize(JSON.stringify(before(using(town(), 0.5))));
    expect(quiet.internet).toEqual(newInternet());
    const busy = using(town(), 1.4);
    const loaded = deserialize(JSON.stringify(before(busy)));
    expect(loaded.internet.circuits).toEqual([{ id: busy.nextId, offer: small.id, liveDay: busy.day }]);
    expect(internetUse(loaded).share).toBeLessThan(INTERNET_NEARLY_FULL);
    expect(loaded.notices.at(-1)).toMatchObject({ kind: 'rulesUpdated', message: expect.stringContaining(small.provider) });
    // Its keys are where a new game's are, and it loads as it saves.
    expect(Object.keys(loaded)).toEqual(Object.keys(busy));
    expect(serialize(deserialize(serialize(loaded)))).toBe(serialize(loaded));
    expect(deserialize(JSON.stringify(before(using(town(), 8)))).internet.circuits[0]!.offer).toBe(big.id);
  });

  it('plays the same reloaded every week as straight through', () => {
    const play = (reload: boolean) => {
      let state = using(town(), 1.3);
      applyCommand(state, { type: 'orderCircuit', offer: small.id });
      for (let i = 0; i < 10; i++) {
        runDays(state, 7);
        if (reload) state = deserialize(serialize(state));
      }
      return serialize(state);
    };
    expect(play(true)).toBe(play(false));
  });

  it('refuses a broken one', () => {
    const state = town();
    applyCommand(state, { type: 'orderCircuit', offer: small.id });
    const broken = (mutate: (save: Record<string, any>) => void) => {
      const save = JSON.parse(serialize(state));
      mutate(save);
      return () => deserialize(JSON.stringify(save));
    };
    expect(broken((s) => (s.internet.circuits[0].offer = 'gig400'))).toThrow(/internet\.circuits\[0\]\.offer/);
    expect(broken((s) => s.internet.circuits.push(s.internet.circuits[0]))).toThrow(/internet\.circuits/);
    expect(broken((s) => (s.internet.strain = STRAIN_MAX + 1))).toThrow(/internet\.strain/);
    expect(broken((s) => (s.internet.month.rentDollarDays = -1))).toThrow(SaveError);
    expect(broken((s) => (s.internet = null))).toThrow(/internet/);
  });

  it('brings a frozen town forward and plays on', () => {
    const state = deserialize(readFileSync(new URL('./testing/v4-town.save.json', import.meta.url), 'utf8'));
    runDays(state, 60);
    expect(deserialize(serialize(state))).toEqual(state);
    expect(circuitOffer(small.id)).toBe(small);
  });
});
