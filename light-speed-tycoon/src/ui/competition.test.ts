// The Competition window's words and figures (competition.ts), the companies'
// names and shares (providers.ts), and what Rex and Belle say about rivals
// (suggestions.ts).

import { describe, expect, it } from 'vitest';
import { snoozeAdvice } from '../sim/advisor';
import { BUNDLE_PAYOFF_COST, BUNDLE_START_MONTH, CABLE_UPGRADES, INCUMBENT_PRICE, SATELLITE_PRICE, WIRELESS_PRICE } from '../sim/balance';
import { dateOf } from '../sim/calendar';
import { AWARENESS_PPM, quotePayoffs } from '../sim/customers';
import { applyCommand } from '../sim/game';
import { getService } from '../sim/network';
import { arrivalMonth, cableDownAt, cablePrice, homesByProvider, rivalDay, rivalEvents } from '../sim/rivals';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import type { CabinetId, GameState } from '../sim/types';
import { answerRows, bundlesSold, newsRows, offerRows, payoffLook, rexSays } from './competition';
import { CUSTOMERS_JARGON, switchRows } from './customersPanel';
import { whyNotSwitched } from '../sim/customers';
import { providerRows } from './providers';
import { statusOf, suggestionsOf } from './suggestions';

/** A 6x6 town, lit `litAgo` months before the rivals' month `month`, with `share` of its parcels yours. */
function town(month: number, share = 0, litAgo = 0): { state: GameState; cabinet: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 6, rows: 6, coAt: [3, 3] }));
  state.day = rivalDay(state, month);
  const cabinet = addLivePlant(state, { splitters: 8 }) as CabinetId;
  state.finance.cash = 1_000_000;
  const litDay = rivalDay(state, month - litAgo);
  state.customers.streets = [...getService(state).litSegments].sort((a, b) => a - b).map((segment) => ({ segment, litDay, awareness: AWARENESS_PPM, organic: AWARENESS_PPM }));
  state.sales.accounts = state.city.parcels
    .filter((p) => (p.id * 37) % 100 < 100 * share)
    .map((p) => ({ parcel: p.id, cabinet, tierUnits: { fiber500: 0, fiber1g: p.units, fiber2g: 0 }, since: 0, locks: [] }));
  return { state, cabinet };
}

describe('what each company sells', () => {
  it('is you and cable on day one, and every home is counted once', () => {
    const { state } = town(0, 0.3);
    const rows = offerRows(state);
    expect(rows.map((r) => r.id)).toEqual(['you', 'cable']);
    expect(rows[1]).toMatchObject({ price: INCUMBENT_PRICE, downMbps: 300, upMbps: 20 });
    expect(rows[1]!.note).not.toContain('bundle');
    expect(rows.reduce((n, r) => n + r.homes, 0)).toBe(homesByProvider(state).total);
  });

  it('follows the years: cable dearer, faster and with bundles, wireless and satellite in town', () => {
    const { state } = town(110);
    const [, cable, wireless, satellite] = offerRows(state);
    expect(cable!.price).toBe(cablePrice(state));
    expect(cable!.price).toBeGreaterThan(INCUMBENT_PRICE);
    expect(cable!.downMbps).toBe(CABLE_UPGRADES.at(-1)!.downMbps);
    expect(cable!.note).toContain('2-year bundles');
    expect(wireless).toMatchObject({ id: 'wireless', price: WIRELESS_PRICE });
    expect(satellite).toMatchObject({ id: 'satellite', price: SATELLITE_PRICE });
  });

  it('shows your cheapest plan on sale, and none when you sell nothing', () => {
    const { state } = town(0);
    const tier = state.sales.pricing.tiers[0]!;
    tier.price = 41;
    expect(offerRows(state)[0]).toMatchObject({ price: 41, from: true });
    for (const t of state.sales.pricing.tiers) t.offered = false;
    expect(offerRows(state)[0]!.price).toBeNull();
  });
});

describe('providerRows', () => {
  it('leaves out newcomers without a home, never you or cable', () => {
    expect(providerRows({ yours: 0, cable: 0, wireless: 0, satellite: 0, total: 0 }).map((r) => r.id)).toEqual(['you', 'cable']);
    expect(providerRows({ yours: 1, cable: 2, wireless: 1, satellite: 0, total: 4 }).map((r) => [r.id, r.share])).toEqual([['you', 0.25], ['cable', 0.5], ['wireless', 0.25]]);
  });
});

describe('word around town', () => {
  it('tells the future as a rumor: a year, never a price, a speed or a day', () => {
    const { state } = town(0);
    const rows = newsRows(state);
    expect(rows.length).toBe(2);
    for (const row of rows) {
      expect(row.rumor).toBe(true);
      expect(`${row.text} ${row.when}`).not.toMatch(/\$|Mbps|20\d\d/);
    }
  });

  it('keeps the latest two things that happened, with their year', () => {
    const { state } = town(70);
    const done = newsRows(state).filter((r) => !r.rumor);
    expect(done).toHaveLength(2);
    const events = rivalEvents(state).filter((e) => e.day <= state.day).slice(-2);
    expect(done.map((r) => r.when)).toEqual(events.map((e) => String(dateOf(e.day).year)));
  });

  it('claims nothing from before an older save was opened', () => {
    const { state } = town(0);
    state.day = 4000;
    state.rivals.since = 4000;
    expect(newsRows(state).every((r) => r.rumor)).toBe(true);
  });
});

describe('paying off bundles', () => {
  it('has nothing to do before cable sells them, and counts the homes tied after', () => {
    const early = town(BUNDLE_START_MONTH - 1).state;
    expect(bundlesSold(early)).toBe(false);
    const { state } = town(40);
    expect(bundlesSold(state)).toBe(true);
    const look = payoffLook(state, quotePayoffs(state));
    expect(look.on).toBe(false);
    expect(look.tied).toBeGreaterThan(0);
    expect(look.text).toContain(`${look.tied} homes on your streets are tied to a cable bundle.`);
    const row = switchRows(state, whyNotSwitched(state)).find((r) => r.key === 'tied')!;
    expect(row).toMatchObject({ count: look.tied, links: [{ kind: 'competition', label: 'Competition' }] });
  });

  it('leaves the reason out while nobody is tied', () => {
    const { state } = town(0);
    expect(switchRows(state, whyNotSwitched(state)).map((r) => r.key)).not.toContain('tied');
  });
});

it('every answer names what you ask now and leads to its own window', () => {
  const { state } = town(80);
  const rows = answerRows(state);
  expect(rows.map((r) => r.id)).toEqual(['price', 'support', 'build']);
  expect(rows[0]!.text).toContain(`Wireless asks $${WIRELESS_PRICE}.`);
});

it('Rex gloats, then worries as homes leave', () => {
  expect(rexSays(town(0).state).mood).toBe('delighted');
  expect(rexSays(town(0, 0.8).state).mood).toBe('alarmed');
});

describe('Rex and Belle on rivals', () => {
  const wellSaid = (s: { text: string; detail: string; buttons: unknown[] }) => {
    expect(s.text.length, s.text).toBeLessThanOrEqual(30);
    expect(s.detail.length, s.detail).toBeLessThanOrEqual(230);
    expect(`${s.text} ${s.detail}`).not.toMatch(/undefined|NaN|null/);
    expect(`${s.text} ${s.detail}`).not.toMatch(CUSTOMERS_JARGON);
    expect(s.buttons.length).toBeGreaterThan(0);
    expect(s.buttons.length).toBeLessThanOrEqual(2);
  };

  it('Rex hints before cable does something and boasts after, until "Not now"', () => {
    const before = town(BUNDLE_START_MONTH - 2).state;
    const hint = suggestionsOf(before).get('rival')!;
    wellSaid(hint);
    expect(hint).toMatchObject({ text: 'Wait for my fine print, kid', mood: 'friendly' });
    const after = town(BUNDLE_START_MONTH).state;
    const boast = suggestionsOf(after).get('rival')!;
    wellSaid(boast);
    expect(boast.text).toBe('Locked in: 2-year bundles!');
    expect(boast.buttons[0]?.does).toEqual({ kind: 'go', action: { kind: 'openPanel', panel: 'competition' } });
    expect(snoozeAdvice(after, boast.key!).ok).toBe(true);
    expect(suggestionsOf(after).get('rival')?.key).not.toBe(boast.key);
    for (const { month } of CABLE_UPGRADES) {
      const said = suggestionsOf(town(month).state).get('rival')!;
      wellSaid(said);
      expect(said.text).toBe('Copper just got faster!');
    }
  });

  it('Belle hears of a newcomer first, and tells what they ask once they are here', () => {
    const month = arrivalMonth(town(0).state, 'wireless');
    const rumor = suggestionsOf(town(month - 2).state).get('care')!;
    wellSaid(rumor);
    expect(rumor.text).toBe('Wireless may come to town');
    expect(rumor.detail).not.toContain('$');
    const here = suggestionsOf(town(month).state).get('care')!;
    wellSaid(here);
    expect(here).toMatchObject({ text: 'Wireless came to town', mood: 'worried' });
    expect(here.detail).toContain(`$${WIRELESS_PRICE} a month`);
    const sky = suggestionsOf(town(arrivalMonth(town(0).state, 'satellite')).state).get('care')!;
    wellSaid(sky);
    expect(sky.text).toBe('Satellite came to town');
  });

  it('Belle offers to pay off bundles only while that brings in more than it costs', () => {
    const { state } = town(50, 0, 1);
    state.day += 60;
    const quote = quotePayoffs(state);
    const said = suggestionsOf(state).get('care');
    if (quote.netValue > 0) {
      wellSaid(said!);
      expect(said).toMatchObject({ key: 'say:payoffs', text: 'Pay off their bundles?' });
      expect(said!.detail).toContain(`$${BUNDLE_PAYOFF_COST} each`);
      const [pay] = said!.buttons;
      if (pay?.does.kind !== 'commands') throw new Error('expected a command');
      for (const command of pay.does.commands) expect(applyCommand(state, command).ok).toBe(true);
      expect(state.customers.payoffs).toBe(true);
    }
    expect(suggestionsOf(state).get('care')?.key).not.toBe('say:payoffs');
  });

  it('Belle calls a push while cable is down there, when she is to ask', () => {
    // A quiet month for the newcomers, in the first town where cable is down in it.
    const { state, cabinet } = town(24, 0, 6);
    while (!cableDownAt(state, cabinet)) state.seed++;
    applyCommand(state, { type: 'setMarketingOrders', pushes: 'ask' });
    const said = suggestionsOf(state).get('care')!;
    wellSaid(said);
    expect(said.text).toBe('Cable’s out. Ring their bells!');
    expect(said.buttons[0]?.does).toEqual({ kind: 'push', cabinet });
  });

  it('Rex always knows how much of the town still pays him', () => {
    const { state } = town(60, 0.4);
    const said = statusOf(state, 'rival');
    expect(said.text).toBe(`${homesByProvider(state).cable} homes still on coax`);
    expect(said.detail).toContain(`$${cablePrice(state)} a month`);
  });
});
