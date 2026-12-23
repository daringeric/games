// The OLT panel, opened by clicking the central office with the inspect tool:
// its ports as dots (a row a line card, the next card's row dashed), the
// button that buys that card (addOltCard) with the cash it would leave, and
// each cabinet with how full it is. What is wrong is a flag that opens to its
// sentence; card counts and the technology sit behind "Details". A non-modal dialog: the map keeps running
// behind it, Esc (routed by MapControls) or the close button shuts it.

import { OLT_MAX_CARDS, OLT_PORTS_PER_CARD, SPLIT_RATIO } from '../sim/balance';
import { ponPortsUsed, quoteOltCard } from '../sim/network';
import { cabinetPortsUsed } from '../sim/sales';
import type { Cabinet, Command, CommandResult, GameState } from '../sim/types';
import { el, setText } from './dom';
import type { News } from './events';
import { formatMoney, formatNumber, formatStage, plural } from './format';
import { creditHint, fundsOf } from './funding';
import { cashMeterEl, dotsEl, factEl, pic, portsMeterEl, shortProblem } from './glance';
import { annotateTerms, closeTermPopover } from './glossary';
import { ICONS } from './icons';
import { detailsEl, ignoreOpeningTap, revealWhenOpened } from './mapPanel';
import './smallPanels.css';
import { TapFlag, refusalNews, sentences } from './tapFlag';
import { cornerLabel } from './tools';

export interface OltPanelDeps {
  /** The game in play when the button is pressed. */
  getState(): GameState;
  dispatch(cmd: Command): CommandResult;
  toast(message: string, ok: boolean, news?: News): void;
  /** Called whenever the panel opens (MapControls closes the other map panels: one shows at a time). */
  onOpen?(): void;
}

let panelIds = 0;

export class OltPanel {
  readonly root: HTMLElement;
  private readonly ports: HTMLElement;
  private readonly dots: HTMLElement;
  private readonly cards: HTMLElement;
  private readonly tech: HTMLElement;
  private readonly splitters: HTMLElement;
  private readonly count: HTMLElement;
  private readonly empty: HTMLElement;
  private readonly list: HTMLUListElement;
  private readonly button: HTMLButtonElement;
  private readonly adds: HTMLElement;
  private readonly price: HTMLElement;
  private readonly cashAfter: HTMLElement;
  private readonly blocked = new TapFlag('olt-blocked');
  private readonly credit = new TapFlag('olt-credit');
  private key = '';
  private readonly drawn: Record<string, string> = {};
  private readonly opened: () => void;
  private game: GameState | null = null;

  constructor(private readonly deps: OltPanelDeps) {
    const titleId = `olt-panel-title-${++panelIds}`;
    const close = el('button', {
      class: 'btn icon-btn olt-close',
      html: ICONS.close,
      attrs: { type: 'button', 'aria-label': 'Close the central office' },
      on: { click: () => this.close() },
    });
    // The panel is non-modal and the clock runs behind it, so everything below
    // is built once and updated in place: a rebuild every game day would drop
    // keyboard focus, lose a click whose press and release straddle it, and
    // scroll the cabinet list back to the top.
    this.ports = el('b', { class: 'num olt-ports', attrs: { 'data-testid': 'olt-ports' } });
    this.dots = el('div', { class: 'olt-dots' });
    this.adds = el('span', { class: 'olt-add-label' });
    this.price = el('span', { class: 'olt-add-price num' });
    this.button = el(
      'button',
      {
        class: 'btn olt-add',
        attrs: { type: 'button', 'data-testid': 'olt-add-card' },
        on: { click: () => this.addCard() },
      },
      [el('span', { class: 'olt-add-name' }, ['Add line card', el('span', { class: 'visually-hidden', text: ': ' })]), this.adds, this.price],
    );
    this.cashAfter = el('div', { class: 'olt-cash-meter', attrs: { 'data-testid': 'olt-cash-after' } });
    this.count = el('b', { class: 'num' });
    this.empty = el('p', { class: 'olt-empty' }, [pic('cabinet'), el('span', { text: 'No cabinets yet' })]);
    this.list = el('ul', { class: 'olt-cabinets' });
    this.cards = el('dd', { class: 'num', attrs: { 'data-testid': 'olt-cards' } });
    this.tech = el('dd');
    this.splitters = el('dd', { class: 'num' });
    const more = detailsEl('olt-details', [
      el('dl', { class: 'olt-stats' }, [
        el('div', { class: 'row' }, [el('dt', { text: 'Line cards' }), this.cards]),
        el('div', { class: 'row' }, [el('dt', { text: 'Splitters, one port each' }), this.splitters]),
        el('div', { class: 'row' }, [el('dt', { text: 'Technology' }), this.tech]),
      ]),
    ]);
    const body = el('div', { class: 'olt-body' }, [
      this.dots,
      el('p', { class: 'olt-what' }, annotateTerms('Every splitter in a cabinet uses one PON port.')),
      this.button,
      this.cashAfter,
      this.blocked.root,
      this.credit.root,
      el('h3', { class: 'olt-sub' }, [pic('cabinet'), el('span', {}, [this.count, ' cabinets'])]),
      this.empty,
      this.list,
      more,
    ]);
    this.root = el(
      'section',
      {
        class: 'olt-panel pill-card',
        attrs: { role: 'dialog', 'aria-labelledby': titleId, 'data-testid': 'olt-panel', tabindex: '-1', hidden: '' },
      },
      [
        el('header', { class: 'olt-head' }, [
          pic('co', 'olt-pic'),
          el('h2', { class: 'olt-title', attrs: { id: titleId } }, [el('span', { class: 'visually-hidden', text: 'OLT at the ' }), 'Central office']),
          el('span', { class: 'stack' }, [this.ports, ' ', el('small', { class: 'cap', text: 'ports used' })]),
          close,
        ]),
        body,
      ],
    );
    revealWhenOpened(more, this.root);
    this.opened = ignoreOpeningTap(this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(state: GameState): void {
    this.deps.onOpen?.();
    this.root.hidden = false;
    this.opened();
    this.update(state, true);
    this.root.focus({ preventScroll: true });
  }

  close(): void {
    closeTermPopover();
    this.root.hidden = true;
  }

  /** Refresh while open; touches the DOM only when something it shows changed, and never replaces the button. */
  update(state: GameState, force = false): void {
    if (!this.isOpen) return;
    const { olt } = state.network;
    // The day too: cabinet stages count down their days.
    const key = [
      state.network.version,
      state.day,
      olt.ponPorts,
      olt.cards,
      state.finance.cash,
      state.debt.credit.balance,
      state.debt.covenant.stage,
      state.gameOver ? 1 : 0,
    ].join('|');
    if (!force && state === this.game && key === this.key) return;
    this.game = state;
    this.key = key;
    this.refresh(state);
  }

  /** Replace what `node` holds only when `value`, all it is drawn from, changed. */
  private draw(node: HTMLElement, value: unknown, build: () => Node[]): void {
    const key = JSON.stringify(value);
    const part = node.className;
    if (this.drawn[part] === key) return;
    this.drawn[part] = key;
    const scroll = node.scrollTop;
    node.replaceChildren(...build());
    node.scrollTop = scroll;
  }

  private refresh(state: GameState): void {
    const { olt, cabinets } = state.network;
    const used = ponPortsUsed(state);
    const quote = quoteOltCard(state);
    const adding = Math.max(0, quote.ponPortsAfter - olt.ponPorts);

    setText(this.ports, `${formatNumber(used)}/${formatNumber(olt.ponPorts)}`);
    this.ports.title = `${formatNumber(used)} of ${plural(olt.ponPorts, 'PON port')} in use`;
    const roomForCard = olt.cards < OLT_MAX_CARDS;
    this.draw(this.dots, [used, olt.ponPorts, roomForCard], () => [dotsEl(used, olt.ponPorts, roomForCard ? adding : 0)]);

    setText(this.adds, `+${plural(OLT_PORTS_PER_CARD, 'port')}`);
    setText(this.price, formatMoney(quote.cost));
    if (this.button.disabled !== !quote.ok) this.button.disabled = !quote.ok;
    const { cash } = state.finance;
    this.draw(this.cashAfter, [cash, quote.cost], () => [cashMeterEl(cash, cash - quote.cost)]);
    const [first] = quote.reasons;
    const credit = sentences([creditHint(fundsOf(state), quote.cost) ?? '']);
    this.blocked.set(first === undefined ? null : { ...shortProblem(first), detail: sentences([...quote.reasons, credit]) });
    this.credit.set(first !== undefined || credit === '' ? null : { pic: 'bank', text: 'The Bank can help', tone: 'plain', detail: credit });

    setText(this.count, formatNumber(cabinets.length));
    this.empty.hidden = cabinets.length > 0;
    this.list.hidden = cabinets.length === 0;
    const customers = cabinetPortsUsed(state);
    const rows = cabinets.map((c) => cabinetRow(state, c, customers.get(c.id) ?? 0));
    this.draw(this.list, rows, () => rows.map(cabinetEl));

    setText(this.cards, `${olt.cards} of ${OLT_MAX_CARDS}`);
    setText(this.splitters, formatNumber(used));
    setText(this.tech, `${olt.tech === 'gpon' ? 'GPON' : 'XGS-PON'}, ${OLT_PORTS_PER_CARD} ports a card`);
  }

  private addCard(): void {
    const state = this.deps.getState();
    const result = this.deps.dispatch({ type: 'addOltCard' });
    if (result.ok) {
      const { olt } = state.network;
      this.deps.toast(`Line card added for ${formatMoney(result.cost)}: ${olt.cards} of ${OLT_MAX_CARDS}, ${formatNumber(olt.ponPorts)} PON ports`, true, {
        who: 'engineer',
        mood: 'delighted',
        pic: 'co',
        text: `+${plural(OLT_PORTS_PER_CARD, 'port')}`,
      });
    } else {
      this.deps.toast(result.reason, false, refusalNews(result.reason, 'engineer'));
    }
    this.update(this.deps.getState(), true);
  }
}

interface CabinetRow {
  name: string;
  used: number;
  capacity: number;
  stage: Cabinet['stage'];
  daysLeft: number;
  /** "3 × 1:32 splitters, Live" */
  detail: string;
}

function cabinetRow(state: GameState, c: Cabinet, used: number): CabinetRow {
  return {
    name: cornerLabel(state, c.node),
    used,
    capacity: c.splitters * SPLIT_RATIO,
    stage: c.stage,
    daysLeft: c.stage === 'live' ? 0 : c.stageDaysLeft,
    detail: `${c.splitters} × 1:${SPLIT_RATIO} ${c.splitters === 1 ? 'splitter' : 'splitters'}, ${formatStage(c.stage, c.stageDaysLeft)}`,
  };
}

/** A cabinet: its corner and how full it is, or how long until it works. */
function cabinetEl(row: CabinetRow): HTMLElement {
  const live = row.stage === 'live';
  return el('li', { attrs: { title: row.detail } }, [
    pic(live && row.used >= row.capacity ? 'cabinetFull' : 'cabinet'),
    el('span', { class: 'olt-cab-name', text: row.name }),
    live ? portsMeterEl(row.used, row.capacity) : factEl({ pic: row.stage === 'permitting' ? 'clock' : 'cone', value: plural(row.daysLeft, 'day'), cap: row.stage === 'permitting' ? 'permit' : 'building', label: row.stage === 'permitting' ? 'left on the permit' : 'left to build' }),
    el('span', { class: 'visually-hidden', text: ` ${row.detail}` }),
  ]);
}
