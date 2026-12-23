// The marketing mix (marketing.ts): the split and its commands, the hidden
// taste, the monthly results, wear, what the pull does, the credit, the
// history and the report, and that quotes and advice never use what the
// player cannot know. Figures come from balance.ts, never literals. Balance
// itself (what a dollar is worth over years) is in tuning/marketing.test.ts.

import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_ODDS,
  CAMPAIGN_RESULT_STRENGTH,
  CUSTOMER_QUOTE_MONTHS,
  MARKETING_AVERAGE_MONTHS,
  MARKETING_CHANNELS,
  MARKETING_DEFAULT_MIX,
  MARKETING_DEFAULT_PER_MONTH,
  MARKETING_HISTORY_MONTHS,
  MARKETING_MAX_PER_MONTH,
  MARKETING_RESULT_STRENGTH,
  MARKETING_SWITCH_MAX,
  MARKETING_TARGET_LIFT,
  MARKETING_VERDICT_MIN_MONTHS,
  MARKETING_VERDICT_RETURN,
} from './balance';
import { advicePlans } from './advisor';
import { dateOf, MONTH_LENGTHS } from './calendar';
import { campaignStrength, forecastCustomers, quoteCampaign, quoteMarketing, quoteMarketingMix } from './customers';
import { applyCommand, newGame, runDays, tick } from './game';
import {
  CHANNEL_IDS,
  MARKETING_OUTCOMES,
  MARKETING_PPM,
  TASTE_ONE,
  campaignResultFactor,
  channelPull,
  channelSpec,
  costVerdict,
  currentMix,
  customerWorth,
  defaultMix,
  expectedPulls,
  learnedWorth,
  marketingReport,
  marketingSwitchFactor,
  marketingTargetFactor,
  mixTotal,
  newMarketing,
  resultFactor,
  scaleMix,
  suggestMix,
  wearFactor,
} from './marketing';
import { deriveSeed } from './rng';
import { deserialize, serialize } from './save';
import { addLivePlant, makeGridCity, makeTestState } from './testing/fixtures';
import type { ChannelId, GameState, MarketingMix, MarketingMonthRecord, MarketingOutcome } from './types';

const NONE: MarketingMix = { hangers: 0, doorTeam: 0, mail: 0, social: 0, radio: 0, events: 0 };
const only = (channel: ChannelId, dollars: number): MarketingMix => ({ ...NONE, [channel]: dollars });
const even = (dollars: number): MarketingMix => ({ hangers: dollars, doorTeam: dollars, mail: dollars, social: dollars, radio: dollars, events: dollars });

/** A lit grid town of `cols` x `rows` blocks with money to spend, on `seed`. */
function litTown(seed = 1, cols = 6, rows = 6): GameState {
  const state = makeTestState(makeGridCity({ cols, rows, coAt: [cols / 2, rows / 2] }), { seed, rngMarketing: deriveSeed(seed, 'marketing') });
  addLivePlant(state, { splitters: 16 });
  state.finance.cash = 5_000_000;
  return state;
}

function send(state: GameState, mix: MarketingMix): void {
  expect(applyCommand(state, { type: 'setMarketingMix', mix })).toEqual({ ok: true, cost: 0 });
}

/** A closed month in which every channel in `rows` got `spend` and signed `signups`. */
function monthOf(rows: Partial<Record<ChannelId, { spend: number; signups: number; outcome?: MarketingOutcome; worth?: number | null }>>, month = 1): MarketingMonthRecord {
  return {
    year: 2028,
    month,
    channels: CHANNEL_IDS.flatMap((channel) => {
      const row = rows[channel];
      return row ? [{ channel, spend: row.spend, signupsMilli: Math.round(row.signups * 1000), outcome: row.outcome ?? 'solid', worth: row.worth === undefined ? 100 : row.worth }] : [];
    }),
  };
}

describe('the channel catalogue', () => {
  it('publishes six channels, each with odds that sum to 100', () => {
    expect(CHANNEL_IDS).toEqual(['hangers', 'doorTeam', 'mail', 'social', 'radio', 'events']);
    for (const spec of MARKETING_CHANNELS) {
      expect(MARKETING_OUTCOMES.reduce((t, o) => t + spec.odds[o], 0), spec.id).toBe(100);
      expect(channelSpec(spec.id)).toBe(spec);
      expect(spec.name.length).toBeGreaterThan(0);
    }
    expect(mixTotal(MARKETING_DEFAULT_MIX)).toBe(100);
  });

  it('a result is worth 1 on average over a channel\'s odds, and more the better it is', () => {
    for (const { id, odds } of MARKETING_CHANNELS) {
      const average = MARKETING_OUTCOMES.reduce((t, o) => t + (odds[o] / 100) * resultFactor(id, o), 0);
      expect(average, id).toBeCloseTo(1, 10);
      const factors = MARKETING_OUTCOMES.map((o) => resultFactor(id, o));
      expect([...factors].sort((a, b) => a - b)).toEqual(factors);
    }
    expect(MARKETING_RESULT_STRENGTH.flop).toBeLessThan(MARKETING_RESULT_STRENGTH.hit);
  });

  it('a neighborhood campaign keeps its average strength over its odds', () => {
    const average = MARKETING_OUTCOMES.reduce((t, o) => t + (CAMPAIGN_ODDS[o] / 100) * CAMPAIGN_RESULT_STRENGTH[o], 0);
    expect(average).toBe(1000);
    expect(campaignResultFactor('solid')).toBe(1);
  });
});

describe('setting the mix', () => {
  it('starts a new game on the default mix at the default budget', () => {
    const state = newGame(1);
    expect(state.marketing.mix).toEqual(defaultMix(MARKETING_DEFAULT_PER_MONTH));
    expect(mixTotal(state.marketing.mix)).toBe(state.sales.marketingPerMonth);
    expect(state.marketing.history).toEqual([]);
    expect(state.marketing.brand).toBe(0);
  });

  it('setMarketingMix sets each channel and the total', () => {
    const state = newGame(1);
    const mix: MarketingMix = { hangers: 10, doorTeam: 0, mail: 250, social: 3, radio: 1_000, events: 77 };
    send(state, mix);
    expect(currentMix(state)).toEqual(mix);
    expect(state.sales.marketingPerMonth).toBe(1_340);
    // The state keeps its own copy.
    mix.mail = 9_999;
    expect(state.marketing.mix.mail).toBe(250);
  });

  it.each([
    ['a negative channel', { ...NONE, mail: -1 }, /Postcards needs a whole number of dollars/],
    ['cents', { ...NONE, mail: 0.5 }, /whole number/],
    ['a missing channel', { hangers: 5 }, /needs a whole number/],
    ['an unknown channel', { ...NONE, billboards: 5 }, /no marketing channel "billboards"/],
    ['more than the most marketing can take', { ...NONE, mail: MARKETING_MAX_PER_MONTH, radio: 1 }, /can't exceed/],
    ['nothing at all', null, /gives each channel/],
  ])('refuses %s and leaves the state alone', (_, mix, reason) => {
    const state = newGame(1);
    const before = serialize(state);
    const result = applyCommand(state, { type: 'setMarketingMix', mix: mix as unknown as MarketingMix });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
    expect(serialize(state)).toBe(before);
  });

  it('setMarketing scales the mix to a new total, to the dollar', () => {
    const state = newGame(1);
    send(state, { hangers: 1, doorTeam: 1, mail: 1, social: 0, radio: 0, events: 0 });
    for (const perMonth of [2, 100, 101, 12_345, 7, MARKETING_MAX_PER_MONTH]) {
      expect(applyCommand(state, { type: 'setMarketing', perMonth }).ok).toBe(true);
      expect(mixTotal(state.marketing.mix), `$${perMonth}`).toBe(perMonth);
      expect(state.sales.marketingPerMonth).toBe(perMonth);
      expect(state.marketing.mix.social + state.marketing.mix.radio + state.marketing.mix.events).toBe(0);
    }
  });

  it('setMarketing from $0 brings the default mix back', () => {
    const state = newGame(1);
    applyCommand(state, { type: 'setMarketing', perMonth: 0 });
    expect(currentMix(state)).toEqual(NONE);
    applyCommand(state, { type: 'setMarketing', perMonth: 1_000 });
    expect(currentMix(state)).toEqual(defaultMix(1_000));
    expect(currentMix(state)).toEqual({ hangers: 300, doorTeam: 200, mail: 300, social: 200, radio: 0, events: 0 });
  });

  it('scaling keeps proportions within a dollar at every total', () => {
    const mix: MarketingMix = { hangers: 7, doorTeam: 11, mail: 13, social: 17, radio: 19, events: 23 };
    for (let total = 0; total <= 300; total++) {
      const scaled = scaleMix(mix, total);
      expect(mixTotal(scaled)).toBe(total);
      for (const id of CHANNEL_IDS) expect(Math.abs(scaled[id] - (mix[id] * total) / 90)).toBeLessThan(1);
    }
  });
});

describe('the hidden town taste', () => {
  it('is the same for a seed, inside each channel\'s spread, and gives every town favorites', () => {
    const favorites = new Set<ChannelId>();
    for (let seed = 1; seed <= 60; seed++) {
      const { taste } = newMarketing(seed);
      expect(newMarketing(seed).taste).toEqual(taste);
      expect(newGame(seed, { city: makeGridCity() }).marketing.taste).toEqual(taste);
      // Where each channel sits inside its spread, -1 .. 1: every town has one it likes and one it does not.
      const place = CHANNEL_IDS.map((id) => (taste[id] / TASTE_ONE - 1) / channelSpec(id).tasteSpread);
      for (const p of place) expect(Math.abs(p)).toBeLessThanOrEqual(1.01);
      expect(Math.max(...place)).toBeGreaterThan(0.75);
      expect(Math.min(...place)).toBeLessThan(-0.75);
      favorites.add(CHANNEL_IDS[place.indexOf(Math.max(...place))]!);
    }
    expect(favorites.size).toBe(CHANNEL_IDS.length);
  });

  it('drifts only a little over years', () => {
    const state = litTown(3, 2, 2);
    const before = { ...state.marketing.taste };
    runDays(state, 3 * 365);
    for (const id of CHANNEL_IDS) {
      expect(Math.abs(state.marketing.taste[id] - before[id]) / TASTE_ONE, id).toBeLessThan(0.25);
      expect(Math.abs(state.marketing.taste[id] / TASTE_ONE - 1)).toBeLessThanOrEqual(channelSpec(id).tasteSpread + 0.001);
    }
  });
});

describe('the monthly results', () => {
  it('are rolled on the month\'s first day at the published odds, and shown when it closes', () => {
    const state = makeTestState(makeGridCity({ cols: 1, rows: 1 }));
    const count = Object.fromEntries(CHANNEL_IDS.map((id) => [id, { flop: 0, weak: 0, solid: 0, hit: 0 }])) as Record<ChannelId, Record<MarketingOutcome, number>>;
    const months = 600;
    for (let m = 0; m < months; m++) {
      // The first day of the month: a close and the new month's roll come in the same tick.
      if (m === 0) tick(state);
      const rolled = { ...state.marketing.month.outcomes! };
      for (const id of CHANNEL_IDS) count[id][rolled[id]]++;
      state.finance.cash = 1_000_000;
      const day = state.day;
      runDays(state, MONTH_LENGTHS[dateOf(day).month - 1]!);
      expect(dateOf(state.day).day).toBe(dateOf(day).day);
      const record = state.marketing.history.at(-1)!;
      for (const row of record.channels) expect(row.outcome).toBe(rolled[row.channel]);
    }
    for (const id of CHANNEL_IDS) {
      for (const o of MARKETING_OUTCOMES) {
        const p = channelSpec(id).odds[o] / 100;
        expect(Math.abs(count[id][o] / months - p), `${id} ${o}`).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / months) + 1e-9);
      }
    }
  });

  it('do not depend on what the player funds, and leave the other streams alone', () => {
    const a = litTown(5, 2, 2);
    const b = litTown(5, 2, 2);
    // No signups: the sales stream depends on demand, so nothing is on sale in either.
    for (const state of [a, b]) state.sales.installsPaused = true;
    send(a, only('mail', 900));
    send(b, NONE);
    for (let i = 0; i < 95; i++) {
      tick(a);
      tick(b);
      expect(a.marketing.month.outcomes).toEqual(b.marketing.month.outcomes);
    }
    expect(a.rng.marketing).toBe(b.rng.marketing);
    expect(a.rng.events).toBe(b.rng.events);
    expect(a.rng.weather).toBe(b.rng.weather);
  });

  it('two games with the same commands stay the same, through a save and a load', () => {
    const play = (reload: boolean): string => {
      let state = litTown(7, 4, 2);
      send(state, even(120));
      for (let i = 0; i < 100; i++) {
        if (reload && i % 13 === 0) state = deserialize(serialize(state));
        tick(state);
      }
      return serialize(state);
    };
    expect(play(true)).toBe(play(false));
  });
});

describe('wear', () => {
  it('builds up on a channel used hard, faster on social ads, down to its floor, and recovers at rest', () => {
    const state = litTown(1);
    const passings = 144;
    send(state, { ...NONE, social: 12 * passings, mail: 12 * passings });
    runDays(state, 90);
    const { fatigue } = state.marketing;
    expect(fatigue.social).toBeGreaterThan(fatigue.mail);
    expect(fatigue.social).toBeGreaterThan(0.6 * MARKETING_PPM);
    expect(fatigue.radio).toBe(0);
    const worn = fatigue.social;
    send(state, NONE);
    runDays(state, 90);
    expect(state.marketing.fatigue.social).toBeLessThan(worn / 3);
    expect(wearFactor('social', 0)).toBe(1);
    expect(wearFactor('social', 1)).toBeCloseTo(channelSpec('social').wearFloor, 10);
  });
});

describe('what the money does', () => {
  it('every channel gives less for each further dollar, and radio wastes money while you pass little of the town', () => {
    for (const id of CHANNEL_IDS) {
      const pull = (d: number) => channelPull(id, d, 1_000, 1_000);
      expect(pull(0)).toBe(0);
      expect(pull(2_000) - pull(1_000), id).toBeLessThan(pull(1_000));
    }
    expect(channelPull('radio', 1_000, 200, 2_000)).toBeLessThan(channelPull('mail', 1_000, 200, 2_000) / 2);
    expect(channelPull('radio', 1_000, 1_800, 2_000)).toBeGreaterThan(channelPull('mail', 1_000, 1_800, 2_000));
  });

  it('speeds up switching among homes that know you, not among the others', () => {
    expect(marketingSwitchFactor(0, 1)).toBe(1);
    expect(marketingSwitchFactor(3, 0)).toBe(1);
    expect(marketingSwitchFactor(3, 1)).toBeGreaterThan(marketingSwitchFactor(3, 0.5));
    expect(marketingSwitchFactor(1e9, 1)).toBeLessThanOrEqual(1 + MARKETING_SWITCH_MAX);
  });

  it('months of it lift the take-rate target a little, while customers are happy', () => {
    const state = litTown(1);
    send(state, even(100));
    expect(marketingTargetFactor(state)).toBe(1);
    runDays(state, 365);
    const lift = marketingTargetFactor(state) - 1;
    expect(lift).toBeGreaterThan(0.01);
    expect(lift).toBeLessThanOrEqual(MARKETING_TARGET_LIFT);
    // Let down, they undo it.
    applyCommand(state, { type: 'setSupport', level: 'basic' });
    runDays(state, 365);
    expect(marketingTargetFactor(state) - 1).toBeLessThan(lift / 2);
  });

  it('signs more homes than no marketing does', () => {
    const adds = (mix: MarketingMix) => {
      const state = litTown(2, 8, 8);
      send(state, mix);
      runDays(state, 365);
      return state.sales.connectsTotal;
    };
    expect(adds(even(150))).toBeGreaterThan(1.4 * adds(NONE));
  });
});

describe('the credit and the history', () => {
  it('records each funded channel with its exact dollars and its share of the signups', () => {
    const state = litTown(4);
    send(state, { ...NONE, hangers: 333, mail: 334, events: 100 });
    for (let m = 0; m < 6; m++) {
      const grossBefore = state.finance.reports.length;
      while (state.finance.reports.length === grossBefore) tick(state);
      const report = state.finance.reports.at(-1)!;
      const record = state.marketing.history.at(-1)!;
      expect([record.year, record.month]).toEqual([report.year, report.month]);
      expect(record.channels.map((c) => c.channel)).toEqual(['hangers', 'mail', 'events']);
      expect(record.channels.reduce((t, c) => t + c.spend, 0)).toBe(-(report.totals.marketing ?? 0));
      const credited = record.channels.reduce((t, c) => t + c.signupsMilli, 0) / 1000;
      expect(credited).toBeLessThanOrEqual((report.stats?.grossAdds ?? 0) + 0.01);
      if ((report.stats?.grossAdds ?? 0) > 0) expect(credited).toBeGreaterThan(0);
    }
  });

  it('splits a month the mix changed in by the dollars each channel really got', () => {
    const state = litTown(4, 2, 2);
    send(state, only('mail', 310));
    runDays(state, 10);
    send(state, only('radio', 310));
    runDays(state, 25);
    const { channels } = state.marketing.history[0]!;
    expect(channels.map((c) => c.channel)).toEqual(['mail', 'radio']);
    expect(channels[0]!.spend).toBeLessThan(channels[1]!.spend);
    expect(channels[0]!.spend + channels[1]!.spend).toBe(-(state.finance.reports[0]!.totals.marketing ?? 0));
  });

  it('keeps no channels for a month with no marketing, and at most MARKETING_HISTORY_MONTHS months', () => {
    const state = litTown(4, 2, 2);
    send(state, NONE);
    runDays(state, 32);
    expect(state.marketing.history).toEqual([{ year: state.finance.reports[0]!.year, month: 1, channels: [] }]);
    send(state, only('mail', 100));
    runDays(state, (MARKETING_HISTORY_MONTHS + 3) * 31);
    expect(state.marketing.history).toHaveLength(MARKETING_HISTORY_MONTHS);
    expect(state.marketing.history.every((m) => m.channels.length === 1)).toBe(true);
  });

  it('learns what a channel is worth here from the closed months, more surely with each', () => {
    const state = litTown(4);
    expect(learnedWorth(state, 'mail')).toBe(1);
    const worthOf = (n: number) => {
      state.marketing.history = Array.from({ length: n }, () => monthOf({ mail: { spend: 500, signups: 1, outcome: 'solid', worth: Math.round(140 * resultFactor('mail', 'solid')) } }));
      return learnedWorth(state, 'mail');
    };
    expect(worthOf(1)).toBeGreaterThan(1.05);
    expect(worthOf(2)).toBeGreaterThan(worthOf(1));
    expect(worthOf(20)).toBeCloseTo(1.4, 1);
    // A lucky month is not taste: a hit at the published worth teaches nothing.
    state.marketing.history = [monthOf({ mail: { spend: 500, signups: 3, outcome: 'hit', worth: Math.round(100 * resultFactor('mail', 'hit')) } })];
    expect(learnedWorth(state, 'mail')).toBeCloseTo(1, 1);
    // A month with next to no money in it teaches nothing either.
    state.marketing.history = [monthOf({ mail: { spend: 1, signups: 0, worth: null } })];
    expect(learnedWorth(state, 'mail')).toBe(1);
  });
});

describe('the report', () => {
  it('starts empty, every channel new', () => {
    const state = newGame(1);
    const report = marketingReport(state);
    expect(report.channels.map((c) => c.channel)).toEqual(CHANNEL_IDS);
    for (const c of report.channels) expect(c).toMatchObject({ last: null, average: null, fatigue: 0, verdict: 'new' });
    expect(report.total).toEqual({ spend: MARKETING_DEFAULT_PER_MONTH, last: null, average: null });
  });

  it('gives last month, the average and a verdict per channel, by what a customer brings', () => {
    const state = litTown(1);
    runDays(state, 200);
    const worth = customerWorth(state);
    const at = (times: number) => Math.floor(worth / times);
    const month = monthOf({
      hangers: { spend: at(MARKETING_VERDICT_RETURN.great), signups: 1 },
      doorTeam: { spend: at(MARKETING_VERDICT_RETURN.good), signups: 1, outcome: 'hit' },
      mail: { spend: at(MARKETING_VERDICT_RETURN.fair), signups: 1 },
      social: { spend: worth + 10, signups: 1 },
      radio: { spend: 300, signups: 0 },
    });
    state.marketing.history = [month, month];
    const report = marketingReport(state);
    expect(report.channels.map((c) => c.verdict)).toEqual(['great', 'good', 'fair', 'poor', 'poor', 'new']);
    expect(report.channels[1]!.last).toEqual({ spend: at(2), signups: 1, costPerCustomer: at(2), outcome: 'hit' });
    expect(report.channels[4]!.average).toEqual({ spend: 300, signups: 0, costPerCustomer: null, months: 2 });
    expect(report.channels[5]).toMatchObject({ last: null, average: null });
    const spent = month.channels.reduce((t, c) => t + c.spend, 0);
    expect(report.total.last).toEqual({ year: 2028, month: 1, spend: spent, signups: 4, costPerCustomer: Math.round(spent / 4) });
    expect(report.total.average).toMatchObject({ spend: spent, signups: 4, months: 2 });
  });

  it('needs MARKETING_VERDICT_MIN_MONTHS months, and looks back over the last MARKETING_AVERAGE_MONTHS', () => {
    const state = litTown(1);
    const good = monthOf({ mail: { spend: 50, signups: 5 } });
    const bad = monthOf({ mail: { spend: 9_000, signups: 1 } });
    state.marketing.history = Array.from({ length: MARKETING_VERDICT_MIN_MONTHS - 1 }, () => good);
    expect(marketingReport(state).channels[2]!.verdict).toBe('new');
    state.marketing.history = [...Array.from({ length: 10 }, () => bad), ...Array.from({ length: MARKETING_AVERAGE_MONTHS }, () => good)];
    expect(marketingReport(state).channels[2]!.average).toMatchObject({ spend: 50, signups: 5, costPerCustomer: 10, months: MARKETING_AVERAGE_MONTHS });
  });

  it('judges a campaign by the same yardstick: it pays when it is not a poor price', () => {
    // The `fair` line is one customer's worth over the quotes' horizon, which is what the campaign quote looks ahead.
    expect(MARKETING_VERDICT_RETURN.fair).toBe(1);
    let checked = 0;
    for (const days of [5, 120, 500]) {
      const state = litTown(6, 8, 8);
      runDays(state, days);
      expect(customerWorth(state) / CUSTOMER_QUOTE_MONTHS).toBeGreaterThan(1);
      for (const cabinet of state.network.cabinets) {
        const quote = quoteCampaign(state, cabinet.id);
        if (quote.costPerCustomer === null) continue;
        checked++;
        expect(quote.pays).toBe(costVerdict(state, quote.costPerCustomer) !== 'poor');
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(costVerdict(litTown(6), null)).toBe('poor');
  });
});

describe('quotes', () => {
  it('quoteMarketingMix gives the total and each channel\'s part, and quoteMarketing the same for a budget', () => {
    const state = litTown(1, 8, 8);
    runDays(state, 120);
    const mix: MarketingMix = { hangers: 100, doorTeam: 200, mail: 150, social: 80, radio: 0, events: 120 };
    const quote = quoteMarketingMix(state, mix);
    expect(quote).toMatchObject({ ok: true, reasons: [], perMonth: 650, months: CUSTOMER_QUOTE_MONTHS, mix });
    expect(quote.extraPerMonth).toBeGreaterThan(0);
    expect(quote.signupsPerMonth).toBeGreaterThan(quote.extraPerMonth);
    expect(quote.channels.map((c) => c.channel)).toEqual(CHANNEL_IDS);
    expect(quote.channels.map((c) => c.spend)).toEqual(CHANNEL_IDS.map((id) => mix[id]));
    expect(quote.channels.reduce((t, c) => t + c.extraPerMonth, 0)).toBeCloseTo(quote.extraPerMonth, 8);
    expect(quote.channels[4]).toEqual({ channel: 'radio', spend: 0, extraPerMonth: 0, costPerCustomer: null });
    send(state, mix);
    expect(quoteMarketing(state, 650)).toMatchObject({ signupsPerMonth: quote.signupsPerMonth, extraPerMonth: quote.extraPerMonth, costPerCustomer: quote.costPerCustomer });
    expect(quoteMarketingMix(state, { ...mix, mail: -5 })).toMatchObject({ ok: false, extraPerMonth: 0, channels: [] });
  });

  it('is pure', () => {
    const state = litTown(1);
    runDays(state, 100);
    const before = serialize(state);
    quoteMarketingMix(state, even(100));
    marketingReport(state);
    suggestMix(state);
    expect(serialize(state)).toBe(before);
  });

  it('nothing the player reads uses the hidden taste, this month\'s results or its open credit', () => {
    const state = litTown(9, 8, 8);
    send(state, even(150));
    runDays(state, 400);
    const other = deserialize(serialize(state));
    for (const id of CHANNEL_IDS) other.marketing.taste[id] = 2 * TASTE_ONE - state.marketing.taste[id];
    other.marketing.month.outcomes = { hangers: 'hit', doorTeam: 'flop', mail: 'hit', social: 'flop', radio: 'hit', events: 'flop' };
    for (const id of CHANNEL_IDS) other.marketing.month.signupsMilli[id] += 5_000;
    other.rng.marketing = 99;
    const read = (s: GameState) => ({
      mix: quoteMarketingMix(s, even(200)),
      now: quoteMarketing(s, 600),
      report: marketingReport(s),
      pulls: expectedPulls(s),
      suggested: suggestMix(s),
      forecast: forecastCustomers(s),
      advice: advicePlans(s),
    });
    expect(read(other)).toEqual(read(state));
  });
});

describe('suggestMix', () => {
  it('splits exactly the budget, over several channels', () => {
    const state = litTown(1, 8, 8);
    for (const perMonth of [0, 1, 19, 500, 1_234, 12_001]) expect(mixTotal(suggestMix(state, perMonth))).toBe(perMonth);
    expect(CHANNEL_IDS.filter((id) => suggestMix(state, 1_500)[id] > 0).length).toBeGreaterThanOrEqual(3);
    expect(mixTotal(suggestMix(state))).toBe(state.sales.marketingPerMonth);
  });

  it('follows what the closed months have shown', () => {
    const state = litTown(1, 8, 8);
    const before = suggestMix(state, 1_000);
    state.marketing.history = Array.from({ length: 6 }, (_, i) => monthOf({ mail: { spend: 300, signups: 0.1, worth: 40 }, social: { spend: 300, signups: 3, worth: 170 } }, i + 1));
    const after = suggestMix(state, 1_000);
    expect(after.mail).toBeLessThan(before.mail);
    expect(after.social).toBeGreaterThan(before.social);
    // Its own quote agrees that it is the better split.
    expect(quoteMarketingMix(state, after).extraPerMonth).toBeGreaterThan(quoteMarketingMix(state, before).extraPerMonth);
  });
});

describe('neighborhood campaigns', () => {
  it('get a result when bought that scales what they do, drawn from the marketing stream', () => {
    const counts: Record<MarketingOutcome, number> = { flop: 0, weak: 0, solid: 0, hit: 0 };
    const buys = 400;
    for (let i = 0; i < buys; i++) {
      const state = makeTestState(makeGridCity(), { rngMarketing: deriveSeed(i, 'marketing') });
      const cabinet = addLivePlant(state)!;
      const { sales, events, weather } = state.rng;
      expect(applyCommand(state, { type: 'runCampaign', cabinet }).ok).toBe(true);
      expect(state.rng).toMatchObject({ sales, events, weather });
      counts[state.customers.campaigns[0]!.outcome]++;
    }
    for (const o of MARKETING_OUTCOMES) {
      const p = CAMPAIGN_ODDS[o] / 100;
      expect(Math.abs(counts[o] / buys - p), o).toBeLessThan(4 * Math.sqrt((p * (1 - p)) / buys));
    }
  });

  it('a hit signs more homes than a flop', () => {
    const adds = (outcome: MarketingOutcome) => {
      let total = 0;
      for (const seed of [1, 2, 3]) {
        const state = litTown(seed, 8, 8);
        send(state, NONE);
        applyCommand(state, { type: 'runCampaign', cabinet: state.network.cabinets[0]!.id });
        state.customers.campaigns[0]!.outcome = outcome;
        expect(campaignStrength(state.customers.campaigns[0]!, state.day)).toBeGreaterThan(0);
        runDays(state, 120);
        total += state.sales.connectsTotal;
      }
      return total;
    };
    expect(adds('hit')).toBeGreaterThan(1.1 * adds('flop'));
  });
});
