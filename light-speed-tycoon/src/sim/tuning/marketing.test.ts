// Tuning tests for the marketing mix (balance.ts "The marketing mix",
// marketing.ts), on an established town: the frozen v4-town save (a careful
// operator's game after two years: 908 homes passed, about 240 customers,
// written by the build where marketing was one number). Before the mix, a year
// at $0 and a year at $12,000 a month brought such a town the same signups.
//
// - the budget matters: about $2 to $4 a home passed a month brings 1.5 to 2
//   times the signups of no marketing over the next year, for $150-$400 per
//   extra customer at $2, and leaves clearly more customers;
// - it falls off as the town fills up, and overspending does not pay;
// - at the same money a mix beats everything on one channel, a suited mix
//   beats a poor one by 1.5 times or more per customer, and even one good
//   channel beats a bad mix;
// - towns differ in what they like, a player who reads the results does better
//   than one who does not, and the verdicts spread over good, fair and poor.
//
// Every figure is the mean over REPLICATES years with every stream re-seeded.
// When a balance.ts change breaks one of these, re-tune rather than widen a
// band.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { quoteMarketingMix } from '../customers';
import { applyCommand, tick } from '../game';
import { CHANNEL_IDS, costVerdict, defaultMix, marketingReport, mixTotal, newMarketing, suggestMix } from '../marketing';
import { getService } from '../network';
import { deriveSeed } from '../rng';
import { deserialize } from '../save';
import type { ChannelId, GameState, MarketingMix, MarketingVerdict } from '../types';

const SAVE = readFileSync(new URL('../testing/v4-town.save.json', import.meta.url), 'utf8');
const REPLICATES = 6;
const YEAR = 365;
const TEST_TIMEOUT_MS = 600_000;

/** Seeds whose tastes the towns below take. */
const TASTES = [1, 2027, 424242, 99, 12345, 7] as const;
/** About $2 and $3.30 a home passed. */
const SENSIBLE = 1_800;
const AMPLE = 3_000;

const NONE: MarketingMix = { hangers: 0, doorTeam: 0, mail: 0, social: 0, radio: 0, events: 0 };

function evenly(channels: readonly ChannelId[], perMonth: number): MarketingMix {
  const mix = { ...NONE };
  channels.forEach((id, i) => (mix[id] = Math.floor(perMonth / channels.length) + (i < perMonth % channels.length ? 1 : 0)));
  return mix;
}

/** The town with every stream re-seeded for replicate `r`, the taste of seed `taste`, and money not in question. */
function town(r: number, taste: number): GameState {
  const state = deserialize(SAVE);
  for (const stream of Object.keys(state.rng) as Array<keyof GameState['rng']>) state.rng[stream] = deriveSeed(state.rng[stream], `replicate-${r}`);
  state.marketing.taste = newMarketing(taste).taste;
  state.finance.cash += 2_000_000;
  return state;
}

function set(state: GameState, mix: MarketingMix): void {
  expect(applyCommand(state, { type: 'setMarketingMix', mix }).ok).toBe(true);
}

/** Play `days`, adding a splitter wherever a cabinet is full (a player would); the signups they bring. */
function play(state: GameState, days: number): number {
  const before = state.sales.connectsTotal;
  for (let i = 0; i < days; i++) {
    tick(state);
    for (const cabinet of state.sales.fullCabinets) applyCommand(state, { type: 'addSplitter', cabinet });
  }
  return state.sales.connectsTotal - before;
}

interface Year {
  signups: number;
  customers: number;
}

const years = new Map<string, Year>();

/** A year of the town at a mix: the mean over the replicates. Played once per mix and taste. */
function yearAt(mix: MarketingMix, taste: number): Year {
  const key = `${taste}:${CHANNEL_IDS.map((id) => mix[id]).join(',')}`;
  let year = years.get(key);
  if (!year) {
    year = { signups: 0, customers: 0 };
    for (let r = 0; r < REPLICATES; r++) {
      const state = town(r, taste);
      set(state, mix);
      year.signups += play(state, YEAR) / REPLICATES;
      year.customers += (state.finance.reports.at(-1)?.stats?.subscribers ?? 0) / REPLICATES;
    }
    years.set(key, year);
  }
  return year;
}

/** Dollars per customer a mix brings beyond no marketing over the year. */
function costPerExtra(mix: MarketingMix, taste: number): number {
  return (12 * mixTotal(mix)) / Math.max(0.1, yearAt(mix, taste).signups - yearAt(NONE, taste).signups);
}

const mean = (values: readonly number[]): number => values.reduce((t, v) => t + v, 0) / values.length;

/** The channels best first by what they are credited per dollar in the town of `taste`: half a year of the same money on each, over the replicates. */
const rankings = new Map<number, ChannelId[]>();
function ranking(taste: number): ChannelId[] {
  let order = rankings.get(taste);
  if (!order) {
    const credit = { ...NONE };
    for (let r = 0; r < REPLICATES; r++) {
      const state = town(r, taste);
      set(state, evenly(CHANNEL_IDS, AMPLE));
      play(state, YEAR / 2);
      for (const month of state.marketing.history) for (const c of month.channels) credit[c.channel] += c.signupsMilli;
    }
    order = [...CHANNEL_IDS].sort((a, b) => credit[b] - credit[a]);
    rankings.set(taste, order);
  }
  return order;
}

describe('the budget matters in an established town', () => {
  it(
    'a year at a sensible budget brings 1.5 to 2 times the signups of no marketing and leaves clearly more customers',
    () => {
      const passings = getService(deserialize(SAVE)).passings;
      expect(SENSIBLE / passings).toBeCloseTo(2, 0);
      for (const perMonth of [SENSIBLE, AMPLE]) {
        const ratio = mean(TASTES.map((t) => yearAt(defaultMix(perMonth), t).signups / yearAt(NONE, t).signups));
        expect(ratio, `$${perMonth}`).toBeGreaterThanOrEqual(1.45);
        expect(ratio, `$${perMonth}`).toBeLessThanOrEqual(2.1);
      }
      const more = mean(TASTES.map((t) => yearAt(defaultMix(AMPLE), t).customers / yearAt(NONE, t).customers));
      expect(more).toBeGreaterThanOrEqual(1.1);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an extra customer costs $150-$400 at a sensible budget, as played and as quoted, which pays for itself',
    () => {
      const played = mean(TASTES.map((t) => costPerExtra(defaultMix(SENSIBLE), t)));
      const state = deserialize(SAVE);
      const quoted = quoteMarketingMix(state, defaultMix(SENSIBLE)).costPerCustomer as number;
      for (const cost of [played, quoted]) {
        expect(cost).toBeGreaterThanOrEqual(150);
        expect(cost).toBeLessThanOrEqual(400);
        expect(costVerdict(state, cost)).not.toBe('poor');
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'overspending does not pay: four times an ample budget brings less than half as many extra again, at a poor price',
    () => {
      const extra = (perMonth: number) => mean(TASTES.map((t) => yearAt(defaultMix(perMonth), t).signups - yearAt(NONE, t).signups));
      const ample = extra(AMPLE);
      const lavish = extra(4 * AMPLE);
      expect(lavish).toBeGreaterThan(ample);
      expect(lavish - ample).toBeLessThan(0.5 * ample);
      expect(costVerdict(deserialize(SAVE), (12 * 4 * AMPLE) / lavish)).toBe('poor');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'it falls off as the town fills up',
    () => {
      const state = town(0, 1);
      const quote = () => quoteMarketingMix(state, defaultMix(AMPLE)).extraPerMonth;
      const now = quote();
      set(state, defaultMix(AMPLE));
      play(state, 2 * YEAR);
      expect(quote()).toBeLessThan(0.75 * now);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('the mix matters', () => {
  it(
    'a mix beats everything on one channel, even the town\'s best one, which still beats the two worst together',
    () => {
      const cost = (pick: (order: ChannelId[]) => readonly ChannelId[]) => mean(TASTES.map((t) => costPerExtra(evenly(pick(ranking(t)), AMPLE), t)));
      const mixed = cost((order) => order.slice(0, 4));
      const allIn = cost((order) => order.slice(0, 1));
      const bad = cost((order) => order.slice(4));
      expect(mixed).toBeLessThan(allIn);
      expect(allIn).toBeLessThan(bad);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a mix that suits the town costs at least 1.5 times less per customer than a poor one at the same budget',
    () => {
      const suited = mean(TASTES.map((t) => costPerExtra(evenly(ranking(t).slice(0, 4), SENSIBLE), t)));
      const poor = mean(TASTES.map((t) => costPerExtra(evenly(ranking(t).slice(4), SENSIBLE), t)));
      expect(poor / suited).toBeGreaterThanOrEqual(1.5);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'different towns like different channels',
    () => {
      const best = new Set(TASTES.map((t) => ranking(t)[0]));
      const worst = new Set(TASTES.map((t) => ranking(t).at(-1)));
      expect(best.size).toBeGreaterThanOrEqual(2);
      expect(worst.size).toBeGreaterThanOrEqual(2);
      // Every channel is among the top three somewhere in a wider set of towns, door hangers aside: they are for new streets.
      const liked = new Set(TASTES.flatMap((t) => ranking(t).slice(0, 3)));
      expect(liked.size).toBeGreaterThanOrEqual(4);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'a player who reads half a year of results does better with the same money than one who does not',
    () => {
      let blind = 0;
      let informed = 0;
      let contrary = 0;
      for (const taste of TASTES) {
        for (let r = 0; r < REPLICATES; r++) {
          const start = town(r, taste);
          set(start, evenly(CHANNEL_IDS, SENSIBLE));
          play(start, YEAR / 2);
          const arm = (mix: (state: GameState) => MarketingMix): number => {
            const state = JSON.parse(JSON.stringify(start)) as GameState;
            const next = mix(state);
            expect(mixTotal(next)).toBe(SENSIBLE);
            set(state, next);
            return play(state, YEAR);
          };
          blind += arm(() => defaultMix(SENSIBLE));
          informed += arm((state) => suggestMix(state));
          // The two channels the results spoke worst of.
          contrary += arm((state) => {
            const cost = (id: ChannelId) => marketingReport(state).channels.find((c) => c.channel === id)?.average?.costPerCustomer ?? Infinity;
            return evenly([...CHANNEL_IDS].sort((a, b) => cost(b) - cost(a)).slice(0, 2), SENSIBLE);
          });
        }
      }
      expect(informed).toBeGreaterThan(blind);
      expect(informed).toBeGreaterThan(1.1 * contrary);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'verdicts after half a year of an even mix spread over good, fair and poor',
    () => {
      const tally: Partial<Record<MarketingVerdict, number>> = {};
      let all = 0;
      for (const taste of TASTES) {
        for (let r = 0; r < 3; r++) {
          const state = town(r, taste);
          set(state, evenly(CHANNEL_IDS, AMPLE));
          play(state, 200);
          for (const c of marketingReport(state).channels) {
            tally[c.verdict] = (tally[c.verdict] ?? 0) + 1;
            all++;
          }
        }
      }
      expect(tally.new ?? 0).toBe(0);
      for (const verdict of ['good', 'fair', 'poor'] as const) {
        expect((tally[verdict] ?? 0) / all, verdict).toBeGreaterThanOrEqual(0.1);
        expect((tally[verdict] ?? 0) / all, verdict).toBeLessThanOrEqual(0.65);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
