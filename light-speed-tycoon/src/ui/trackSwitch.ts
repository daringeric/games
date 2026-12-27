// The switch of those with day-to-day work (sim/tracks.ts): which job it is
// about, Auto (they do it and keep quiet about it) or Hands-on (the player does
// and they speak up), and what stays the player's either way. With what they
// did lately while they are on auto. Plain words, not the character's: it is a
// control.

import { trackOf } from '../sim/tracks';
import type { GameState, TeamDeed, TeamDeedKind, Track } from '../sim/types';
import { formatDate } from '../sim/calendar';
import { deedLine } from './belleWords';
import { CAST } from './cast';
import type { CastId } from './cast';
import { el } from './dom';
import { formatMoney, plural } from './format';

interface TrackWords {
  /** The job the switch is about, on top of it. */
  job: string;
  auto: string;
  hands: string;
  /** What is the player's on either track. */
  yours: string;
}

export const TRACK_WORDS: Readonly<Partial<Record<CastId, TrackWords>>> = {
  engineer: { job: 'Cabinet upgrades', auto: 'Juno upgrades full cabinets and connects dark ones.', hands: 'You upgrade each cabinet. Juno tells you when.', yours: 'where to build, the CO and the core internet' },
  care: { job: 'Picking ads', auto: 'Belle spends your budget on the ads that work.', hands: 'You split the budget. Belle suggests.', yours: 'the budget, support and area pushes' },
  crew: { job: 'Burying weak streets', auto: 'Gus buries the worst few each month.', hands: 'You pick the streets. Gus suggests.', yours: 'the big jobs' },
  accountant: { job: 'Retention offers', auto: 'When cable runs a deal, Penny offers your customers there a discount to stay.', hands: 'When cable runs a deal, you decide on the offer.', yours: 'all prices' },
};

const NAMES: Readonly<Record<Track, string>> = { auto: 'Auto', hands: 'Hands-on' };

/** Some are from when auto also built, priced and paid back: older saves have them. */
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
  cableDeal: (n) => `Offered ${plural(n, 'customer')} a discount to stay`,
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

/** What `who` did last, newest first. Belle's marketing has its own record. */
function latelyOf(state: GameState, who: CastId): string[] {
  const lines =
    who === 'care'
      ? state.marketing.log.slice(-LATELY).map((deed) => deedLine(state, deed)).map(({ when, text }) => `${when}: ${text}`)
      : state.team.log.filter((d) => d.who === who && d.town === state.town).slice(-LATELY).map(deedWords);
  return lines.reverse();
}

/** The switch for `who`, with what it means now. `set` runs when the player picks the other one. */
export function trackSwitchEl(state: GameState, who: CastId, set: (track: Track) => void): HTMLElement {
  const now = trackOf(state, who);
  const { name } = CAST[who];
  const words = TRACK_WORDS[who]!;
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
  const lately = now === 'auto' ? latelyOf(state, who) : null;
  return el('div', { class: 'track', attrs: { 'data-testid': 'track' } }, [
    el('b', { class: 'track-job', text: words.job }),
    el('div', { class: 'track-choices', attrs: { role: 'radiogroup', 'aria-label': `${words.job}: ${name} or you` } }, [choice('auto'), choice('hands')]),
    el('p', { class: 'track-words', text: words[now] }),
    el('p', { class: 'track-words track-yours' }, [el('b', { text: 'Always yours: ' }), `${words.yours}.`]),
    lately === null ? null : el('ul', { class: 'track-lately', attrs: { 'aria-label': `What ${name} did lately` } }, [el('li', {}, [el('b', { text: 'Done lately' })]), ...(lately.length > 0 ? lately : ['Nothing yet']).map((text) => el('li', { text }))]),
  ]);
}
