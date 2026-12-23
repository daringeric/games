// Transient HTML overlays: toasts and the first-run hint card. (The floating
// quote/inspect card lives in floatingCard.ts with the map tools.)
//
// Owner: ui-economy workstream.

import type { Notice } from '../sim/types';
import { faceEl } from './cast';
import { el, icon } from './dom';
import type { News } from './events';
import { pic } from './glance';
import { ICONS } from './icons';

export const TOAST_MS = 3800;
/** Warnings and errors carry instructions ("add a splitter..."): give them time to be read. */
export const WARN_TOAST_MS = 6500;
/** Reading time per word for a long toast (about 250 words a minute) ... */
export const TOAST_MS_PER_WORD = 240;
/** ... up to this long; the Bank keeps the long debt notices to reread. */
export const TOAST_MAX_MS = 16_000;
const MAX_TOASTS = 3;

/**
 * How long a toast stays: long enough to read (TOAST_MS_PER_WORD a word, at
 * most TOAST_MAX_MS) and never less than its tone's minimum: TOAST_MS for good
 * news, WARN_TOAST_MS for warnings and errors (an error is no less urgent).
 */
export function toastDuration(message: string, tone: ToastTone): number {
  const words = message.split(/\s+/).filter((w) => w !== '').length;
  const min = tone === 'ok' ? TOAST_MS : WARN_TOAST_MS;
  return Math.max(min, Math.min(TOAST_MAX_MS, words * TOAST_MS_PER_WORD));
}

/** ok = good news, warn = needs attention, err = something failed or went badly wrong. */
export type ToastTone = 'ok' | 'warn' | 'err';

const TONE_ICON: Record<ToastTone, string> = { ok: ICONS.spark, warn: ICONS.warning, err: ICONS.close };

/** How a sim notice is toasted: milestones and resumed installs are good news, the end of the game is bad, the rest need attention. */
export function noticeTone(notice: Notice): ToastTone {
  switch (notice.kind) {
    case 'milestone':
    case 'installsResumed':
    case 'covenantCured':
    case 'loanPaidOff':
    case 'serviceRestored':
    case 'incumbentPromoEnded':
      return 'ok';
    case 'gameOver':
    case 'paymentMissed':
    case 'creditFrozen':
    case 'loansCalled':
      return 'err';
    case 'debtSwept':
    case 'accelerationWarning':
    case 'tierRetired':
    case 'priceStep':
    case 'incumbentPromo':
    case 'storm':
    case 'digIn':
      return 'warn';
    case 'insolvencyWarning':
    case 'installsPaused':
    case 'cabinetFull':
    case 'serviceLost':
    case 'oltFull':
    case 'rulesUpdated':
    case 'paymentDue':
    case 'covenantWarning':
    case 'covenantPenalty':
      return 'warn';
  }
}

/** A screen box in CSS px. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ToastLayoutInput {
  viewW: number;
  viewH: number;
  /** The stylesheet's bottom offset for the toasts at this screen size. */
  baseBottom: number;
  hudBottom: number;
  /** The monthly report panel and the toolbar, when shown. */
  panel: Box | null;
  toolbar: Box | null;
}

export interface ToastLayout {
  /** Centre x of the toast column, or null for the stylesheet's (mid-screen). */
  center: number | null;
  /** Narrower column than the stylesheet's, or null. */
  maxWidth: number | null;
  /** Bottom offset of the column (CSS px from the bottom of the screen). */
  bottom: number;
  /** Height the column may stack up to (under the HUD) before the oldest toasts are dropped. */
  maxHeight: number;
}

/** Widest toast column (matches .toasts max-width: min(520px, 100vw - 32px)). */
const TOAST_COLUMN_MAX = 520;
const TOAST_EDGE = 16;
/** A column beside the report panel narrower than this would wrap toasts too much: go above it instead. */
const TOAST_SIDE_MIN = 260;
const TOAST_GAP = 10;

/**
 * Where the toast column goes so it never covers the monthly report panel: at
 * the stylesheet's spot when that is clear; beside the panel when there is
 * room between it and a toolbar on the left (wide screens); otherwise above
 * whatever it would cover (the panel, a bottom toolbar), no higher than the HUD.
 */
export function toastLayout(input: ToastLayoutInput): ToastLayout {
  const { viewW, viewH, panel, toolbar } = input;
  const shown = (b: Box | null): b is Box => b !== null && b.right > b.left && b.bottom > b.top && b.top < viewH;
  const under = (b: Box, left: number, right: number) => b.left < right && b.right > left;
  let width = Math.min(TOAST_COLUMN_MAX, viewW - 2 * TOAST_EDGE);
  let center: number | null = null;
  let maxWidth: number | null = null;
  let left = (viewW - width) / 2;
  if (shown(panel) && under(panel, left, left + width)) {
    // A toolbar down the left side bounds the room beside the panel.
    const leftBar = shown(toolbar) && toolbar.right < viewW / 2 && toolbar.top < viewH / 2 ? toolbar.right + TOAST_GAP : TOAST_EDGE;
    const room = panel.left - TOAST_GAP - leftBar;
    if (room >= TOAST_SIDE_MIN) {
      width = Math.min(width, room);
      left = leftBar + (room - width) / 2;
      center = left + width / 2;
      maxWidth = width;
    }
  }
  let bottom = input.baseBottom;
  for (const box of [panel, toolbar]) {
    if (shown(box) && under(box, left, left + width)) bottom = Math.max(bottom, viewH - box.top + TOAST_GAP);
  }
  return { center, maxWidth, bottom, maxHeight: Math.max(0, viewH - bottom - input.hudBottom - TOAST_GAP) };
}

export class Toasts {
  readonly root = el('div', { class: 'toasts', attrs: { role: 'status', 'aria-live': 'polite' } });
  /** Height the column may stack up to before older toasts are dropped (see keepClear). */
  private room = Infinity;

  /** Move the column clear of the report panel and toolbar (call when either, the HUD or the screen changes size). */
  keepClear(view: Omit<ToastLayoutInput, 'baseBottom'>): void {
    const style = this.root.style;
    style.left = '';
    style.maxWidth = '';
    style.bottom = '';
    const baseBottom = Number.parseFloat(getComputedStyle(this.root).bottom) || 0;
    const layout = toastLayout({ ...view, baseBottom });
    if (layout.center !== null) style.left = `${Math.round(layout.center)}px`;
    if (layout.maxWidth !== null) style.maxWidth = `${Math.floor(layout.maxWidth)}px`;
    style.bottom = `${Math.round(layout.bottom)}px`;
    this.room = layout.maxHeight;
    this.trim();
  }

  /** Drop the oldest toasts while the stack is taller than its room (the newest always stays). */
  private trim(): void {
    while (this.root.childElementCount > 1 && this.root.offsetHeight > this.room) this.root.firstElementChild?.remove();
  }

  /**
   * Show a toast. `tone` is a ToastTone, or a boolean for ok (true) / err (false).
   * A toast with a `key` replaces the visible toast with the same key (e.g. one month report at a time).
   * With `news` it shows only that (a face, a picture, a few words); the
   * whole message is read out and opens with a tap, which also keeps it up.
   */
  show(message: string, tone: ToastTone | boolean, key?: string, news?: News): void {
    const t: ToastTone = tone === true ? 'ok' : tone === false ? 'err' : tone;
    const toast = news ? newsToast(message, t, news) : el('div', { class: `toast toast-${t}` }, [icon(TONE_ICON[t]), el('span', { text: message })]);
    if (key) {
      toast.dataset.key = key;
      for (const old of this.root.querySelectorAll<HTMLElement>('.toast')) if (old.dataset.key === key) old.remove();
    }
    this.root.append(toast);
    while (this.root.childElementCount > MAX_TOASTS) this.root.firstElementChild?.remove();
    this.trim();
    const leave = () => {
      // Opened to be read: leave it for a full read.
      if (toast.classList.contains('open')) {
        toast.classList.remove('open');
        window.setTimeout(leave, toastDuration(message, t));
        toast.classList.add('was-open');
        return;
      }
      toast.classList.add('leaving');
      window.setTimeout(() => toast.remove(), 250);
    };
    window.setTimeout(leave, toastDuration(news?.text ?? message, t));
  }
}

/** A pill with a face, a picture and a few words; the whole message opens under them with a tap. */
function newsToast(message: string, tone: ToastTone, news: News): HTMLElement {
  const toast = el('div', { class: `toast toast-${tone} toast-news` }, [
    news.who ? faceEl(news.who, news.mood) : null,
    pic(news.pic),
    el('b', { text: news.text, attrs: { 'aria-hidden': 'true' } }),
    el('span', { class: 'toast-full', text: message }),
  ]);
  if (message !== news.text) toast.addEventListener('click', () => toast.classList.toggle('open'));
  return toast;
}

/** The first tip: how a home gets its light, in four pictures. */
export class HintCard {
  readonly root: HTMLElement;

  constructor(text: string) {
    const close = el('button', {
      class: 'btn hint-close',
      attrs: { type: 'button', 'aria-label': 'Got it' },
      html: ICONS.check,
      on: { click: () => this.hide() },
    });
    const steps = (['co', 'ground', 'cabinet', 'houseCustomer'] as const).flatMap((id, i) => [...(i > 0 ? [pic('arrow', 'pic-small')] : []), pic(id, 'hint-pic')]);
    this.root = el('aside', { class: 'hint-card pill-card', attrs: { 'aria-label': 'Tip' } }, [
      el('div', { class: 'hint-steps', attrs: { title: text } }, steps),
      el('p', { class: 'visually-hidden', text }),
      close,
    ]);
  }

  hide(): void {
    this.root.hidden = true;
  }

  /** Round 4b: show it again (a first launch hides it behind the start screen until Start). */
  show(): void {
    this.root.hidden = false;
  }
}
