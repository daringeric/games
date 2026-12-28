// What the six characters have to say (suggestions.ts), and how many of them
// there is room for (alertTray.ts): short words beside each face, a sentence
// or two behind it, a button that works, and nothing said twice.

import { describe, expect, it } from 'vitest';
import { snoozeAdvice } from '../sim/advisor';
import { bestPush, pushKey } from '../sim/autoMarketing';
import { INCUMBENT_PROMO_TAKE_RATE } from '../sim/balance';
import { ideaBudget } from './ideas';
import { raiseTerms } from '../sim/raising';
import type { RaiseTerms } from '../sim/raising';
import { buryPlan, reliabilityOf } from '../sim/reliability';
import { applyCommand, runDays } from '../sim/game';
import { areaTakeRates } from '../sim/incumbent';
import { addLivePlant, makeGridCity, makeTestState } from '../sim/testing/fixtures';
import type { CabinetId, GameState } from '../sim/types';
import { newsAt, wordsAt } from './alertTray';
import { CUSTOMERS_JARGON } from './customersPanel';
import type { CastId } from './cast';
import { alertsOf } from './events';
import { ALERT_SAYS, backing, SAY_ORDER, SAY_WORDS_MAX, statusOf, suggestionsOf } from './suggestions';
import type { Suggestion } from './suggestions';

/** A 6x6 town lit from the CO on day 100, with `share` of its parcels signed up. */
function litTown(share = 0): { state: GameState; cabinet: CabinetId } {
  const state = makeTestState(makeGridCity({ cols: 6, rows: 6, coAt: [3, 3] }));
  state.day = 100;
  const cabinet = addLivePlant(state, { splitters: 8 }) as CabinetId;
  state.finance.cash = 1_000_000;
  state.sales.accounts = state.city.parcels
    .filter((p) => (p.id * 37) % 100 < 100 * share)
    .map((p) => ({ parcel: p.id, cabinet, tierUnits: { fiber500: 0, fiber1g: p.units, fiber2g: 0 }, since: 0, locks: [] }));
  return { state, cabinet };
}

const says = (state: GameState, who: CastId): Suggestion | undefined => suggestionsOf(state).get(who);

function wellSaid(s: Suggestion): void {
  expect(s.text.length, s.text).toBeGreaterThan(0);
  expect(s.text.length, s.text).toBeLessThanOrEqual(SAY_WORDS_MAX);
  expect(s.detail.length, s.detail).toBeLessThanOrEqual(230);
  expect(s.detail).not.toMatch(/undefined|NaN|null/);
  expect(`${s.text} ${s.detail}`).not.toMatch(CUSTOMERS_JARGON);
  // The sentence adds something to the words above it.
  expect(s.detail.toLowerCase().startsWith(s.text.toLowerCase()), s.detail).toBe(false);
  expect(s.buttons.length).toBeGreaterThan(0);
  expect(s.buttons.length).toBeLessThanOrEqual(2);
}

describe('Preston', () => {
  it('says what he is waiting for in his own words, and when he cannot pay', () => {
    const { state } = litTown(0.2);
    const say = (why: RaiseTerms['why']) => backing(state, { ...raiseTerms(state), ok: false, why, town: state.town });
    expect(say('light')).toBe('I believe in you and will back your expansion to another town, just finish lighting 60% of this town first.');
    for (const why of ['customers', 'cashFlow', 'worth'] as const) expect(say(why)).toMatch(/^I believe in you and will back .+, just .+ first\.$/);
    expect(say('limit')).toBe('I may be in too deep. I can’t back any more right now.');
    // No promise he can't keep.
    for (const why of ['limit', 'noTown', 'openFirst'] as const) expect(say(why)).not.toMatch(/will back/);
    // Room beside the longest words before it.
    const before = 'I’ve got $12,750,000 riding on all 4 towns. Selling today makes me 13% a year. Happy returns! ';
    for (const why of ['light', 'customers', 'cashFlow', 'worth', 'limit', 'noTown', 'openFirst'] as const) {
      expect(say(why)).not.toMatch(/Preston|investor/);
      expect((before + say(why)).length, say(why)).toBeLessThanOrEqual(230);
    }
  });
});

describe('Belle', () => {
  it('says when marketing money has few homes left to win, and how to spend less', () => {
    const { state } = litTown(0.75);
    applyCommand(state, { type: 'setMarketing', perMonth: 5_000 });
    const said = says(state, 'care')!;
    expect(said).toMatchObject({ key: 'say:fewHomes', job: 'marketing', text: 'Full house. Dial back ads?' });
    expect(said.detail).toContain('$5,000 a month');
    const [less] = said.buttons;
    expect(less?.does.kind).toBe('commands');
    if (less?.does.kind !== 'commands') return;
    for (const command of less.does.commands) expect(applyCommand(state, command).ok).toBe(true);
    expect(state.sales.marketingPerMonth).toBeLessThan(5_000);
  });

  it('asks before an area push, only when she is to ask', () => {
    const { state, cabinet } = litTown();
    applyCommand(state, { type: 'setMarketing', perMonth: 2_000 });
    expect(bestPush(state)).not.toBeNull();
    applyCommand(state, { type: 'setMarketingOrders', pushes: 'ask' });
    const said = says(state, 'care')!;
    expect(said).toMatchObject({ key: pushKey(cabinet), text: 'Time to ring some doorbells!' });
    expect(said.buttons[0]?.does).toEqual({ kind: 'push', cabinet });
    applyCommand(state, { type: 'setMarketingOrders', pushes: 'off' });
    expect(says(state, 'care')?.key).not.toBe(pushKey(cabinet));
  });

  it('is quiet about it for a while after "Dismiss"', () => {
    const { state } = litTown(0.75);
    applyCommand(state, { type: 'setMarketing', perMonth: 5_000 });
    expect(says(state, 'care')?.key).toBe('say:fewHomes');
    expect(snoozeAdvice(state, 'say:fewHomes').ok).toBe(true);
    expect(says(state, 'care')?.key).not.toBe('say:fewHomes');
  });
});

describe('Gus', () => {
  /** The same town with its cable on poles, two years in. */
  function onPoles(): GameState {
    const { state } = litTown(1);
    state.day = 800;
    for (const span of state.network.spans) span.method = 'aerial';
    state.network.version++;
    return state;
  }

  it('says when burying the weakest cable soon pays for itself, and shows the plan', () => {
    const state = onPoles();
    const plan = buryPlan(state, reliabilityOf(state), ideaBudget(state.finance.cash, 0.5))!;
    expect(plan.years).toBeLessThanOrEqual(5);
    const said = says(state, 'crew')!;
    wellSaid(said);
    expect(said).toMatchObject({ key: 'say:bury', text: 'Bury our weakest cable?', buttons: [{ label: 'See the plan', does: { kind: 'go', action: { kind: 'openPanel', panel: 'construction' } } }] });
    expect(said.detail).toContain(`$${plan.cost.toLocaleString('en-US')}`);
    // It only claims breaks that happened.
    expect(said.detail).not.toContain('broke');
    state.weather.repairs = plan.streets.slice(0, 2).map((s) => ({ day: 700, segment: s.segment, cause: 'storm' as const, cost: 1_500 }));
    expect(says(state, 'crew')!.detail).toContain('It broke 2 times in two years.');
  });

  it('keeps quiet when the cash is needed, when all is buried, and after "Dismiss"', () => {
    const state = onPoles();
    state.finance.cash = 4_000;
    expect(says(state, 'crew')?.key).not.toBe('say:bury');
    state.finance.cash = 1_000_000;
    expect(says(state, 'crew')?.key).toBe('say:bury');
    snoozeAdvice(state, 'say:bury');
    expect(says(state, 'crew')?.key).not.toBe('say:bury');
    expect(says(litTown(1).state, 'crew')?.key).not.toBe('say:bury');
  });
});

describe('the others', () => {
  it('Rex grumbles about an area just before cable would answer there', () => {
    const { state } = litTown(0.75);
    while (areaTakeRates(state)[0]!.takeRate >= INCUMBENT_PROMO_TAKE_RATE) state.sales.accounts.pop();
    expect(says(state, 'rival')).toMatchObject({ key: 'say:cableNear', text: 'Hands off my coax, kid!' });
    expect(says(litTown(0.05).state, 'rival')).toBeUndefined();
  });

  it('Juno points at new homes on a street with no cable', () => {
    const { state } = litTown();
    const homesOn = (segment: number) => state.city.parcels.filter((p) => p.segment === segment);
    const [segment] = [...new Set(state.city.parcels.map((p) => p.segment))].sort((a, b) => homesOn(b).length - homesOn(a).length);
    state.network.spans = state.network.spans.filter((s) => s.segment !== segment);
    expect(says(state, 'engineer')?.key ?? '').not.toContain('newHomes');
    for (const p of homesOn(segment!)) {
      p.appearsDay = state.day + 30;
      p.units = 6;
    }
    expect(says(state, 'engineer')).toMatchObject({ key: 'say:newHomes', text: 'New homes are going up', buttons: [{ does: { kind: 'newHomes' } }] });
    // One notice for all of them: put off, no other street takes its place.
    for (const p of state.city.parcels) if (p.segment % 7 === 0) p.appearsDay = state.day + 40;
    expect(applyCommand(state, { type: 'snoozeAdvice', key: 'say:newHomes' }).ok).toBe(true);
    expect(says(state, 'engineer')?.key ?? '').not.toContain('newHomes');
  });

  it('say nothing once the game is over', () => {
    const { state } = litTown(0.75);
    state.gameOver = { day: state.day, reason: 'insolvent' } as unknown as GameState['gameOver'];
    expect(suggestionsOf(state).size).toBe(0);
  });
});

describe('every word of it', () => {
  it('is short, plain and comes with a button, through a year of a town', () => {
    const { state } = litTown(0.2);
    applyCommand(state, { type: 'setMarketing', perMonth: 2_000 });
    applyCommand(state, { type: 'setMarketingOrders', pushes: 'ask' });
    const heard = new Set<string>();
    for (let month = 0; month < 12; month++) {
      for (const s of suggestionsOf(state).values()) {
        wellSaid(s);
        expect(s.key).not.toBeNull();
        heard.add(s.who);
      }
      for (const who of SAY_ORDER) wellSaid(statusOf(state, who));
      runDays(state, 30);
    }
    expect(heard.size).toBeGreaterThanOrEqual(2);
  });

  it('has something for everyone on the first day', () => {
    const state = makeTestState(makeGridCity({ cols: 4, rows: 4, coAt: [2, 2] }));
    for (const who of SAY_ORDER) {
      const status = statusOf(state, who);
      wellSaid(status);
      expect(status).toMatchObject({ who, key: null });
    }
  });

  it('is not said twice: advice an alert covers is named by a key the advisor uses', () => {
    const { state, cabinet } = litTown(0.4);
    state.sales.fullCabinets = [cabinet];
    const keys = alertsOf(state).map((a) => a.key as string);
    expect(keys).toContain('cabinetFull');
    expect(`addSplitter:cabinet:${cabinet}`.startsWith(ALERT_SAYS.cabinetFull!)).toBe(true);
  });
});

describe('room for the faces', () => {
  it('has words for Juno and one with news, and fewer faces on a short phone', () => {
    expect([wordsAt(900, 900), wordsAt(1_100, 900), wordsAt(1_440, 900)]).toEqual([2, 2, 2]);
    // The tools and the report stand beside the row in a low window.
    expect([wordsAt(900, 640), wordsAt(1_280, 640), wordsAt(1_440, 700)]).toEqual([1, 2, 2]);
    expect([newsAt(844, 0), newsAt(844, 2), newsAt(640, 1), newsAt(390, 0)]).toEqual([1, 1, 0, 0]);
  });
});
