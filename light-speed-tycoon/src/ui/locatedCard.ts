// The card for one cabinet on the map: which one the ring marks, how full it
// is, a button that upgrades it here, and the way back to the list of all of
// them. Shown by Locate in the central-office window, by "Show me" for a
// cabinet, and by a click on a cabinet; the streets it serves are tinted while
// it is up. It stands where the job card does (.watch-card).

import { SPLIT_RATIO } from '../sim/balance';
import { getService, quoteSplitter, segmentsLitByCabinetAt } from '../sim/network';
import type { CabinetId, GameState } from '../sim/types';
import type { OverlaySpec } from '../render/overlay';
import { el, setText } from './dom';
import { formatNumber } from './format';
import { pic } from './glance';
import { ICONS } from './icons';
import { cabinetRows } from './office';
import { priceOrWhy, upgradeCabinet } from './officePanel';
import type { Toasts } from './overlays';
import type { GameSession } from './session';

export interface LocatedCardDeps {
  /** Tint these streets and ring the cabinet while the card is up (null: stop). */
  show(overlay: OverlaySpec | null): void;
  /** Back to the list of every cabinet, at this one. */
  all(cabinet: CabinetId): void;
}

export class LocatedCard {
  readonly root: HTMLElement;
  private readonly picture = el('span', { class: 'located-pic' });
  private readonly title = el('p', { class: 'watch-title', attrs: { 'data-testid': 'located-title' } });
  private readonly status = el('p', { class: 'watch-status', attrs: { 'data-testid': 'located-status' } });
  private readonly price = el('span', { class: 'num' });
  private readonly upgrade: HTMLButtonElement;
  private cabinet: CabinetId | null = null;
  private seen = { state: null as GameState | null, revision: -1 };
  private shownKey = '';

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly deps: LocatedCardDeps,
  ) {
    this.upgrade = el('button', { class: 'btn office-upgrade', attrs: { type: 'button', 'data-testid': 'located-upgrade', title: `Room for ${SPLIT_RATIO} more customers. Uses 1 PON port at the CO.` }, on: { click: () => this.buy() } }, [el('span', { text: 'Add splitter' }), this.price]);
    this.root = el('aside', { class: 'watch-card located-card pill-card', attrs: { 'aria-label': 'Cabinet on the map', 'data-testid': 'located-card', hidden: '' } }, [
      this.picture,
      el('div', { class: 'watch-words' }, [this.title, this.status]),
      this.upgrade,
      el('button', { class: 'btn watch-button located-all', text: 'All cabinets', attrs: { type: 'button', 'data-testid': 'located-all' }, on: { click: () => this.goBack() } }),
      el('button', { class: 'btn watch-stop', html: ICONS.close, attrs: { type: 'button', 'aria-label': 'Close (Esc)', title: 'Close (Esc)' }, on: { click: () => this.close() } }),
    ]);
  }

  get isOpen(): boolean {
    return this.cabinet !== null;
  }

  open(cabinet: CabinetId): void {
    this.cabinet = cabinet;
    this.seen = { state: null, revision: -1 };
    this.shownKey = '';
    this.root.hidden = false;
    this.update();
  }

  /** Put it away; false when it was not up. */
  close(): boolean {
    if (this.cabinet === null) return false;
    this.cabinet = null;
    this.root.hidden = true;
    this.deps.show(null);
    return true;
  }

  /** Every frame: follows the game while it is up. */
  update(): void {
    const { state, revision } = this.session;
    if (this.cabinet === null || (this.seen.state === state && this.seen.revision === revision)) return;
    this.seen = { state, revision };
    const cabinet = state.network.cabinets.find((c) => c.id === this.cabinet);
    const row = cabinetRows(state, NOBODY).find((r) => r.id === this.cabinet);
    if (!cabinet || !row) {
      this.close();
      return;
    }
    setText(this.title, row.name);
    setText(this.status, `${formatNumber(row.used)}/${formatNumber(row.capacity)} customers · ${row.word}`);
    const quote = quoteSplitter(state, cabinet.id);
    if (this.upgrade.disabled !== !quote.ok) this.upgrade.disabled = !quote.ok;
    setText(this.price, priceOrWhy(quote));
    // The tint follows the network, not the days.
    const key = `${cabinet.id}|${state.network.version}|${row.tone}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    this.picture.replaceChildren(pic(row.tone === 'bad' ? 'cabinetFull' : 'cabinet'));
    this.deps.show({ ring: { node: cabinet.node, tone: 'cabinet' }, coverage: [{ cabinet: cabinet.id, lit: servedStreets(state, cabinet.id), reach: [] }] });
  }

  private buy(): void {
    if (this.cabinet === null) return;
    upgradeCabinet(this.session, this.toasts, this.cabinet, this.title.textContent ?? 'Cabinet');
    this.update();
  }

  private goBack(): void {
    const { cabinet } = this;
    this.close();
    if (cabinet !== null) this.deps.all(cabinet);
  }
}

/** The card shows customers, not who is waiting (that count walks the town). */
const NOBODY: ReadonlyMap<CabinetId, number> = new Map();

/** The streets a cabinet serves today, or would light where it stands. */
export function servedStreets(state: GameState, cabinet: CabinetId): number[] {
  const served = getService(state).cabinetCoverage.get(cabinet)?.segments;
  if (served && served.length > 0) return [...served];
  const node = state.network.cabinets.find((c) => c.id === cabinet)?.node;
  return node === undefined ? [] : [...segmentsLitByCabinetAt(state, node)];
}
