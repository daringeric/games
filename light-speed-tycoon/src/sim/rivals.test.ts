import { describe, expect, it } from 'vitest';
import {
  BUNDLE_MONTHS,
  BUNDLE_PAYOFF_COST,
  BUNDLE_SHARE_MAX,
  BUNDLE_SHARE_PER_MONTH,
  BUNDLE_START_MONTH,
  CABLE_DOWN_BOOST,
  CABLE_DOWN_START_MONTH,
  CABLE_PRICE_STEP,
  CABLE_PRICE_STEPS_MAX,
  CABLE_UPGRADES,
  INCUMBENT_DOWN_MBPS,
  INCUMBENT_PRICE,
  INCUMBENT_UP_MBPS,
  NEWCOMER_SHARE_MAX,
  SATELLITE_ARRIVES,
  START_YEAR,
  WIRELESS_ARRIVES,
  WIRELESS_KNOWN_MONTHS,
  WIRELESS_PLANS,
  WIRELESS_PRICE,
  WIRELESS_REACH,
} from './balance';
import { dayOf } from './calendar';
import { AWARENESS_PPM, closeCustomersMonth, dealFactor, forecastCustomers, payoffsDue, quotePayoffs, whyNotSwitched } from './customers';
import { estimateCashAtClose } from './finance';
import { applyCommand, newGame, runDays, tick } from './game';
import { incumbentPriceFor } from './incumbent';
import { getService } from './network';
import {
  arrivalMonth,
  cableDownAt,
  cableDownBoost,
  cablePlan,
  cablePrice,
  homesByProvider,
  marketAt,
  newcomerPlan,
  plainMarket,
  rivalDay,
  rivalEventBehind,
  rivalEvents,
  rivalMonth,
  rivalReader,
  stillTied,
  tiedAtLighting,
  tiedShare,
} from './rivals';
import { closeDayAfter, defaultPricing, reservationPrice, segmentDemand, subscriberUnits, targetTakeRate } from './sales';
import { deserialize, serialize } from './save';
import { addLivePlant, makeGridCity, makeTestState } from './testing/fixtures';
import type { GameState, Pricing } from './types';

const pricing = defaultPricing();
const withPrice = (id: string, price: number): Pricing => ({ ...pricing, tiers: pricing.tiers.map((t) => (t.id === id ? { ...t, price } : t)) });

/** A day `months` months into a new game, on the 1st. */
const monthDay = (months: number) => dayOf({ year: START_YEAR + Math.floor(months / 12), month: (months % 12) + 1, day: 1 });

/** A lit grid town on the 1st of the rivals' month `month`, every street lit that many months ago (0: today), known to everybody. */
function litTown(month: number, litAgo = 0): GameState {
  const state = makeTestState(makeGridCity({ cols: 6, rows: 6 }));
  state.day = monthDay(month);
  addLivePlant(state, { splitters: 16 });
  state.finance.cash = 5_000_000;
  const litDay = monthDay(month - litAgo);
  state.customers.streets = [...getService(state).litSegments].sort((a, b) => a - b).map((segment) => ({ segment, litDay, awareness: AWARENESS_PPM, organic: AWARENESS_PPM }));
  return state;
}

describe('the cable company over the years', () => {
  it('is what it always was in the first year', () => {
    const state = newGame(3);
    for (const day of [0, 100, 364]) expect(cablePlan(state, day)).toEqual({ price: INCUMBENT_PRICE, downMbps: INCUMBENT_DOWN_MBPS, upMbps: INCUMBENT_UP_MBPS });
    expect(marketAt(state)).toEqual(plainMarket(INCUMBENT_PRICE));
    expect(targetTakeRate(pricing, 'home', marketAt(state))).toBe(targetTakeRate(pricing, 'home'));
  });

  it('costs more each January, and only so many times', () => {
    const state = newGame(3);
    expect(cablePrice(state, 365)).toBe(INCUMBENT_PRICE + CABLE_PRICE_STEP);
    expect(cablePrice(state, 729)).toBe(INCUMBENT_PRICE + CABLE_PRICE_STEP);
    expect(cablePrice(state, 730)).toBe(INCUMBENT_PRICE + 2 * CABLE_PRICE_STEP);
    expect(cablePrice(state, 365 * 40)).toBe(INCUMBENT_PRICE + CABLE_PRICE_STEPS_MAX * CABLE_PRICE_STEP);
  });

  it('gets faster on schedule', () => {
    const state = newGame(3);
    for (const step of CABLE_UPGRADES) {
      const day = rivalDay(state, step.month);
      expect(cablePlan(state, day - 1).downMbps).toBeLessThan(step.downMbps);
      expect(cablePlan(state, day)).toMatchObject({ downMbps: step.downMbps, upMbps: step.upMbps });
    }
  });

  it('counts its years from the day an older save was opened', () => {
    const state = newGame(3);
    state.day = 3_000;
    state.rivals.since = 3_000;
    expect(rivalMonth(state)).toBe(0);
    expect(cablePrice(state)).toBe(INCUMBENT_PRICE);
    expect(marketAt(state).others).toEqual([]);
    expect(rivalEvents(state).every((e) => e.day > 3_000)).toBe(true);
    // Streets lit long before have had fiber all along: nobody there is tied.
    expect(tiedAtLighting(state, 1_000)).toBe(0);
  });

  it('makes your plans look better as it gets dearer, but nobody pays more than they could', () => {
    expect(targetTakeRate(pricing, 'home', plainMarket(90))).toBeGreaterThan(targetTakeRate(pricing, 'home', plainMarket(75)));
    // What people can afford is their own business, not cable's.
    for (const id of ['value', 'mainstream', 'speed'] as const) expect(reservationPrice(id, 105)).toBe(reservationPrice(id, INCUMBENT_PRICE));
  });

  it('wins some of them back with speed, less than fiber at that speed would', () => {
    const slow = plainMarket(90);
    const fast = { ...slow, downMbps: 1_000, upMbps: 50 };
    expect(targetTakeRate(pricing, 'home', fast)).toBeLessThan(targetTakeRate(pricing, 'home', slow));
    expect(dealFactor(pricing, 'home', fast)).toBeLessThan(dealFactor(pricing, 'home', slow));
  });
});

describe('newcomers', () => {
  it('come to each town in their own month, within the span', () => {
    const months = new Set<number>();
    for (let seed = 1; seed <= 40; seed++) {
      const state = newGame(seed, { city: makeGridCity() });
      const wireless = arrivalMonth(state, 'wireless');
      expect(wireless).toBeGreaterThanOrEqual(WIRELESS_ARRIVES[0]);
      expect(wireless).toBeLessThanOrEqual(WIRELESS_ARRIVES[1]);
      const satellite = arrivalMonth(state, 'satellite');
      expect(satellite).toBeGreaterThanOrEqual(SATELLITE_ARRIVES[0]);
      expect(satellite).toBeLessThanOrEqual(SATELLITE_ARRIVES[1]);
      months.add(wireless);
      const day = rivalDay(state, wireless);
      expect(newcomerPlan(state, 'wireless', day - 1)).toBeNull();
      expect(newcomerPlan(state, 'wireless', day)).toEqual({ price: WIRELESS_PRICE, downMbps: WIRELESS_PLANS[0].downMbps, upMbps: WIRELESS_PLANS[0].upMbps });
    }
    expect(months.size).toBeGreaterThan(5);
  });

  it('are heard of little by little, by part of the homes', () => {
    const state = newGame(4);
    const start = arrivalMonth(state, 'wireless');
    const known = (months: number) => marketAt(state, 75, rivalDay(state, start + months)).others[0]!.known;
    expect(known(0)).toBeCloseTo(WIRELESS_REACH / WIRELESS_KNOWN_MONTHS);
    expect(known(5)).toBeGreaterThan(known(0));
    expect(known(WIRELESS_KNOWN_MONTHS)).toBe(WIRELESS_REACH);
  });

  it('take the homes that look at the price, and a cheaper starter plan wins them back', () => {
    const market = { ...plainMarket(90), others: [{ price: WIRELESS_PRICE, downMbps: 150, upMbps: 15, known: WIRELESS_REACH }] };
    const take = (p: Pricing, m = market) => Object.fromEntries(segmentDemand(p, 'home', m).map((d) => [d.segment, d.takeRate]));
    const alone = take(pricing, plainMarket(90) as typeof market);
    expect(take(pricing).value).toBeLessThan(alone.value!);
    // Homes after speed hardly care about it.
    expect(alone.speed! - take(pricing).speed!).toBeLessThan((alone.value! - take(pricing).value!) / 3);
    expect(take(withPrice('fiber500', 50)).value).toBeGreaterThan(take(pricing).value!);
  });
});

describe('two-year bundles', () => {
  it('tie more of a street the longer you wait to light it, and none before cable sells them', () => {
    const state = newGame(3);
    expect(tiedAtLighting(state, rivalDay(state, BUNDLE_START_MONTH) - 1)).toBe(0);
    expect(tiedAtLighting(state, rivalDay(state, BUNDLE_START_MONTH + 5))).toBeCloseTo(5 * BUNDLE_SHARE_PER_MONTH);
    expect(tiedAtLighting(state, rivalDay(state, BUNDLE_START_MONTH + 60))).toBe(BUNDLE_SHARE_MAX);
  });

  it('run out over the two years', () => {
    expect(stillTied(100, 100)).toBe(1);
    expect(stillTied(100, 100 + 365)).toBeCloseTo(0.5);
    expect(stillTied(100, 100 + Math.round((BUNDLE_MONTHS * 365) / 12))).toBe(0);
    const state = newGame(3);
    const lit = rivalDay(state, BUNDLE_START_MONTH + 60);
    expect(tiedShare(state, lit, lit)).toBe(BUNDLE_SHARE_MAX);
    expect(tiedShare(state, lit, lit + 800)).toBe(0);
  });

  it('hold homes back until they are up, or until you pay them off', () => {
    const late = BUNDLE_START_MONTH + 20;
    const held = litTown(late);
    const { overall } = whyNotSwitched(held);
    expect(overall.tied).toBeGreaterThan(0);
    expect(overall.unaware + overall.deciding + overall.tied + overall.notWorth + overall.tooExpensive + overall.waiting).toBe(overall.unsigned);
    const paid = litTown(late);
    expect(applyCommand(paid, { type: 'setPayoffs', on: true })).toEqual({ ok: true, cost: 0 });
    expect(whyNotSwitched(paid).overall.tied).toBe(0);
    for (const state of [held, paid]) runDays(state, 365);
    expect(subscriberUnits(paid)).toBeGreaterThan(subscriberUnits(held));
    const bought = (state: GameState) => -state.finance.reports.reduce((sum, r) => sum + (r.totals.marketing ?? 0), 0) - state.sales.marketingPerMonth * state.finance.reports.length;
    expect(bought(held)).toBeLessThan(BUNDLE_PAYOFF_COST);
    expect(bought(paid)).toBeGreaterThanOrEqual(BUNDLE_PAYOFF_COST);
  });

  it('cost what was promised at the close, and count in the cash you will have', () => {
    const state = litTown(BUNDLE_START_MONTH + 20);
    const before = estimateCashAtClose(state);
    state.customers.month.payoffMilli = 3_400;
    expect(payoffsDue(state)).toEqual({ homes: 3, cost: 3 * BUNDLE_PAYOFF_COST });
    expect(estimateCashAtClose(state)).toBe(before - 3 * BUNDLE_PAYOFF_COST);
    state.day = closeDayAfter(state.day, 1);
    closeCustomersMonth(state, state.day - 1);
    expect(state.finance.monthToDate.filter((e) => /bundles paid off/.test(e.memo))).toMatchObject([{ category: 'marketing', amount: -3 * BUNDLE_PAYOFF_COST }]);
    expect(state.customers.month.payoffMilli).toBe(0);
  });

  it('are foreseen by the forecast, and the quote says what paying them off brings', () => {
    const state = litTown(BUNDLE_START_MONTH + 20);
    const waited = forecastCustomers(state, { payoffs: false });
    const paid = forecastCustomers(state, { payoffs: true });
    expect(waited.paidOff).toBe(0);
    expect(paid.paidOff).toBeGreaterThan(0);
    expect(paid.unitDays).toBeGreaterThan(waited.unitDays);
    expect(quotePayoffs(state).homes).toBe(paid.paidOff);
    // Nobody tied: nothing to pay off.
    expect(quotePayoffs(litTown(BUNDLE_START_MONTH - 6))).toEqual({ homes: 0, costPerMonth: 0, netValue: 0 });
  });

  it('refuses anything but on or off', () => {
    const state = newGame(3);
    expect(applyCommand(state, { type: 'setPayoffs', on: 'yes' as unknown as boolean })).toMatchObject({ ok: false });
    expect(state.customers.payoffs).toBe(false);
  });
});

describe('cable down', () => {
  it('happens now and then, never in the first year', () => {
    const state = litTown(0);
    const cabinet = state.network.cabinets[0]!.id;
    let down = 0;
    for (let month = 0; month < 600; month++) {
      const out = cableDownAt(state, cabinet, monthDay(month));
      if (month < CABLE_DOWN_START_MONTH) expect(out).toBe(false);
      if (out) down++;
      // All month long.
      expect(cableDownAt(state, cabinet, monthDay(month + 1) - 1)).toBe(out);
    }
    expect(down).toBeGreaterThan(5);
    expect(down).toBeLessThan(30);
  });

  it('speeds switching up by how good your own support is, and is told where many homes are left', () => {
    const state = litTown(0);
    const cabinet = state.network.cabinets[0]!.id;
    let month = CABLE_DOWN_START_MONTH;
    while (!cableDownAt(state, cabinet, monthDay(month))) month++;
    state.day = monthDay(month) - 1;
    expect(cableDownBoost(state, cabinet)).toBe(1);
    const spare = { cabinet, posted: state.nextNoticeId };
    tick(state);
    expect(state.day).toBe(monthDay(month));
    for (const level of ['basic', 'good', 'great'] as const) {
      state.customers.supportLevel = level;
      expect(cableDownBoost(state, cabinet)).toBe(CABLE_DOWN_BOOST[level]);
    }
    expect(state.notices.filter((n) => n.id >= spare.posted && n.kind === 'cableDown')).toMatchObject([{ cabinet }]);
  });
});

describe('who each home chose', () => {
  it('is cable for everybody at first, then newcomers win homes that never come back to cable', () => {
    const state = newGame(9);
    expect(homesByProvider(state)).toMatchObject({ yours: 0, wireless: 0, satellite: 0 });
    let gone = new Map<number, string>();
    let last = 0;
    for (const month of [40, 60, 80, 100, 140]) {
      state.day = monthDay(month);
      const chose = rivalReader(state);
      const now = new Map(state.city.parcels.map((p) => [p.id, chose(p)] as const).filter(([, who]) => who !== 'cable'));
      for (const [id, who] of gone) expect(now.get(id)).toBe(who);
      gone = now;
      const homes = homesByProvider(state);
      expect(homes.cable + homes.wireless + homes.satellite + homes.yours).toBe(homes.total);
      const others = homes.wireless + homes.satellite;
      expect(others).toBeGreaterThanOrEqual(last);
      last = others;
    }
    const homes = homesByProvider(state);
    expect(homes.wireless / homes.total).toBeGreaterThan(NEWCOMER_SHARE_MAX.wireless - 0.08);
    expect(homes.wireless / homes.total).toBeLessThan(NEWCOMER_SHARE_MAX.wireless + 0.08);
    expect(homes.satellite).toBeGreaterThan(0);
  });

  it('loses fewer homes to newcomers on the streets you lit first', () => {
    const month = WIRELESS_ARRIVES[1] + 20;
    const early = homesByProvider(litTown(month, month - 6));
    const never = litTown(month);
    never.customers.streets = [];
    expect(early.wireless).toBeLessThan(homesByProvider(never).wireless);
  });

  it('counts your customers as yours', () => {
    const state = litTown(0);
    runDays(state, 200);
    const homes = homesByProvider(state);
    expect(homes.yours).toBe(subscriberUnits(state));
    expect(homes.yours).toBeGreaterThan(0);
  });
});

describe('the news', () => {
  it('tells every price rise, upgrade, bundle and arrival once, on its day', () => {
    const state = litTown(0);
    const months = SATELLITE_ARRIVES[1] + 2;
    runDays(state, monthDay(months));
    expect(state.gameOver).toBeNull();
    const news = state.notices.filter((n) => n.kind === 'rivalNews');
    const due = rivalEvents(state).filter((e) => e.day <= state.day);
    // The log keeps the latest notices only: whatever is left matches the calendar, one each.
    expect(news.length).toBeGreaterThan(0);
    for (const notice of news) {
      const event = rivalEventBehind(state, notice);
      expect(event, notice.message).not.toBeNull();
      expect(due).toContainEqual(event);
    }
    expect(new Set(news.map((n) => n.message)).size).toBe(news.length);
    for (const notice of state.notices.filter((n) => n.kind === 'cablePrice')) expect(notice.message).toContain('raised its price');
  });

  it('says nothing old to a game that opens with rivals already grown', () => {
    const state = litTown(0);
    state.day = 2_000;
    state.rivals.since = 2_000;
    const posted = state.nextNoticeId;
    runDays(state, 180);
    expect(state.notices.filter((n) => n.id >= posted && (n.kind === 'rivalNews' || n.kind === 'cablePrice'))).toEqual([]);
  });
});

describe('the market in the game', () => {
  it('uses the promo price where cable runs one, and today\'s everywhere else', () => {
    const state = litTown(30);
    expect(incumbentPriceFor(state, state.network.cabinets[0]!.id)).toBe(cablePrice(state));
    expect(incumbentPriceFor(state, undefined)).toBe(cablePrice(state));
  });

  it('saves and loads the same, and plays on the same', () => {
    const state = litTown(BUNDLE_START_MONTH + 15);
    applyCommand(state, { type: 'setPayoffs', on: true });
    runDays(state, 45);
    const loaded = deserialize(serialize(state));
    expect(loaded).toEqual(state);
    runDays(state, 60);
    runDays(loaded, 60);
    expect(serialize(loaded)).toBe(serialize(state));
  });
});
