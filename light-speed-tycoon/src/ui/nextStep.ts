// "What do I do now?" for a new company: one card under the faces that names
// the next step in words, says how to do it, and moves on by itself as the
// player does it. The order is the network's own: cable from the CO, a
// cabinet on it, the clock running so both get built, homes that sign up,
// then more streets. "Show me how" opens the guide (guide.ts) at that step.
// main.ts also marks the button the step needs (glance.css [data-step]).
// nextStep is pure and unit-tested; the card only draws it.

import { getService } from '../sim/network';
import { subscriberUnits } from '../sim/sales';
import type { GameState } from '../sim/types';
import { faceEl } from './cast';
import { el, setText } from './dom';
import type { GuidePageId } from './guide';

export type StepId = 'cable' | 'cabinet' | 'play' | 'build' | 'join' | 'homes' | 'grow';

export interface NextStep {
  id: StepId;
  /** Its place in the five steps the card counts. */
  n: number;
  title: string;
  /** How, in a sentence or two. */
  how: string;
  /** The guide's page about it. */
  page: GuidePageId;
}

export const STEP_COUNT = 5;

/** With this many customers the company is on its feet: no more steps. */
export const STEPS_DONE_CUSTOMERS = 25;

/** How the player points: a finger taps, a mouse clicks; the tools are at the bottom of a phone. */
export interface Pointing {
  touch: boolean;
  narrow: boolean;
}

export function nextStep(state: GameState, paused: boolean, by: Pointing): NextStep | null {
  if (state.gameOver) return null;
  const { spans, cabinets } = state.network;
  const click = by.touch ? 'tap' : 'click';
  const where = by.narrow ? 'at the bottom' : 'on the left';
  const customers = subscriberUnits(state);
  if (customers >= STEPS_DONE_CUSTOMERS) return null;
  if (customers > 0) {
    return { id: 'grow', n: 5, title: 'Your first customers! Now build the next block', how: 'Juno knows which streets cost the least to reach.', page: 'grow' };
  }
  if (getService(state).passings > 0) {
    return {
      id: 'homes',
      n: 4,
      title: paused ? 'Homes can buy now: press 1x' : 'Homes can buy now',
      how: 'They sign up over the coming months, not all at once.',
      page: 'homes',
    };
  }
  if (spans.length === 0) {
    return { id: 'cable', n: 1, title: 'Run cable out from the CO', how: `Pick Aerial or Underground ${where}. Then ${click} the CO, and ${click} the corner where the cable should end.`, page: 'cable' };
  }
  if (cabinets.length === 0) {
    return { id: 'cabinet', n: 2, title: 'Put a cabinet on your cable', how: `Cable by itself doesn't light any homes. Pick Cabinet ${where}, then ${click} a corner your cable reaches.`, page: 'cabinet' };
  }
  const building = [...spans, ...cabinets].some((x) => x.stage !== 'live');
  if (building) {
    return paused
      ? { id: 'play', n: 3, title: 'Press 1x to start the clock', how: 'Nothing gets built while the game is paused.', page: 'play' }
      : { id: 'build', n: 3, title: 'Your crews are on it', how: 'The city gives a permit first, then a crew builds. Homes light up when the cable and the cabinet are both done.', page: 'play' };
  }
  return { id: 'join', n: 3, title: 'Join the cabinet to the CO', how: 'It is built, but dark: cable has to run from it all the way back to the CO.', page: 'cabinet' };
}

export interface NextStepDeps {
  /** "Show me how": the guide at this step. */
  guide(page: GuidePageId): void;
}

/** Set while the player has the steps put away. */
export const STEPS_KEY = 'lst:steps-closed';

function readClosed(): boolean {
  try {
    return window.localStorage.getItem(STEPS_KEY) !== null;
  } catch {
    return false;
  }
}

function storeClosed(closed: boolean): void {
  try {
    if (closed) window.localStorage.setItem(STEPS_KEY, '1');
    else window.localStorage.removeItem(STEPS_KEY);
  } catch {
    // Only for this visit, then.
  }
}

export class NextStepCard {
  readonly root: HTMLElement;
  private readonly count = el('span', { class: 'hint-count' });
  private readonly title = el('b', { class: 'hint-title' });
  private readonly how = el('span', { class: 'hint-how' });
  private step: NextStep | null = null;
  /** The player closed it: it stays closed, on later visits too, until a new game. */
  private closed = readClosed();

  constructor(deps: NextStepDeps) {
    this.root = el('aside', { class: 'hint-card pill-card', attrs: { 'aria-label': 'Next step', 'data-testid': 'next-step', hidden: '' } }, [
      faceEl('engineer', 'explaining', 'hint-face'),
      el('div', { class: 'hint-words', attrs: { role: 'status' } }, [this.count, this.title, this.how]),
      el('div', { class: 'hint-actions' }, [
        el('button', { class: 'btn hint-guide', text: 'Show me how', attrs: { type: 'button' }, on: { click: () => this.step && deps.guide(this.step.page) } }),
        el('button', { class: 'btn hint-close', text: 'Got it', attrs: { type: 'button', title: 'Hide these steps' }, on: { click: () => this.hide() } }),
      ]),
    ]);
  }

  /** The step on show, or null while there is none. */
  get current(): NextStep | null {
    return this.root.hidden ? null : this.step;
  }

  update(state: GameState, paused: boolean, by: Pointing): void {
    this.step = this.closed ? null : nextStep(state, paused, by);
    this.root.hidden = this.step === null;
    if (!this.step) return;
    if (this.root.dataset['step'] !== this.step.id) this.root.dataset['step'] = this.step.id;
    setText(this.count, `Step ${this.step.n} of ${STEP_COUNT}`);
    setText(this.title, this.step.title);
    setText(this.how, this.step.how);
  }

  hide(): void {
    this.closed = true;
    storeClosed(true);
    this.root.hidden = true;
  }

  /** A new game: from the first step again. */
  show(): void {
    this.closed = false;
    storeClosed(false);
  }
}
