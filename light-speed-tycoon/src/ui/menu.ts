// Game menu: new game, save/load to browser storage, export/import JSON files,
// the latest month-end briefing (round 4) and the rate card, under the game's
// logo. The logo heads the card, outside the role="menu" list: it is not an
// item, never takes focus, and the arrow keys move through the items alone.
//
// Each item is a picture and a word or two; what it does is its tooltip (and
// read out).
//
// Owner: ui-economy workstream.

import './menu.css';
import { el } from './dom';
import { pic } from './glance';
import { logoImage } from './logo';

/** The width the menu's logo is drawn at (style.css .menu-logo: its height times the logo's aspect ratio). */
const LOGO_SIZES = '(max-height: 500px) 76px, 98px';

/** Pictures only the menu needs, in the flat style of pictures.ts. */
const picture = (body: string) => `<svg viewBox="0 0 32 32" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const TRAY = '<path d="M5 18v6.4a3 3 0 003 3h16a3 3 0 003-3V18" fill="none" stroke="#5B6B8C" stroke-width="3.2"/>';
const DRAWN = {
  newTown: picture(
    '<path d="M4 15h15v11a1.5 1.5 0 01-1.5 1.5h-12A1.5 1.5 0 014 26z" fill="#F6EBD3"/><path d="M2.6 15.6l8.9-8.4 8.9 8.4" fill="#F6B93B" stroke="#F6B93B" stroke-width="2.4"/><path d="M9.4 20h4.2v7.5H9.4z" fill="#D9951A"/><circle cx="24" cy="9" r="7" fill="#2E9E5B"/><path d="M24 5.6v6.8M20.6 9h6.8" stroke="#fff" stroke-width="2.4"/>',
  ),
  save: picture(
    '<path d="M4 7a3 3 0 013-3h15.4L28 9.6V25a3 3 0 01-3 3H7a3 3 0 01-3-3z" fill="#8B6CFF"/><path d="M10 4h11v7.4a1.4 1.4 0 01-1.4 1.4h-8.2A1.4 1.4 0 0110 11.4z" fill="#F6EBD3"/><path d="M17 6h2.4v4.4H17z" fill="#6547DB"/><path d="M8.6 18.4A1.4 1.4 0 0110 17h12a1.4 1.4 0 011.4 1.4V28H8.6z" fill="#fff"/><path d="M12 21h8M12 24.4h5" stroke="#B9B4AA" stroke-width="1.8"/>',
  ),
  load: picture(
    '<path d="M3 8a2.4 2.4 0 012.4-2.4h7l3 3.4h11.2A2.4 2.4 0 0129 11.4V24a2.6 2.6 0 01-2.6 2.6H5.6A2.6 2.6 0 013 24z" fill="#D9951A"/><path d="M3 14h26l-1.4 10.4a2.6 2.6 0 01-2.6 2.2H5.6A2.6 2.6 0 013 24z" fill="#F6B93B"/><path d="M16 24v-6M13 20.4l3-3 3 3" fill="none" stroke="#fff" stroke-width="2.6"/>',
  ),
  importFile: picture(`<path d="M16 14.4V4M11.6 8l4.4-4.4L20.4 8" fill="none" stroke="#6547DB" stroke-width="3.2"/>${TRAY}`),
  install: picture(
    '<rect x="7" y="2" width="18" height="28" rx="4" fill="#5B6B8C"/><path d="M10 6h12v17.4H10z" fill="#CFE8FF"/><path d="M16 9v8M12.4 13.8L16 17.4l3.6-3.6" fill="none" stroke="#2E9E5B" stroke-width="3"/><path d="M14.4 26.6h3.2" stroke="#fff" stroke-width="2"/>',
  ),
  update: picture(
    '<circle cx="16" cy="16" r="13.4" fill="#2E9E5B"/><path d="M22 12.6A7 7 0 1023 16" fill="none" stroke="#fff" stroke-width="3"/><path d="M23.4 7.6v5.6h-5.6" fill="none" stroke="#fff" stroke-width="3"/>',
  ),
} as const;

const drawn = (id: keyof typeof DRAWN) => el('span', { class: 'pic', html: DRAWN[id], attrs: { 'aria-hidden': 'true' } });

export interface MenuActions {
  newGame(): void;
  save(): void;
  load(): void;
  exportFile(): void;
  importFile(file: File): void;
  /** Round 4: reopen the latest month-end briefing. */
  briefing(): void;
  rateCard(): void;
  /** The step-by-step guide. */
  guide(): void;
  /** Every town, and the next one to open. */
  towns(): void;
  /** Put the game on this device. */
  install(): void;
  /** Reload into the new version. */
  update(): void;
}

export class Menu {
  readonly root: HTMLElement;
  private readonly fileInput: HTMLInputElement;
  private readonly offers: Record<'install' | 'update', HTMLElement>;

  constructor(
    private readonly button: HTMLButtonElement,
    actions: MenuActions,
  ) {
    this.fileInput = el('input', {
      class: 'visually-hidden',
      attrs: { type: 'file', accept: 'application/json,.json', 'aria-label': 'Import a saved game file', tabindex: '-1' },
    });
    this.fileInput.addEventListener('change', () => {
      const file = this.fileInput.files?.[0];
      this.fileInput.value = '';
      if (file) actions.importFile(file);
    });
    const item = (image: HTMLElement, label: string, detail: string, run: () => void) =>
      el(
        'button',
        {
          class: 'btn menu-item',
          attrs: { type: 'button', role: 'menuitem', title: detail },
          on: {
            click: () => {
              this.close();
              run();
            },
          },
        },
        [image, el('span', { class: 'menu-label', text: label }), el('span', { class: 'menu-detail visually-hidden', text: detail })],
      );
    this.offers = {
      update: item(drawn('update'), 'Update (keeps your town)', 'Start the new version. Your town is kept', actions.update),
      install: item(drawn('install'), 'Install', 'Its own icon, full screen, and it plays without a connection', actions.install),
    };
    this.offer('update', false);
    this.offer('install', false);
    this.root = el('div', { class: 'menu pill-card' }, [
      // Lazy: the menu starts hidden (and may never open in a resumed game), so
      // its logo file is fetched the first time the menu is shown, not at boot.
      el('div', { class: 'menu-brand' }, [logoImage('menu-logo', LOGO_SIZES, { loading: 'lazy' })]),
      el('div', { class: 'menu-items', attrs: { role: 'menu', 'aria-label': 'Game menu' } }, [
        this.offers.update,
        item(pic('bulb'), 'How to play', 'The game step by step', actions.guide),
        this.offers.install,
        item(drawn('newTown'), 'New game', 'A new company in a fresh town', actions.newGame),
        item(drawn('save'), 'Save game', 'Keep this game in your browser', actions.save),
        item(drawn('load'), 'Load last save', 'Go back to your last save', actions.load),
        item(pic('release'), 'Export file', 'Download the game as a file', actions.exportFile),
        item(drawn('importFile'), 'Import file', 'Open a downloaded game file', () => this.fileInput.click()),
        item(pic('pin'), 'Towns', 'Go to another town, or open the next one', actions.towns),
        item(pic('calendar'), 'Latest briefing', 'Last month at a glance, with advice', actions.briefing),
        item(pic('tag'), 'Costs and terms', 'What cable, gear and installs cost, and what the fiber terms mean', actions.rateCard),
      ]),
      this.fileInput,
    ]);
    this.root.hidden = true;
    // A keyboard press of the button (Enter or Space) clicks with detail 0: only
    // then does focus move into the menu, so a stray Space after opening it with
    // the mouse can't run "New game".
    button.addEventListener('click', (e) => (this.root.hidden ? this.open(e.detail === 0) : this.close()));
    // A press outside closes the menu and does nothing else: it is caught on the
    // way down, before the map can turn it into a tool click (or a pan).
    document.addEventListener(
      'pointerdown',
      (e) => {
        const target = e.target as Node;
        if (this.root.hidden || this.root.contains(target) || button.contains(target)) return;
        this.close();
        e.stopPropagation();
        e.preventDefault();
      },
      { capture: true },
    );
    this.root.addEventListener('keydown', (e) => this.onKeyDown(e));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Show or hide an item that is not always there. A new version also marks the menu button. */
  offer(what: 'install' | 'update', shown: boolean): void {
    this.offers[what].hidden = !shown;
    if (what === 'update') this.button.classList.toggle('has-update', shown);
  }

  /** Show the menu; `focusFirst` moves keyboard focus to its first item. */
  open(focusFirst = true): void {
    this.root.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    if (focusFirst) this.items()[0]?.focus();
  }

  close(): void {
    // Hand focus back to the menu button instead of dropping it on the page.
    const hadFocus = this.root.contains(document.activeElement);
    this.root.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    if (hadFocus) this.button.focus();
  }

  private items(): HTMLButtonElement[] {
    return [...this.root.querySelectorAll<HTMLButtonElement>('.menu-item:not([hidden])')];
  }

  /** Arrow keys, Home and End move focus through the items, wrapping at the ends. */
  private onKeyDown(e: KeyboardEvent): void {
    const items = this.items();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const last = items.length - 1;
    let next: number;
    switch (e.key) {
      case 'ArrowDown':
        next = at < last ? at + 1 : 0;
        break;
      case 'ArrowUp':
        next = at > 0 ? at - 1 : last;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      default:
        return;
    }
    e.preventDefault();
    items[next]?.focus();
  }
}
