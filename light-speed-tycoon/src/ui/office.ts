// What the central-office window says (officePanel.ts), worked out from the
// game: every cabinet with how full it is and what is wrong with it, the order
// they are listed in, and the engineer's one line. Pure: no DOM.

import { NEARLY_FULL_SHARE, waitingByCabinet } from '../sim/advisor';
import { MAX_SPLITTERS_PER_CABINET, SPLIT_RATIO } from '../sim/balance';
import { getFeed } from '../sim/feed';
import { getService, ponPortsUsed } from '../sim/network';
import { cabinetPortsUsed } from '../sim/sales';
import type { Cabinet, CabinetId, GameState, NodeId } from '../sim/types';
import type { Mood } from './cast';
import { formatNumber, plural } from './format';
import type { GlanceTone } from './glance';
import { internetStatus, nextCircuitDays } from './internetSection';
import { cornerLabel } from './tools';

export type CabinetNeed = 'down' | 'full' | 'maxed' | 'filling' | 'unjoined' | 'permit' | 'building' | 'room';

/** One cabinet as the window lists it. */
export interface CabinetRow {
  id: CabinetId;
  node: NodeId;
  /** Its corner: "Rowan Ave & 20th St". */
  name: string;
  used: number;
  capacity: number;
  splitters: number;
  need: CabinetNeed;
  /** How it is in a word or two, and in a sentence. */
  word: string;
  detail: string;
  tone: GlanceTone;
}

/** The order they are listed in: what needs the player first. */
const RANK: Record<CabinetNeed, number> = { down: 0, full: 1, filling: 2, unjoined: 3, maxed: 4, room: 5, building: 6, permit: 7 };

function needOf(state: GameState, c: Cabinet, used: number, capacity: number, waiting: number): CabinetNeed {
  if (c.stage === 'permitting') return 'permit';
  if (c.stage === 'constructing') return 'building';
  if (getFeed(state).dark.has(c.id)) return 'down';
  if (!getService(state).activeCabinets.has(c.id)) return 'unjoined';
  const full = used >= capacity || state.sales.fullCabinets.includes(c.id);
  if (full) return c.splitters >= MAX_SPLITTERS_PER_CABINET ? 'maxed' : 'full';
  return used >= NEARLY_FULL_SHARE * capacity && waiting > 0 && c.splitters < MAX_SPLITTERS_PER_CABINET ? 'filling' : 'room';
}

function wordsFor(need: CabinetNeed, c: Cabinet, waiting: number): Pick<CabinetRow, 'word' | 'detail' | 'tone'> {
  const homes = waiting > 0 ? `About ${plural(waiting, 'home')} waiting to sign up.` : '';
  switch (need) {
    case 'down':
      return { word: 'Down', tone: 'bad', detail: 'A cable to it is broken. Crews are on it.' };
    case 'full':
      return { word: waiting > 0 ? `Full, ~${formatNumber(waiting)} waiting` : 'Full', tone: 'bad', detail: `No room for new customers. ${homes}`.trim() };
    case 'maxed':
      return { word: 'Full, no more slots', tone: 'bad', detail: `It holds ${MAX_SPLITTERS_PER_CABINET} splitters at most: put another cabinet nearby. ${homes}`.trim() };
    case 'filling':
      return { word: 'Filling up', tone: 'warn', detail: homes };
    case 'unjoined':
      return { word: 'No cable to the CO', tone: 'warn', detail: 'It lights nothing until live cable joins it to the CO.' };
    case 'permit':
      return { word: `Permit: ${plural(c.stageDaysLeft, 'day')}`, tone: 'plain', detail: 'Waiting for the city’s permit.' };
    case 'building':
      return { word: `Building: ${plural(c.stageDaysLeft, 'day')}`, tone: 'plain', detail: 'Crews are putting it in.' };
    case 'room':
      return { word: 'Has room', tone: 'good', detail: '' };
  }
}

/** Every cabinet, in the network's order. `waiting`: advisor.waitingByCabinet, which costs more than the rest. */
export function cabinetRows(state: GameState, waiting: ReadonlyMap<CabinetId, number> = waitingByCabinet(state)): CabinetRow[] {
  const used = cabinetPortsUsed(state);
  return state.network.cabinets.map((c) => {
    const inUse = used.get(c.id) ?? 0;
    const capacity = c.splitters * SPLIT_RATIO;
    const homes = waiting.get(c.id) ?? 0;
    const need = needOf(state, c, inUse, capacity, homes);
    return { id: c.id, node: c.node, name: cornerLabel(state, c.node), used: inUse, capacity, splitters: c.splitters, need, ...wordsFor(need, c, homes) };
  });
}

/**
 * The ids in the order the window lists them: what needs the player first,
 * then the fullest. `shown`, the order already on screen, stays as it is, so
 * an upgraded cabinet never slides out from under the pointer; new cabinets go last.
 */
export function cabinetOrder(rows: readonly CabinetRow[], shown: readonly CabinetId[] = []): CabinetId[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const kept = shown.filter((id) => byId.has(id));
  const share = (r: CabinetRow) => (r.capacity > 0 ? r.used / r.capacity : 1);
  const fresh = rows
    .filter((r) => !kept.includes(r.id))
    .sort((a, b) => RANK[a.need] - RANK[b.need] || share(b) - share(a) || a.id - b.id)
    .map((r) => r.id);
  return [...kept, ...fresh];
}

/** A, B, C ... Z, AA, AB: a cabinet's letter in the window, on its row and on the plan alike. */
export function cabinetLetter(place: number): string {
  const last = String.fromCharCode(65 + (place % 26));
  return place < 26 ? last : cabinetLetter(Math.floor(place / 26) - 1) + last;
}

/** The engineer's line: the one thing to do here, or that all is well. */
export function officeSays(state: GameState, rows: readonly CabinetRow[]): { mood: Mood; text: string } {
  const of = (need: CabinetNeed) => rows.filter((r) => r.need === need);
  const one = (list: readonly CabinetRow[], single: (name: string) => string, many: (n: string) => string) => (list.length === 1 ? single(list[0]!.name) : many(formatNumber(list.length)));
  const full = of('full');
  const down = of('down');
  const filling = of('filling');
  const unjoined = of('unjoined');
  const maxed = of('maxed');
  const net = internetStatus(state);
  const coming = nextCircuitDays(state);
  if (rows.length === 0) return { mood: 'explaining', text: 'No cabinets yet. Drop one on your fiber to split some light.' };
  if (net.level === 'slow') return { mood: 'worried', text: coming === null ? 'Evenings are slow. We need a bigger circuit!' : `Evenings are slow. More internet in ${plural(coming, 'day')}.` };
  if (ponPortsUsed(state) >= state.network.olt.ponPorts) return { mood: 'worried', text: 'The CO is out of ports. Slot a line card to keep splitting light!' };
  if (full.length > 0) return { mood: 'worried', text: one(full, (n) => `${n} is full. Upgrade it!`, (n) => `${n} cabinets are full. Upgrade them!`) };
  if (net.level === 'nearly' && coming === null) return { mood: 'worried', text: 'The internet is nearly full. Order a circuit now!' };
  if (down.length > 0) return { mood: 'worried', text: one(down, (n) => `${n} is down. Crews are on it.`, (n) => `${n} cabinets are down. Crews are on it.`) };
  if (filling.length > 0) return { mood: 'thinking', text: one(filling, (n) => `${n} is filling up.`, (n) => `${n} cabinets are filling up.`) };
  if (unjoined.length > 0) return { mood: 'thinking', text: one(unjoined, (n) => `${n} is in the dark. Run fiber back to the CO.`, (n) => `${n} cabinets are in the dark. Run fiber back to the CO.`) };
  if (maxed.length > 0) return { mood: 'thinking', text: one(maxed, (n) => `${n} can’t grow. Put another cabinet nearby.`, (n) => `${n} cabinets can’t grow. Put more nearby.`) };
  return { mood: 'delighted', text: 'Every cabinet has room. Pure light work!' };
}
