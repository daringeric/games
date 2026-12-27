// "What do I do now?" for a new company: one card under the faces that names
// the next step in words, says how to do it, and moves on by itself as the
// player does it. The order is the network's own: cable from the CO, a
// cabinet on it, the clock running so both get built, homes that sign up,
// then more streets. "Show me how" opens the guide (guide.ts) at that step.
// main.ts also marks the button the step needs (glance.css [data-step]).
// nextStep is pure and unit-tested; the card only draws it.

import type { Hold } from './book';
import { getService } from '../sim/network';
import { subscriberUnits } from '../sim/sales';
import type { GameState } from '../sim/types';
import { faceEl } from './cast';
import type { Mood } from './cast';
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
  /** Juno's expression for this step. */
  mood: Mood;
}

export const STEP_COUNT = 5;

/** With this many customers the company is on its feet: no more steps. */
export const STEPS_DONE_CUSTOMERS = 25;

/** How the player points: a finger taps, a mouse clicks; the tools are at the bottom of a phone. */
export interface Pointing {
  touch: boolean;
  narrow: boolean;
  /** An open folding screen (book.ts): held sideways, its tools are on the left. */
  hold?: Hold | null;
}

export function nextStep(state: GameState, paused: boolean, by: Pointing): NextStep | null {
  if (state.gameOver) return null;
  const { spans, cabinets } = state.network;
  const click = by.touch ? 'tap' : 'click';
  const Click = by.touch ? 'Tap' : 'Click';
  const where = by.narrow && by.hold !== 'side' ? 'at the bottom' : 'on the left';
  const customers = subscriberUnits(state);
  if (customers >= STEPS_DONE_CUSTOMERS) return null;
  if (customers > 0) {
    return { id: 'grow', n: 5, mood: 'delighted', title: 'First customers! Ready for the next block?', how: `${Click} me. I’ve mapped the brightest streets for your budget.`, page: 'grow' };
  }
  if (getService(state).passings > 0) {
    return {
      id: 'homes',
      n: 4,
      mood: 'delighted',
      title: paused ? 'Homes can buy now: press 1x' : 'Homes can buy now',
      how: 'They sign up over the coming months, not all at once.',
      page: 'homes',
    };
  }
  if (spans.length === 0) {
    return { id: 'cable', n: 1, mood: 'explaining', title: 'Run cable out from the CO', how: `Pick Aerial or Underground ${where}. Then ${click} the CO, and ${click} the corner where the cable should end.`, page: 'cable' };
  }
  if (cabinets.length === 0) {
    return { id: 'cabinet', n: 2, mood: 'explaining', title: 'Put a cabinet on your cable', how: `Fiber alone stays dark. It needs a splitter! Pick Cabinet ${where}, then ${click} a corner your cable reaches.`, page: 'cabinet' };
  }
  const building = [...spans, ...cabinets].some((x) => x.stage !== 'live');
  if (building) {
    return paused
      ? { id: 'play', n: 3, mood: 'explaining', title: 'Press 1x to start the clock', how: 'Nothing gets built while the game is paused.', page: 'play' }
      : { id: 'build', n: 3, mood: 'friendly', title: 'Gus’s crews are on it', how: 'The city gives a permit first, then a crew builds. Homes light up once the cable and cabinet are both done.', page: 'play' };
  }
  return { id: 'join', n: 3, mood: 'thinking', title: 'Plug that cabinet into the CO', how: 'It’s standing in the dark. Run fiber back to the CO to shed some light.', page: 'cabinet' };
}

export interface NextStepDeps {
  /** "Show me how": the guide at this step. */
  guide(page: GuidePageId): void;
  /** Juno's build ideas: her face opens them at the step that says so. */
  ideas(): void;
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
  private readonly face = el('span', { class: 'hint-face' });
  private readonly count = el('span', { class: 'hint-count' });
  private readonly title = el('b', { class: 'hint-title' });
  private readonly how = el('span', { class: 'hint-how' });
  private step: NextStep | null = null;
  private mood: Mood | null = null;
  /** Her face is a button: the step asks for a click on her. */
  private asks = false;
  /** The player closed it: it stays closed, on later visits too, until a new game. */
  private closed = readClosed();

  constructor(private readonly deps: NextStepDeps) {
    this.root = el('aside', { class: 'hint-card pill-card', attrs: { 'aria-label': 'Next step', 'data-testid': 'next-step', hidden: '' } }, [
      this.face,
      el('div', { class: 'hint-words', attrs: { role: 'status' } }, [this.count, this.title, this.how]),
      el('div', { class: 'hint-actions' }, [
        el('button', { class: 'btn hint-guide', text: 'Show me how', attrs: { type: 'button' }, on: { click: () => this.step && deps.guide(this.step.page) } }),
        el('button', { class: 'btn hint-close', text: 'Hide steps', attrs: { type: 'button', title: 'Hide all the steps. How to play, in the menu, still has them' }, on: { click: () => this.hide() } }),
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
    const asks = this.step.id === 'grow';
    if (this.mood !== this.step.mood || this.asks !== asks) {
      this.mood = this.step.mood;
      this.asks = asks;
      const face = faceEl('engineer', this.mood);
      this.face.replaceChildren(
        asks ? el('button', { class: 'btn hint-ask', attrs: { type: 'button', 'aria-label': 'Juno’s build ideas', title: 'See where to build next' }, on: { click: () => this.deps.ideas() } }, [face]) : face,
      );
    }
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
