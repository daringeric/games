import { describe, expect, it } from 'vitest';
import { START_YEAR, TOWN_OPEN_COST } from '../sim/balance';
import { applyCommand, newGame } from '../sim/game';
import { postNotice } from '../sim/notices';
import { inTown, townName } from '../sim/region';
import { neighborCity } from '../sim/towns';
import type { GameState, MonthlyReport } from '../sim/types';
import { NEWS_WORDS, alertsOf, newsOf, noticeWords, standingAlert } from './events';
import { cppStatus, hudIdentity } from './hud';
import { GameSession } from './session';
import { openingRows, townCards, townsSay } from './townsPanel';

/** Closed months of this much operating cash flow each. */
function earning(state: GameState, flow: number): GameState {
  state.finance.reports = [1, 2, 3].map((month) => ({ year: START_YEAR, month, totals: { revenue: 40_000, overhead: flow - 40_000 }, net: flow, passings: 0, cashEnd: 0 }) as unknown as MonthlyReport);
  return state;
}

function two(): GameState {
  const state = earning(newGame(5), 9_000);
  state.finance.cash = 500_000;
  expect(applyCommand(state, { type: 'openTown', town: 1 }).ok).toBe(true);
  return state;
}

describe('the Towns window', () => {
  it('shows the town being run, then the neighbors with their homes, small to big', () => {
    const state = newGame(5);
    const cards = townCards(state);
    expect(cards.map((c) => [c.id, c.open, c.here])).toEqual([[0, true, true], [1, false, false], [2, false, false], [3, false, false]]);
    expect(cards[0]).toMatchObject({ name: state.city.name, homes: '0% lit', customers: '0 customers', flow: null, trouble: null });
    expect(cards[1]).toMatchObject({ name: neighborCity(state, 1).name, ok: false, customers: null });
    expect(cards[1]!.homes).toMatch(/^About [\d,]+(00|50) homes$/);
  });

  it('says what the next town takes, and Juno says which part is missing', () => {
    const state = newGame(5);
    state.finance.cash = 40_000;
    expect(openingRows(state).map((r) => [r.id, r.ok, r.figure])).toEqual([['cashFlow', false, '$0/mo'], ['cost', false, '$40,000']]);
    expect(townsSay(state).text).toBe('Stay grounded here first, then we dig into new towns.');
    earning(state, 9_000);
    // The bank would pay for it, until it stops lending.
    expect(openingRows(state)[1]).toMatchObject({ ok: true, figure: '$40,000', note: 'With a bank loan', share: 1 });
    expect(townCards(state).slice(1).every((c) => c.ok)).toBe(true);
    state.debt.covenant.stage = 'frozen';
    expect(openingRows(state).map((r) => r.ok)).toEqual([true, false]);
    expect(townsSay(state).text).toBe('Save up cash, then we break ground next door.');
    state.debt.covenant.stage = 'compliant';
    state.finance.cash = TOWN_OPEN_COST;
    expect(openingRows(state)[1]!.note).toBe('With your cash or a bank loan');
    expect(openingRows(state).map((r) => [r.ok, r.share])).toEqual([[true, 1], [true, 1]]);
    expect(townsSay(state).text).toBe('Maps are rolled. Let’s light a second town!');
    expect(townCards(state).slice(1).every((c) => c.ok)).toBe(true);
  });

  it('points out the other town that needs somebody', () => {
    const state = two();
    inTown(state, 0, () => state.sales.fullCabinets.push(7, 9));
    expect(townCards(state)[0]).toMatchObject({ here: false, trouble: '2 full cabinets' });
    expect(townsSay(state)).toEqual({ mood: 'worried', text: `${townName(state, 0)} needs you.` });
  });
});

describe('a town out of view', () => {
  it('has a face under the top bar when something is wrong there', () => {
    const state = two();
    expect(alertsOf(state)).toEqual([]);
    inTown(state, 0, () => state.sales.fullCabinets.push(7));
    const [alert] = alertsOf(state);
    expect(alert).toMatchObject({ key: 'elsewhere', count: 1, text: `${townName(state, 0)} needs you`, detail: `${townName(state, 0)}: 1 full cabinet.`, go: [{ kind: 'openPanel', panel: 'towns' }] });
    expect(alert!.text.split(/\s+/).length).toBeLessThanOrEqual(NEWS_WORDS);
    // Seen from there it is a full cabinet like any other.
    applyCommand(state, { type: 'viewTown', town: 0 });
    expect(alertsOf(state).map((a) => a.key)).toEqual(['cabinetFull']);
  });

  it('is named in its news, which is read there', () => {
    const state = two();
    const notice = inTown(state, 0, () => {
      state.sales.incumbentPromos.push({ cabinet: 4, startDay: 0, endDay: 40, price: 45, quietUntil: 90, triggerTakePct: 35, answered: false, answeredWithPromo: false });
      return postNotice(state, 'incumbentPromo', 'The cable company cut its price.', { cabinet: 4 });
    });
    expect(noticeWords(notice, state)).toBe(`${townName(state, 0)}: The cable company cut its price.`);
    expect(newsOf(notice, state).text).toBe('Cable deal: $45/mo');
    expect(state.town).toBe(1);
    const full = inTown(state, 0, () => postNotice(state, 'cabinetFull', 'Full.'));
    expect([standingAlert(notice, state), standingAlert(full, state)]).toEqual([undefined, 'elsewhere']);
    const here = postNotice(state, 'cabinetFull', 'Full.');
    expect([noticeWords(here, state), standingAlert(here, state)]).toEqual(['Full.', 'cabinetFull']);
  });

  it('keeps its homes in the cost per home', () => {
    const state = two();
    state.finance.capex.osp = 100_000;
    expect(cppStatus(state)).toBeNull();
    expect(hudIdentity(state)).toMatchObject({ town: townName(state, 1), tip: expect.stringContaining('cash is for all 2 towns') });
  });
});

describe('going to another town', () => {
  it('tells the page once, without stopping the clock', () => {
    const state = two();
    const session = new GameSession(state);
    let changed = 0;
    session.onTownChanged(() => changed++);
    session.setSpeed(2);
    session.dispatch({ type: 'viewTown', town: 1 });
    expect(changed).toBe(0);
    session.dispatch({ type: 'viewTown', town: 0 });
    expect(changed).toBe(1);
    session.dispatch({ type: 'viewTown', town: 9 });
    session.dispatch({ type: 'openTown', town: 2 });
    expect(changed).toBe(2);
    expect(session.speed).toBe(2);
  });
});
