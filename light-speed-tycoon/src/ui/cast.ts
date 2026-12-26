// The seven people who speak for the game (docs/light-speed-tycoon/characters.md,
// voice & copywriting guide in docs/light-speed-tycoon/voices.md).
// Each has one job, so the face says what a message is about.
// The art comes from the sheets in docs/light-speed-tycoon/characters, cut out by
// scripts/characters.py.

import { el } from './dom';

export type CastId = 'engineer' | 'accountant' | 'banker' | 'crew' | 'care' | 'investor' | 'rival';
/** The six poses of the art. */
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
  investor: { id: 'investor', name: 'Preston', job: 'Investor', color: '#24549C' },
  rival: { id: 'rival', name: 'Rex', job: 'The cable company', color: '#3B4148' },
};

export const MOODS: readonly Mood[] = ['friendly', 'explaining', 'delighted', 'thinking', 'worried', 'alarmed'];

/** The art, cut by scripts/characters.py: "engineer-worried" -> URL. */
export const ART: ReadonlyMap<string, string> = new Map(
  Object.entries(import.meta.glob<string>('../assets/characters/*.webp', { eager: true, query: '?url', import: 'default' })).map(([path, url]) => [path.replace(/^.*\/|\.\w+$/g, ''), url]),
);

/** A character standing in front of a round badge. Decorative: whoever shows it names them in text or a label. */
export function faceEl(id: CastId, mood: Mood = 'friendly', cls = ''): HTMLElement {
  return el('span', { class: `face ${cls}`.trim(), attrs: { style: `--who:${CAST[id].color}`, 'aria-hidden': 'true', 'data-who': id, 'data-mood': mood } }, [
    el('img', { attrs: { src: ART.get(`${id}-${mood}`) ?? '', alt: '', decoding: 'async', draggable: 'false' } }),
  ]);
}

/** Fetch every pose while nothing else is going on, so a face is there the moment it has something to say. */
export function preloadCast(): void {
  const load = () => {
    for (const url of ART.values()) new Image().src = url;
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(load, { timeout: 8000 });
  else setTimeout(load, 3000);
}
