// The switch every character has (sim/tracks.ts): Auto, they manage their part
// of the business and keep quiet about it; Hands-on, the player does and they
// speak up. With what they did lately under it while they are on auto. Plain
// words, not the character's: it is a control.

import { trackOf } from '../sim/tracks';
import type { GameState, TeamDeed, TeamDeedKind, Track } from '../sim/types';
import { formatDate } from '../sim/calendar';
import { CAST } from './cast';
import type { CastId } from './cast';
import { el } from './dom';
import { formatMoney, plural } from './format';

/** What each of them does on auto. */
export const ON_AUTO: Readonly<Record<CastId, string>> = {
  engineer: 'Juno builds, upgrades and joins cabinets, and keeps some cash in the bank.',
  care: 'Belle keeps marketing within your budget and looks after support.',
  crew: 'Gus buries cable that costs too much to keep fixing.',
  accountant: 'Penny sets prices and answers cable deals.',
  banker: 'Sterling pays back loans from spare cash. He never borrows.',
  investor: 'Preston only talks when you ask.',
  rival: 'Rex only talks when you ask.',
};

const HANDS_ON: Readonly<Record<CastId, string>> = {
  engineer: 'You decide what to build. Juno suggests.',
  care: 'You run marketing and support. Belle suggests.',
  crew: 'You decide what to bury. Gus suggests.',
  accountant: 'You set the prices. Penny suggests.',
  banker: 'You decide about loans. Sterling suggests.',
  investor: 'Preston speaks up about offers.',
  rival: 'Rex speaks up about his plans.',
};

const NAMES: Readonly<Record<Track, string>> = { auto: 'Auto', hands: 'Hands-on' };

const DEEDS: Readonly<Record<TeamDeedKind, (count: number) => string>> = {
  build: (n) => `New area, ${plural(n, 'home')}`,
  finish: (n) => `More streets, ${plural(n, 'home')}`,
  join: () => 'Cabinet joined to the CO',
  splitter: () => 'Cabinet upgraded',
  card: () => 'Line card added',
  circuit: () => 'Internet circuit ordered',
  dropCircuit: () => 'Spare circuit given up',
  bury: (n) => `${plural(n, 'block')} to bury`,
  price: () => 'Price moved near the market',
  plan: () => 'Cheaper plan offered',
  cableDeal: () => 'Cable deal answered',
  repay: () => 'Loan paid down',
  support: () => 'Support level changed',
  referrals: () => 'Referral credits on',
  payoffs: () => 'Bundle payoffs on',
};

/** Deeds listed. */
const LATELY = 3;

export function deedWords(deed: TeamDeed): string {
  const what = DEEDS[deed.kind](deed.count);
  return `${formatDate(deed.day)}: ${what}${deed.cost > 0 ? `, ${formatMoney(deed.cost)}` : ''}`;
}

/** The switch for `who`, with what it means now. `set` runs when the player picks the other one. */
export function trackSwitchEl(state: GameState, who: CastId, set: (track: Track) => void): HTMLElement {
  const now = trackOf(state, who);
  const { name } = CAST[who];
  const choice = (track: Track) =>
    el('button', {
      class: 'track-choice',
      text: NAMES[track],
      attrs: { type: 'button', role: 'radio', 'aria-checked': String(track === now), tabindex: track === now ? '0' : '-1', 'data-track': track },
      on: {
        click: () => track !== now && set(track),
        keydown: (e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes((e as KeyboardEvent).key)) return;
          e.preventDefault();
          e.stopPropagation();
          set(now === 'auto' ? 'hands' : 'auto');
        },
      },
    });
  const lately = now === 'auto' ? state.team.log.filter((d) => d.who === who).slice(-LATELY).reverse() : [];
  return el('div', { class: 'track', attrs: { 'data-testid': 'track' } }, [
    el('div', { class: 'track-choices', attrs: { role: 'radiogroup', 'aria-label': `Who decides, you or ${name}` } }, [choice('auto'), choice('hands')]),
    el('p', { class: 'track-words', text: now === 'auto' ? ON_AUTO[who] : HANDS_ON[who] }),
    lately.length > 0 ? el('ul', { class: 'track-lately', attrs: { 'aria-label': `What ${name} did lately` } }, lately.map((deed) => el('li', { text: deedWords(deed) }))) : null,
  ]);
}
