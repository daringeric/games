// The Marketing panel's areas (areaCampaigns.ts), the pure part: what a row
// says about its area, and its campaign button in every state against the
// sim's quote.

import { describe, expect, it } from 'vitest';
import { CAMPAIGN_DAYS, CUSTOMER_QUOTE_MONTHS } from '../sim/balance';
import { AREA_TREND_MONTHS, customerAreas, quoteCampaign } from '../sim/customers';
import { applyCommand } from '../sim/game';
import { cornerName } from '../sim/streets';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import type { CabinetId, CampaignQuote, CustomerArea, GameState } from '../sim/types';
import { areaRow, campaignLengthWords, campaignOffer, OUTCOMES } from './areaCampaigns';
import { CUSTOMERS_JARGON } from './customersPanel';
import { formatMoney, formatPercent } from './format';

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

describe('areas', () => {
  const area = (over: Partial<CustomerArea> = {}): CustomerArea => ({
    cabinet: 1,
    node: 0,
    passings: 200,
    subscribed: 80,
    takeRate: 0.4,
    monthsLit: 14,
    subscribedBefore: 70,
    campaign: null,
    ...over,
  });

  it('describes each area: corner, homes, share signed, months lit and the trend', () => {
    const { state } = litTown();
    const corner = cornerName(state.city, 0);
    const row = areaRow(state, area());
    expect(row).toMatchObject({ cabinet: 1, place: corner, trend: 10, trendText: `+10 in ${AREA_TREND_MONTHS} months` });
    expect(row.facts).toBe(`200 homes · ${formatPercent(0.4)} are customers · lit 14 months`);
    expect(areaRow(state, area({ subscribedBefore: null }))).toMatchObject({ trend: null, trendText: 'New' });
    expect(areaRow(state, area({ subscribedBefore: 80 }))).toMatchObject({ trend: 0, trendText: `No change in ${AREA_TREND_MONTHS} months` });
    expect(areaRow(state, area({ subscribedBefore: 83 }))).toMatchObject({ trend: -3, trendText: `-3 in ${AREA_TREND_MONTHS} months` });
    expect(areaRow(state, area({ monthsLit: 0 })).facts).toContain('lit this month');
  });
});

describe('the campaign button of an area', () => {
  const quote = (over: Partial<CampaignQuote> = {}): CampaignQuote => ({ ok: true, reasons: [], cabinet: 1 as CabinetId, cost: 1_240, unsignedUnits: 62, unawareUnits: 40, extraSignups: 8.6, splitterCost: 0, costPerCustomer: 144, valueGained: 3_000, pays: true, availableDay: null, ...over });
  const campaign = { cabinet: 1 as CabinetId, startDay: 100, endDay: 200, cooldownUntil: 300, outcome: 'hit' } as unknown as NonNullable<CustomerArea['campaign']>;

  it('names the price and what it brings before a press', () => {
    const offer = campaignOffer({ campaign: null }, quote(), 90, 'Mill Rd & 28th St');
    expect(offer).toMatchObject({ state: 'ready', value: '$1,240', cap: 'start campaign', brings: '+9', each: '$144', pays: true });
    expect(offer.text).toBe(`Start a campaign at Mill Rd & 28th St for $1,240: about 9 more customers in ${CUSTOMER_QUOTE_MONTHS} months, about $144 each. Pays for itself.`);
    expect(campaignOffer({ campaign: null }, quote({ pays: false }), 90, 'A')).toMatchObject({ pays: false, text: expect.stringContaining("Doesn't pay for itself.") });
    expect(campaignOffer({ campaign: null }, quote({ extraSignups: 0.2 }), 90, 'A')).toMatchObject({ state: 'ready', brings: '<1', each: null, pays: false, text: expect.stringContaining('hardly anyone') });
  });

  it('says when a running one ends, when the next may start, and keeps the price when it cannot be paid', () => {
    expect(campaignOffer({ campaign }, quote({ ok: false, availableDay: 300 }), 150, 'A')).toMatchObject({ state: 'running', cap: 'campaign ends', brings: null, each: null, done: 0.5, outcome: 'hit', text: expect.stringContaining("it's a hit!") });
    expect(campaignOffer({ campaign }, quote({ ok: false, availableDay: 300 }), 250, 'A')).toMatchObject({ state: 'resting', cap: 'next campaign', brings: null, outcome: null });
    expect(campaignOffer({ campaign: null }, quote({ ok: false, reasons: ['Not enough cash'] }), 90, 'A')).toMatchObject({ state: 'blocked', value: '$1,240', text: expect.stringMatching(/^Not enough cash\. /) });
    for (const day of [150, 250]) expect(campaignOffer({ campaign }, quote({ ok: false, availableDay: 300 }), day, 'A').value).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
  });

  it('follows the sim: a campaign bought through runCampaign shows as running with its rolled result', () => {
    const { state, cabinet } = litTown();
    const area = () => customerAreas(state).find((a) => a.cabinet === cabinet)!;
    const before = quoteCampaign(state, cabinet);
    expect(before.ok).toBe(true);
    expect(campaignOffer(area(), before, state.day, 'A')).toMatchObject({ state: 'ready', value: formatMoney(before.cost) });
    expect(applyCommand(state, { type: 'runCampaign', cabinet }).ok).toBe(true);
    const offer = campaignOffer(area(), quoteCampaign(state, cabinet), state.day, 'A');
    expect(offer.state).toBe('running');
    expect(Object.keys(OUTCOMES)).toContain(offer.outcome);
    expect(campaignLengthWords()).toBe(`about ${Math.round((CAMPAIGN_DAYS * 12) / 365)} months`);
  });

  it('uses no jargon', () => {
    const { state } = litTown();
    for (const a of customerAreas(state)) {
      const row = areaRow(state, a);
      const offer = campaignOffer(a, quoteCampaign(state, a.cabinet), state.day, row.place);
      for (const text of [row.facts, row.trendText, offer.text, offer.cap]) expect(text, text).not.toMatch(CUSTOMERS_JARGON);
    }
  });
});
