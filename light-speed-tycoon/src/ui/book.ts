// The big folding screen (an iPhone Duo held open, and screens its size): the
// map takes all of it, and a window opens on one half like the page of a book,
// with the map on the other half. Held sideways the page is on the right;
// upright it is the bottom half. The fold runs between the two, so nothing to
// read lies across it.
//
// Only the size of the window decides: Safari does not say yet whether a
// screen folds, or where. Its bars are along the top, and held sideways there
// may be a strip of tabs down the left, so the page is always at the right and
// bottom edges of the screen: the fold is half a screen in from there, not in
// the middle of the page. The rest of the interface asks `book`, and the stylesheet
// (book.css) goes by the data-book and data-book-page attributes on <html>.

import { screenH, screenW } from './screen';

/** How the open screen is held. */
export type Hold = 'side' | 'upright';

/** Everything that opens as a page: the eight windows of the top bar, the competition, the monthly report, Juno's plan and the planning table (draw). */
export type PageId = 'pricing' | 'customers' | 'marketing' | 'office' | 'crews' | 'milestones' | 'bank' | 'towns' | 'rivals' | 'report' | 'plan' | 'draw';

/**
 * How a window of this size is held, or null when it is not an open folding screen (a tablet held sideways is 1024 wide
 * or more). An iPhone Duo gives a page 951 by 543 to 669 sideways, and 84 less across beside the strip of tabs; upright
 * 669 by 825 to 951.
 */
export function holdAt(width: number, height: number): Hold | null {
  if (width > 800 && width <= 1000 && height > 500 && height <= 760) return 'side';
  if (width > 560 && width <= 720 && height > 780 && height <= 1000) return 'upright';
  return null;
}

/** Half of an open iPhone Duo, across the fold. */
const HALF_SCREEN = 951 / 2;

/** The size of the page past the fold, right or bottom, in a window this long across the fold. */
export function pageSize(length: number): number {
  return Math.round(Math.max(HALF_SCREEN, length / 2));
}

/** Where the fold runs now: from the left edge held sideways, from the top upright. */
export function foldAt(): number {
  const length = book.hold === 'upright' ? screenH() : screenW();
  return length - pageSize(length);
}

interface Page {
  id: PageId;
  close: () => void;
}

export class Book {
  hold: Hold | null = null;
  /** Called while everything is still where it was, before a page opens, closes or turns, or the screen changes. */
  before: () => void = () => {};
  private current: Page | null = null;
  private readonly listeners = new Set<() => void>();
  private width = 0;

  /** The page that is open, or null: always null on other screens, where windows open over the map. */
  get page(): PageId | null {
    return this.current?.id ?? null;
  }

  /** The screen has this size now. A window that only got lower while the player types has a keyboard over it: nothing was folded. */
  resize(width: number, height: number, typing = false): void {
    if (typing && this.hold !== null && width === this.width) return;
    this.width = width;
    const hold = holdAt(width, height);
    if (hold === this.hold) return;
    this.change(() => {
      // Windows that are open move themselves to a page, or back over the map (watch).
      if (hold === null) this.current = null;
      this.hold = hold;
    });
  }

  /** Open a page in place of the one there now, which closes. Does nothing on other screens. */
  turnTo(id: PageId, close: () => void): void {
    if (this.hold === null) return;
    const old = this.current;
    this.change(() => {
      this.current = { id, close };
    });
    if (old && old.id !== id) old.close();
  }

  /** This page has closed. */
  leave(id: PageId): void {
    if (this.current?.id !== id) return;
    this.change(() => {
      this.current = null;
    });
  }

  /** Close this page (the one open, when no id is given); false if it was not open. */
  close(id: PageId | null = this.page): boolean {
    const { current } = this;
    if (!current || current.id !== id) return false;
    current.close();
    this.leave(current.id);
    return true;
  }

  /** Hear about every change; the answer stops it. */
  watch(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private change(make: () => void): void {
    this.before();
    make();
    if (typeof document !== 'undefined') {
      const { dataset } = document.documentElement;
      if (this.hold) dataset['book'] = this.hold;
      else delete dataset['book'];
      if (this.page) dataset['bookPage'] = this.page;
      else delete dataset['bookPage'];
    }
    for (const listener of [...this.listeners]) listener();
  }
}

export const book = new Book();

/** The part of the map with nothing over it, in CSS pixels (only while the screen is a book). */
export function openMap(): { left: number; top: number; right: number; bottom: number } {
  const boxOf = (selector: string) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box && box.width > 0 && box.height > 0 ? box : null;
  };
  const width = screenW();
  const height = screenH();
  const doors = boxOf('.hud-actions');
  const faces = boxOf('.tray');
  const top = boxOf('.hud')?.bottom ?? 0;
  if (book.hold === 'side') {
    return { left: boxOf('.toolbar')?.right ?? 0, top, right: book.page ? foldAt() : (doors?.left ?? width), bottom: faces?.top ?? height };
  }
  return { left: 0, top, right: width, bottom: Math.min(book.page ? foldAt() : (doors?.top ?? height), faces?.top ?? height) };
}
