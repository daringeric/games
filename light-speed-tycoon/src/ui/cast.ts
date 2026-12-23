// The six people who speak for the game (docs/light-speed-tycoon/characters.md).
// Each has one job, so the face says what a message is about.
//
// The faces are simple drawings until the real art lands: drop files named
// after a character in src/assets/characters (engineer.png holds the friendly
// pose; engineer-alarmed.png and so on the others) and they take over by
// themselves. scripts/characters.py cuts them out of the generated sheets.

import { el } from './dom';

export type CastId = 'engineer' | 'accountant' | 'banker' | 'crew' | 'care' | 'rival';
/** The six poses of the art; the stand-in faces only change their mouth. */
export type Mood = 'friendly' | 'explaining' | 'delighted' | 'thinking' | 'worried' | 'alarmed';

export interface CastMember {
  id: CastId;
  name: string;
  job: string;
  /** The color behind the face and on the edge of what they say. */
  color: string;
}

export const CAST: Record<CastId, CastMember> = {
  engineer: { id: 'engineer', name: 'Juno', job: 'Engineer', color: '#F08C00' },
  accountant: { id: 'accountant', name: 'Penny', job: 'Accountant', color: '#0E7A6D' },
  banker: { id: 'banker', name: 'Sterling', job: 'Banker', color: '#6547DB' },
  crew: { id: 'crew', name: 'Gus', job: 'Crew chief', color: '#D9A514' },
  care: { id: 'care', name: 'Belle', job: 'Customer care', color: '#E8553A' },
  rival: { id: 'rival', name: 'Rex', job: 'The cable company', color: '#3B4148' },
};

const MOUTH: Record<Mood, string> = {
  friendly: 'M25 42c4 5 10 5 14 0',
  explaining: 'M27 42c3 3 7 3 10 0',
  delighted: 'M24 41c3 9 13 9 16 0z',
  thinking: 'M27 44h9',
  worried: 'M26 45c3-4 9-4 12 0',
  alarmed: 'M29 42a3 3.6 0 006 0 3 3.6 0 00-6 0z',
};
const OPEN: ReadonlySet<Mood> = new Set(['delighted', 'alarmed']);

interface Look {
  skin: string;
  /** Behind the head. */
  back?: string;
  /** Shoulders and clothes. */
  clothes: string;
  /** Hair, hat and glasses, over the face. */
  front: string;
}

const LOOKS: Record<CastId, Look> = {
  engineer: {
    skin: '#A86B43',
    back: '<path d="M14 34c-3 12 2 18 6 19h24c4-1 9-7 6-19z" fill="#2B1B17"/>',
    clothes: '<path d="M8 66c1-11 9-15 24-15s23 4 24 15z" fill="#F08C00"/><path d="M22 52l3 14M42 52l-3 14" stroke="#FFE28A" stroke-width="4"/>',
    front: '<path d="M13 27a19 17 0 0138 0z" fill="#FFFFFF"/><path d="M28 9h8v14h-8z" fill="#E3E7EA"/><rect x="9" y="25" width="46" height="4.6" rx="2.3" fill="#D5DADF"/>',
  },
  accountant: {
    skin: '#F1C8A4',
    back: '<path d="M13 24c-2-15 40-15 38 0l1 19c-6 6-34 6-40 0z" fill="#C3C9CF"/>',
    clothes: '<path d="M8 66c1-11 9-14 24-14s23 3 24 14z" fill="#0E7A6D"/><path d="M26 52l6 8 6-8" fill="#FFF8EA"/>',
    front: '<path d="M15 27c4-10 14-11 21-9 7 1 11 4 13 9-1-14-9-18-17-18s-17 5-17 18z" fill="#C3C9CF"/><g fill="none" stroke="#0E7A6D" stroke-width="2.6"><circle cx="24" cy="33" r="6.4"/><circle cx="40" cy="33" r="6.4"/><path d="M30.4 33h3.2"/></g>',
  },
  banker: {
    skin: '#8A5A3C',
    clothes: '<path d="M8 66c1-11 9-14 24-14s23 3 24 14z" fill="#6547DB"/><path d="M25 52l7 13 7-13" fill="#FFFFFF"/><path d="M32 57l-8-4v8zM32 57l8-4v8z" fill="#F6B93B"/><circle cx="32" cy="57" r="2" fill="#D9951A"/>',
    front: '<path d="M22 21c4-4 9-5 13-4" fill="none" stroke="#B07F5E" stroke-width="3"/><path d="M20 28l8-1M36 27l8 1" stroke="#F4F1EA" stroke-width="2.8"/><path d="M23 40.5c3-3 6-3 9-1 3-2 6-2 9 1-3 3.5-7 2.5-9 .5-2 2-6 3-9-.5z" fill="#F4F1EA"/>',
  },
  crew: {
    skin: '#DBA077',
    clothes: '<path d="M6 66c1-12 10-15 26-15s25 3 26 15z" fill="#E0A11B"/><path d="M20 52v14M44 52v14" stroke="#FFF8EA" stroke-width="5"/>',
    front: '<path d="M13 26a19 16 0 0138 0z" fill="#F2C230"/><rect x="9" y="24" width="46" height="5" rx="2.5" fill="#D9A514"/><path d="M18 37c0 14 7 17 14 17s14-3 14-17c-3 3-7 2-10 1h-8c-3 1-7 2-10-1z" fill="#C4622D"/>',
  },
  care: {
    skin: '#F2CBA6',
    back: '<path d="M13 26c0-20 38-20 38 0l-1 14c-2 4-6 5-8 3H22c-2 2-6 1-8-3z" fill="#F2817A"/>',
    clothes: '<path d="M8 66c1-11 9-14 24-14s23 3 24 14z" fill="#E8553A"/><path d="M32 63.5c-4-2.5-4.5-5-2.5-5.800 1.200-.4 2 .2 2.5 1 .5-.8 1.300-1.400 2.5-1 2 .8 1.500 3.300-2.5 5.800z" fill="#FFF8EA"/>',
    front: '<path d="M15 29c1-13 8-17 18-17s16 6 16 17c-3-5-6-8-9-9-2 3-6 5-11 5l2-4c-6 1-12 3-16 8z" fill="#F2817A"/><path d="M14 32a18 18 0 0136 0" fill="none" stroke="#23303A" stroke-width="3"/><rect x="10.5" y="30" width="6.5" height="11" rx="3" fill="#23303A"/><path d="M14 41c1 5 6 7 11 7" fill="none" stroke="#23303A" stroke-width="2.4"/>',
  },
  rival: {
    skin: '#EFD3BC',
    clothes: '<path d="M8 66c1-11 9-14 24-14s23 3 24 14z" fill="#3B4148"/><path d="M25 52l7 12 7-12" fill="#B6E334"/>',
    front: '<path d="M14 28c-2-14 7-19 18-19 12 0 20 5 18 19-3-6-9-9-14-10-8-1-17 2-22 10z" fill="#23262B"/><path d="M19 27l9 3M45 27l-9 3" stroke="#23262B" stroke-width="3"/><path d="M26 39c2-2 4-2 6 0 2-2 4-2 6 0" fill="none" stroke="#23262B" stroke-width="2.2"/>',
  },
};

function drawn(id: CastId, mood: Mood): string {
  const { skin, back = '', clothes, front } = LOOKS[id];
  const eyes = mood === 'alarmed' ? 3.4 : 2.6;
  const mouth = OPEN.has(mood) ? `fill="#6E2219"` : `fill="none" stroke="#3A2320" stroke-width="2.6"`;
  // A beard or a moustache leaves the mouth to the drawing's own shapes; the mouth goes over them.
  return `<svg viewBox="0 0 64 64" stroke-linecap="round" stroke-linejoin="round">${back}${clothes}<rect x="27" y="44" width="10" height="11" fill="${skin}"/><ellipse cx="32" cy="33" rx="16.5" ry="17.5" fill="${skin}"/>${front}<circle cx="25" cy="33" r="${eyes}" fill="#23303A"/><circle cx="39" cy="33" r="${eyes}" fill="#23303A"/><path d="${MOUTH[mood]}" ${mouth}/></svg>`;
}

/** The real art, when there is any: file name without its extension -> URL. */
const ART: ReadonlyMap<string, string> = new Map(
  Object.entries(import.meta.glob<string>('../assets/characters/*.{png,webp}', { eager: true, query: '?url', import: 'default' })).map(([path, url]) => [path.replace(/^.*\/|\.\w+$/g, ''), url]),
);

/** A character's face in a round badge. Decorative: whoever shows it names them in text or a label. */
export function faceEl(id: CastId, mood: Mood = 'friendly', cls = ''): HTMLElement {
  const art = ART.get(mood === 'friendly' ? id : `${id}-${mood}`) ?? ART.get(id);
  const attrs = { style: `--who:${CAST[id].color}`, 'aria-hidden': 'true', 'data-who': id };
  if (art) return el('span', { class: `face has-art ${cls}`.trim(), attrs }, [el('img', { attrs: { src: art, alt: '' } })]);
  return el('span', { class: `face ${cls}`.trim(), html: drawn(id, mood), attrs });
}
