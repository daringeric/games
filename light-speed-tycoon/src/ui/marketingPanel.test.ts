// The Marketing panel's pure view model: slider stops, what Belle says about
// the mix, a campaign card's states against the sim's quote, short labels on
// everything a player sees first, and no jargon.

import { describe, expect, it } from 'vitest';
import { homesToWin } from '../sim/advisor';
import { CAMPAIGN_DAYS, MARKETING_CHANNELS, MARKETING_MAX_PER_MONTH } from '../sim/balance';
import { customerAreas, quoteCampaign, quoteMarketingMix } from '../sim/customers';
import { applyCommand } from '../sim/game';
import { currentMix, marketingReport, mixTotal } from '../sim/marketing';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import type { CabinetId, CampaignQuote, ChannelId, GameState, MarketingReport, NeighborhoodCampaign } from '../sim/types';
import { CUSTOMERS_JARGON } from './customersPanel';
import { formatMoney } from './format';
import { campaignCard, campaignLengthWords, CHANNEL_CAPS, gainText, marketerSays, oddsText, OUTCOMES, SPEND_STOPS, stopOf, VERDICTS } from './marketingPanel';

const wordsIn = (text: string) => text.split(/\s+/).filter((w) => /[a-z]{2,}/i.test(w)).length;

/** A 4x4 town lit from the CO with a cabinet there, half its parcels subscribed. */
function litTown(): { state: GameState; cabinet: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 4, rows: 4, coAt: [2, 2] }));
  const cabinet = addLivePlant(state, { splitters: 8 }) as CabinetId;
  state.day = 200;
  state.finance.cash = 1_000_000;
  state.sales.accounts = state.city.parcels
    .filter((p) => p.id % 2 === 0)
    .map((p) => ({ parcel: p.id, cabinet, tierUnits: { fiber500: 0, fiber1g: 1, fiber2g: 0 }, since: 0, locks: [] }));
  return { state, cabinet };
}

type Channel = MarketingReport['channels'][number];
const report = (over: Partial<Record<ChannelId, Partial<Channel>>>): MarketingReport => {
  const channels = MARKETING_CHANNELS.map(
    (spec): Channel => ({ channel: spec.id, spend: 0, last: null, average: null, fatigue: 0, fit: 'unknown', verdict: 'new', ...over[spec.id] }) as Channel,
  );
  return { channels, total: { spend: channels.reduce((n, c) => n + c.spend, 0), last: null, average: null } } as unknown as MarketingReport;
};
const average = (costPerCustomer: number) => ({ spend: 500, signups: 500 / costPerCustomer, costPerCustomer }) as Channel['average'];

describe('the sliders', () => {
  it('climb in steps within the budget the game accepts, and find the nearest stop for any amount', () => {
    expect(SPEND_STOPS[0]).toBe(0);
    for (let i = 1; i < SPEND_STOPS.length; i++) expect(SPEND_STOPS[i]!).toBeGreaterThan(SPEND_STOPS[i - 1]!);
    expect(SPEND_STOPS.at(-1)! * MARKETING_CHANNELS.length).toBeLessThanOrEqual(MARKETING_MAX_PER_MONTH);
    SPEND_STOPS.forEach((dollars, i) => expect(stopOf(dollars)).toBe(i));
    expect(SPEND_STOPS[stopOf(461)]).toBe(500);
    expect(stopOf(10 ** 9)).toBe(SPEND_STOPS.length - 1);
  });

  it('every stop is a mix the game takes', () => {
    const { state } = litTown();
    for (const dollars of SPEND_STOPS) {
      const mix = { ...currentMix(state), radio: dollars };
      expect(applyCommand(state, { type: 'setMarketingMix', mix }).ok, String(dollars)).toBe(true);
      expect(mixTotal(currentMix(state))).toBe(mixTotal(mix));
    }
  });

  it('shows a gain in one short figure', () => {
    expect([0, 0.04, 0.2, 3.84, 9.96, 12.4].map(gainText)).toEqual(['0', '0', '+0.2', '+3.8', '+10', '+12']);
  });
});

describe('what Belle says', () => {
  it('waits for results, praises the best buy, and warns of the worst first', () => {
    expect(marketerSays(report({}))).toMatchObject({ channel: null, mood: 'friendly' });
    expect(marketerSays(report({ mail: { spend: 500 } }))).toMatchObject({ channel: null, mood: 'thinking' });
    const good = { spend: 500, verdict: 'great', average: average(200) } as const;
    const fair = { spend: 500, verdict: 'fair', average: average(600) } as const;
    expect(marketerSays(report({ mail: good, radio: fair }))).toMatchObject({ channel: 'mail', mood: 'delighted' });
    expect(marketerSays(report({ mail: { ...good, fatigue: 0.7 }, radio: fair }))).toMatchObject({ channel: 'mail', mood: 'thinking' });
    expect(marketerSays(report({ mail: good, social: { spend: 500, verdict: 'poor', average: average(2_000) } }))).toMatchObject({ channel: 'social', mood: 'worried' });
    // With hardly anyone left to win, no channel is to blame.
    expect(marketerSays(report({ mail: good }), { lit: true, few: true, more: true })).toMatchObject({ channel: null, text: expect.stringContaining('Few homes left') });
    // Nobody can buy yet; or more money would pay, unless a channel wastes it.
    expect(marketerSays(report({ mail: good }), { lit: false, few: false, more: false }).text).toContain('Light a street first');
    const more = { lit: true, few: false, more: true };
    expect(marketerSays(report({ mail: { spend: 500 } }), more).text).toContain('More money');
    expect(marketerSays(report({ mail: good }), more).text).toContain('More money');
    expect(marketerSays(report({ mail: good, social: { spend: 500, verdict: 'poor', average: average(2_000) } }), more).channel).toBe('social');
    // One that brought nobody at all is the worst of them.
    const nobody = { spend: 500, verdict: 'poor', average: { spend: 500, signups: 0, costPerCustomer: null } } as unknown as Partial<Channel>;
    expect(marketerSays(report({ mail: good, events: nobody, social: { spend: 500, verdict: 'poor', average: average(2_000) } })).channel).toBe('events');
  });

  it('keeps it to a few words, whatever the channel', () => {
    for (const spec of MARKETING_CHANNELS) {
      for (const verdict of ['great', 'poor'] as const) {
        for (const fatigue of [0, 0.9]) {
          const says = marketerSays(report({ [spec.id]: { spend: 500, verdict, fatigue, average: average(300) } }));
          expect(wordsIn(says.text), says.text).toBeLessThanOrEqual(9);
          expect(says.text).not.toMatch(CUSTOMERS_JARGON);
        }
      }
    }
  });
});

describe('a campaign card', () => {
  const quote = (over: Partial<CampaignQuote> = {}): CampaignQuote => ({
    ok: true,
    reasons: [],
    cabinet: 1,
    cost: 1_440,
    unsignedUnits: 120,
    unawareUnits: 60,
    extraSignups: 18.4,
    splitterCost: 0,
    costPerCustomer: 78,
    valueGained: 2_000,
    pays: true,
    availableDay: null,
    ...over,
  });
  const campaign: NeighborhoodCampaign = { cabinet: 1, startDay: 250, endDay: 370, cooldownUntil: 490, cost: 1_440, units: 120, outcome: 'hit' };

  it('offers one with its price, what it brings and whether it pays', () => {
    expect(campaignCard({ campaign: null }, quote(), 300)).toMatchObject({ state: 'ready', cost: 1_440, extra: 18.4, each: 78, pays: true });
    expect(campaignCard({ campaign: null }, quote(), 300).text).toMatch(/^Costs \$1,440: about 18 more customers within 12 months, about \$78 each\. Pays for itself\.$/);
    expect(campaignCard({ campaign: null }, quote({ pays: false }), 300).text).toContain('Does not pay for itself.');
    expect(campaignCard({ campaign: null }, quote({ extraSignups: 0.2 }), 300).text).toContain('hardly anyone');
    const short = campaignCard({ campaign: null }, quote({ ok: false, reasons: ['Not enough cash: the campaign costs $1,440, you have $100'] }), 300);
    expect(short.state).toBe('blocked');
    expect(short.text).toMatch(/^Not enough cash/);
  });

  it('shows one running with how it turned out, then the rest after it', () => {
    const blocked = quote({ ok: false, reasons: ['A campaign is already running there'], availableDay: 490 });
    const running = campaignCard({ campaign }, blocked, 310);
    expect(running).toMatchObject({ state: 'running', cost: null, done: 0.5, outcome: 'hit' });
    expect(running.text).toContain('It is a hit.');
    expect(campaignCard({ campaign }, blocked, 400)).toMatchObject({ state: 'resting', cost: null });
  });

  it('follows the sim: a campaign bought through runCampaign shows as running with its rolled result', () => {
    const { state, cabinet } = litTown();
    const area = () => customerAreas(state).find((a) => a.cabinet === cabinet)!;
    const before = quoteCampaign(state, cabinet);
    expect(before.ok).toBe(true);
    expect(campaignCard(area(), before, state.day)).toMatchObject({ state: 'ready', cost: before.cost });
    expect(applyCommand(state, { type: 'runCampaign', cabinet }).ok).toBe(true);
    const card = campaignCard(area(), quoteCampaign(state, cabinet), state.day);
    expect(card.state).toBe('running');
    expect(Object.keys(OUTCOMES)).toContain(card.outcome);
    expect(campaignLengthWords()).toBe(`about ${Math.round((CAMPAIGN_DAYS * 12) / 365)} months`);
  });
});

describe('homes still to win', () => {
  it('counts the ones likely to sign up at these prices, and says when few are left', () => {
    const { state } = litTown();
    const homes = homesToWin(state);
    // Half the town signed up is about all of them at the default prices.
    expect(homes.few).toBe(true);
    state.sales.accounts = [];
    const open = homesToWin(state);
    expect(open.few).toBe(false);
    expect(open.left).toBeGreaterThan(homes.left);
    // Nothing lit: nobody to win, and nothing to say about it.
    expect(homesToWin(makeTestState(makeGridCity({ cols: 4, rows: 4, coAt: [2, 2] })))).toEqual({ left: 0, few: false, lit: false });
  });
});

describe('few and plain words', () => {
  it('labels verdicts and results in a word or two, and the odds add up', () => {
    for (const v of Object.values(VERDICTS)) expect(wordsIn(v.word)).toBeLessThanOrEqual(2);
    for (const o of Object.values(OUTCOMES)) expect(wordsIn(o.word)).toBe(1);
    for (const spec of MARKETING_CHANNELS) {
      expect(wordsIn(spec.name), spec.name).toBeLessThanOrEqual(3);
      expect(wordsIn(CHANNEL_CAPS[spec.id]), spec.name).toBeLessThanOrEqual(5);
      expect(Object.values(spec.odds).reduce((a, b) => a + b, 0), spec.name).toBe(100);
      expect(`${spec.name} ${spec.hint} ${oddsText(spec)}`).not.toMatch(CUSTOMERS_JARGON);
    }
  });

  it('forecasts a mix from the sim, channel by channel', () => {
    const { state } = litTown();
    const mix = { ...currentMix(state), mail: 500, radio: 500 };
    const q = quoteMarketingMix(state, mix);
    expect(q.ok).toBe(true);
    expect(q.channels.map((c) => c.spend).reduce((a, b) => a + b, 0)).toBe(mixTotal(mix));
    expect(marketingReport(state).channels.map((c) => c.channel)).toEqual(MARKETING_CHANNELS.map((c) => c.id));
    expect(formatMoney(mixTotal(mix))).toMatch(/^\$[\d,]+$/);
  });
});
