// What a character says when their face under the top bar is tapped
// (alertTray.ts): who it is, a sentence or two, a button that does it, and
// "Dismiss". It hangs from the face, over the map; the clock waits. A tap
// anywhere else, Esc or its cross puts it away. On a phone it takes the width
// and has everybody's face along the bottom, as the row there has no room.

import { book, foldAt, openMap } from './book';
import { CAST, faceEl } from './cast';
import type { CastId } from './cast';
import { el, icon } from './dom';
import { ICONS } from './icons';
import { screenH, screenW } from './screen';
import { SAY_ORDER } from './suggestions';
import type { Suggestion, SuggestionButton } from './suggestions';

export interface SayCardDeps {
  act(suggestion: Suggestion, button: SuggestionButton): void;
  later(suggestion: Suggestion): void;
  ask(who: CastId): void;
  /** Their switch between auto and hands-on, as it stands; null for those without one. */
  track(who: CastId): HTMLElement | null;
  /** What they have to decide right now, with its figures; null for nothing. */
  deals(who: CastId): HTMLElement | null;
}

/** Room kept at the window's edges, and between the face and the card, px. */
const EDGE = 12;
const GAP = 12;

export class SayCard {
  readonly root = el('section', { class: 'say-card', attrs: { role: 'dialog', 'data-testid': 'say-card', hidden: '', tabindex: '-1' } });
  /** What it says now, or null when it is away. */
  showing: Suggestion | null = null;
  private from: HTMLElement | null = null;

  constructor(private readonly deps: SayCardDeps) {
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (!this.showing || !(e.target instanceof Node)) return;
        if (!this.root.contains(e.target) && !(e.target instanceof Element && e.target.closest('.tray'))) this.close(false);
      },
      true,
    );
  }

  /** Say it, hanging from `from`. Showing the same matter again only redraws it. */
  show(suggestion: Suggestion, from: HTMLElement): void {
    const again = this.showing?.who === suggestion.who;
    this.showing = suggestion;
    this.from = from;
    const { name, job, color } = CAST[suggestion.who];
    const [first, ...others] = suggestion.buttons;
    const button = (b: SuggestionButton, cls: string) => el('button', { class: `btn ${cls}`, text: b.label, attrs: { type: 'button' }, on: { click: () => this.deps.act(suggestion, b) } });
    this.root.setAttribute('aria-label', `${name}, ${job.toLowerCase()}`);
    this.root.style.setProperty('--who', color);
    this.root.replaceChildren(
      el('div', { class: 'say-head' }, [
        faceEl(suggestion.who, suggestion.mood, 'face-big'),
        el('div', { class: 'say-words' }, [el('small', { text: `${name}, ${(suggestion.job ?? job).toLowerCase()}` }), el('h3', { text: suggestion.text })]),
        el('button', { class: 'btn icon-btn say-close', attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: () => this.close() } }, [icon(ICONS.close)]),
      ]),
      el('p', { class: 'say-detail', text: suggestion.detail }),
      el('div', { class: 'say-actions' }, [
        first ? button(first, 'primary') : null,
        ...others.map((b) => button(b, '')),
        suggestion.key === null ? null : el('button', { class: 'btn say-later', text: 'Dismiss', attrs: { type: 'button', title: 'Hide this for a few months' }, on: { click: () => this.deps.later(suggestion) } }),
      ]),
      ...[this.deps.deals(suggestion.who), this.deps.track(suggestion.who)].filter((part) => part !== null),
      el(
        'div',
        { class: 'say-others', attrs: { role: 'group', 'aria-label': 'Ask someone else' } },
        SAY_ORDER.filter((who) => who !== suggestion.who).map((who) => el('button', { class: 'say-other', attrs: { type: 'button', 'aria-label': `Ask ${CAST[who].name}, ${CAST[who].job.toLowerCase()}` }, on: { click: () => this.deps.ask(who) } }, [faceEl(who), el('small', { text: CAST[who].name })])),
      ),
    );
    this.root.hidden = false;
    this.place();
    if (!again) this.root.focus({ preventScroll: true });
  }

  /** Put it away (true if it was up). The face gets the focus back, unless the player is already elsewhere. */
  close(refocus = true): boolean {
    if (!this.showing) return false;
    const inside = this.root.contains(document.activeElement);
    this.showing = null;
    this.root.hidden = true;
    if (refocus && inside && this.from?.isConnected) this.from.focus({ preventScroll: true });
    return true;
  }

  /** Under its face, inside the window; phones place it in CSS. On an open folding screen over it, on its own side of the fold. */
  private place(): void {
    if (!this.from) return;
    const face = this.from.getBoundingClientRect();
    const { offsetWidth } = this.root;
    const free = book.hold && openMap();
    const fold = foldAt();
    const over = book.hold === 'side' && !book.page && face.left >= fold;
    const right = !free ? screenW() : book.hold === 'side' && !over ? fold : free.right;
    const left = Math.max(over ? fold + EDGE : EDGE, Math.min(face.left - 6, right - offsetWidth - EDGE));
    this.root.style.setProperty('--say-bottom', `${Math.round(screenH() - face.top + GAP)}px`);
    this.root.style.setProperty('--say-left', `${Math.round(left)}px`);
    this.root.style.setProperty('--say-top', `${Math.round(face.bottom + GAP)}px`);
    this.root.style.setProperty('--say-notch', `${Math.round(face.left + 23 - left)}px`);
  }
}
