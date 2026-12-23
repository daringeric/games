// What the panels opened from the map (the central office, a street's cable)
// share (the Bank borrows the scrolling): a "Details" toggle that scrolls into view, and a guard against the
// very tap that opened them.

import { el } from './dom';

/** Once `details` opens, bring it to the top of what scrolls: at the foot of a phone's panel it would open out of sight. */
export function revealWhenOpened(details: HTMLElement, scroller: HTMLElement): void {
  details.addEventListener('toggle', () => {
    if (!(details as HTMLDetailsElement).open) return;
    scroller.scrollTop += details.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 8;
  });
}

export function detailsEl(testid: string, children: Node[]): HTMLElement {
  return el('details', { class: 'panel-more', attrs: { 'data-testid': testid } }, [el('summary', { text: 'Details' }), ...children]);
}

/**
 * On a touch screen the tap that opens a panel ends in a click on whatever the
 * panel has just put under the finger: a tap on the central office could buy a
 * line card. Swallows clicks on `root` until a press begins on it (a keyboard's
 * click has no press, and passes). Call the result each time the panel opens.
 */
export function ignoreOpeningTap(root: HTMLElement): () => void {
  let pressed = true;
  root.addEventListener('pointerdown', () => (pressed = true), true);
  root.addEventListener(
    'click',
    (e) => {
      if (pressed || e.detail === 0) return;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  return () => (pressed = false);
}
