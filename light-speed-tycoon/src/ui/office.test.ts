import { describe, expect, it } from 'vitest';
import { INTERNET_INCLUDED_MBPS, MAX_SPLITTERS_PER_CABINET, OLT_START_PON_PORTS, SPLIT_RATIO } from '../sim/balance';
import { usePerCustomer } from '../sim/internet';
import { addLivePlant, makeTestState } from '../sim/testing/fixtures';
import type { GameState } from '../sim/types';
import { internetStatus } from './internetSection';
import { cabinetLetter, cabinetOrder, cabinetRows, officeSays } from './office';
import type { CabinetNeed, CabinetRow } from './office';

const rowOf = (state: GameState, id: number, waiting = new Map<number, number>()) => cabinetRows(state, waiting).find((r) => r.id === id)!;

const row = (id: number, need: CabinetNeed, used = 0, capacity = 32): CabinetRow => ({
  id, node: id, name: `Corner ${id}`, used, capacity, splitters: 1, need, word: need, detail: '', tone: 'good',
});

describe('what the central office says of each cabinet', () => {
  it('knows room, a full one with who is waiting, and one with no more slots', () => {
    const state = makeTestState();
    const id = addLivePlant(state)!;
    const cabinet = state.network.cabinets.find((c) => c.id === id)!;
    expect(rowOf(state, id)).toMatchObject({ need: 'room', word: 'Has room', tone: 'good', used: 0, capacity: cabinet.splitters * SPLIT_RATIO });

    state.sales.fullCabinets = [id];
    expect(rowOf(state, id, new Map([[id, 12]]))).toMatchObject({ need: 'full', word: 'Full, ~12 waiting', tone: 'bad' });
    expect(rowOf(state, id)).toMatchObject({ need: 'full', word: 'Full' });

    cabinet.splitters = MAX_SPLITTERS_PER_CABINET;
    expect(rowOf(state, id)).toMatchObject({ need: 'maxed', word: 'Full, no more slots' });
  });

  it('counts down permits and crews, and names a cabinet with no cable back to the CO', () => {
    const state = makeTestState();
    const far = state.city.nodes.at(-1)!.id;
    expect(far).not.toBe(state.city.coNode);
    const id = addLivePlant(state, { segments: [], node: far })!;
    const cabinet = state.network.cabinets.find((c) => c.id === id)!;
    expect(rowOf(state, id)).toMatchObject({ need: 'unjoined', word: 'No cable to the CO', tone: 'warn' });
    Object.assign(cabinet, { stage: 'permitting', stageDaysLeft: 1 });
    expect(rowOf(state, id)).toMatchObject({ need: 'permit', word: 'Permit: 1 day' });
    Object.assign(cabinet, { stage: 'constructing', stageDaysLeft: 3 });
    expect(rowOf(state, id)).toMatchObject({ need: 'building', word: 'Building: 3 days' });
  });
});

describe('the order of the list', () => {
  it('puts what needs the player first, then the fullest', () => {
    const rows = [row(1, 'room', 4), row(2, 'permit'), row(3, 'full', 32), row(4, 'room', 20), row(5, 'filling', 30), row(6, 'down')];
    expect(cabinetOrder(rows)).toEqual([6, 3, 5, 4, 1, 2]);
  });

  it('stays put while it is on screen, so an upgraded row never moves from under the pointer', () => {
    const shown = cabinetOrder([row(1, 'room', 4), row(3, 'full', 32)]);
    expect(shown).toEqual([3, 1]);
    // The upgraded one has room now, a new one goes last, and a removed one goes.
    expect(cabinetOrder([row(1, 'full', 32), row(3, 'room', 32, 64), row(9, 'down')], shown)).toEqual([3, 1, 9]);
    expect(cabinetOrder([row(1, 'full', 32)], shown)).toEqual([1]);
  });

  it('letters them A to Z, then AA', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(cabinetLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA']);
  });
});

describe('the engineer’s line', () => {
  it('says the one thing to do: ports at the CO first, then the full cabinet by name', () => {
    const state = makeTestState();
    expect(officeSays(state, []).text).toMatch(/^No cabinets yet/);
    expect(officeSays(state, [row(1, 'room')])).toEqual({ mood: 'delighted', text: 'Every cabinet has room. Pure light work!' });
    expect(officeSays(state, [row(1, 'full'), row(2, 'room')]).text).toBe('Corner 1 is full. Upgrade it!');
    expect(officeSays(state, [row(1, 'full'), row(2, 'full')]).text).toBe('2 cabinets are full. Upgrade them!');
    expect(officeSays(state, [row(1, 'unjoined'), row(2, 'permit')]).text).toBe('Corner 1 is in the dark. Run fiber back to the CO.');
    addLivePlant(state, { splitters: OLT_START_PON_PORTS });
    expect(officeSays(state, [row(1, 'full')]).text).toMatch(/^The CO is out of ports/);
  });

  it('puts slow internet above everything, and a circuit that is nearly full above cabinets that are fine', () => {
    const full = [row(1, 'full')];
    const room = [row(1, 'room')];
    const slow = using(1.2);
    expect(officeSays(slow, full)).toEqual({ mood: 'worried', text: 'Evenings are slow. We need a bigger circuit!' });
    slow.internet.circuits = [{ id: 9, offer: 'gig1', liveDay: slow.day + 12 }];
    expect(officeSays(slow, full).text).toBe('Evenings are slow. More internet in 12 days.');
    const nearly = using(0.9);
    expect(officeSays(nearly, room).text).toBe('The internet is nearly full. Order a circuit now!');
    // On its way: nothing to do about it.
    nearly.internet.circuits = [{ id: 9, offer: 'gig1', liveDay: nearly.day + 12 }];
    expect(officeSays(nearly, room).mood).toBe('delighted');
  });
});

/** A town whose customers use `share` of the circuit that comes with the CO. */
function using(share: number): GameState {
  const state = makeTestState();
  addLivePlant(state);
  const units = Math.round((share * INTERNET_INCLUDED_MBPS) / usePerCustomer('fiber500', state.day));
  state.sales.accounts = [{ parcel: 0, tierUnits: { fiber500: units, fiber1g: 0, fiber2g: 0 }, locks: [] } as unknown as GameState['sales']['accounts'][number]];
  return state;
}

describe('how full the internet is', () => {
  it('says how much of the circuits the busiest hour uses, in a word, and what is on its way', () => {
    expect(internetStatus(using(0.5))).toEqual({ level: 'ok', tone: 'good', figure: '0.5 / 1 Gbps', percent: '50%', word: 'Has room', detail: '' });
    const nearly = using(0.9);
    expect(internetStatus(nearly)).toMatchObject({ level: 'nearly', tone: 'warn', word: 'Nearly full', detail: 'Order more now: it takes weeks to arrive.' });
    nearly.internet.circuits = [{ id: 1, offer: 'gig10', liveDay: nearly.day + 40 }, { id: 2, offer: 'gig1', liveDay: nearly.day + 1 }];
    expect(internetStatus(nearly).detail).toBe('More arrives in 1 day.');
    const slow = using(1.25);
    expect(internetStatus(slow)).toMatchObject({ level: 'slow', tone: 'bad', figure: '1.25 / 1 Gbps', percent: '125%', word: 'Too full: evenings are slow', detail: expect.stringContaining('Order more below') });
    slow.internet.circuits = [{ id: 1, offer: 'gig1', liveDay: slow.day }];
    expect(internetStatus(slow)).toMatchObject({ level: 'ok', figure: '1.25 / 2 Gbps' });
  });
});
