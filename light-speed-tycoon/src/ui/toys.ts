// The toy objects on the main buttons, in the same style as the cast.
// Objects, not faces: a face means somebody has something to say. Cut from
// docs/light-speed-tycoon/characters/buttons.webp by scripts/characters.py; the
// CO, the town and the crew's truck are the game's own 3D models, photographed by scripts/toy-button.mjs.

import bank from '../assets/buttons/bank.webp?url';
import bulb from '../assets/buttons/bulb.webp?url';
import co from '../assets/buttons/co.webp?url';
import customers from '../assets/buttons/customers.webp?url';
import megaphone from '../assets/buttons/megaphone.webp?url';
import tag from '../assets/buttons/tag.webp?url';
import town from '../assets/buttons/town.webp?url';
import trophy from '../assets/buttons/trophy.webp?url';
import truck from '../assets/buttons/truck.webp?url';
import { el } from './dom';

const TOYS = { bank, bulb, co, customers, megaphone, tag, town, trophy, truck } as const;
export type ToyId = keyof typeof TOYS;

/** A toy object. Decorative: the button or heading it sits in has the name. */
export function toy(id: ToyId, cls = ''): HTMLElement {
  return el('img', { class: `toy ${cls}`.trim(), attrs: { src: TOYS[id], alt: '', 'aria-hidden': 'true', draggable: 'false' } });
}
