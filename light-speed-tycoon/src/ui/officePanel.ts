// The central-office window: all the electronics in town on one screen. The
// CO's ports and the line cards that add more, the circuits to the internet
// (internetSection.ts), then every cabinet with how
// full it is, a button that upgrades it on the spot (addSplitter) and one that
// finds it on the map. A plan of the town beside the list (above it on a phone)
// shows where each one stands, by the letter on its row; pointing at either
// marks the other.
//
// Opened from the top bar, the CO on the map, or a tip. The clock runs behind
// it, so everything is built once and updated in place: a rebuild every game
// day would drop keyboard focus, lose a click whose press and release straddle
// it, and scroll the list back to the top.

import { waitingByCabinet } from '../sim/advisor';
import { MAX_SPLITTERS_PER_CABINET, OLT_MAX_CARDS, OLT_PORTS_PER_CARD, SPLIT_RATIO, SPLITTER_COST } from '../sim/balance';
import { ponPortsUsed, quoteOltCard, quoteSplitter } from '../sim/network';
import type { CabinetId, City, GameState, SplitterQuote } from '../sim/types';
import { CAST, faceEl } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import { formatMoney, formatNumber, plural } from './format';
import { creditHint, fundsOf } from './funding';
import { addExplain, capEl, cashMeterEl, dotsEl, factEl, pic, portsMeterEl, shortProblem } from './glance';
import { annotateTerms, closeTermPopover } from './glossary';
import { InternetSection } from './internetSection';
import { ignoreOpeningTap } from './mapPanel';
import { cabinetLetter, cabinetOrder, cabinetRows, officeSays } from './office';
import type { CabinetRow } from './office';
import './office.css';
import type { Toasts } from './overlays';
import type { GameSession } from './session';
import { TapFlag, refusalNews, sentences } from './tapFlag';

/** Real time between counts of the homes waiting while the clock runs, ms (each walks the town). */
const WAITING_REFRESH_MS = 1_000;

export interface OfficeLinks {
  /** Close the window and show this cabinet on the map. */
  locate(cabinet: CabinetId): void;
}

/** Buy a splitter for a cabinet and say how it went: the window's Upgrade, and the card on the map (locatedCard.ts). */
export function upgradeCabinet(session: GameSession, toasts: Toasts, cabinet: CabinetId, name: string): boolean {
  const result = session.dispatch({ type: 'addSplitter', cabinet });
  if (!result.ok) {
    toasts.show(result.reason, false, undefined, refusalNews(result.reason, 'engineer'));
    return false;
  }
  const splitters = session.state.network.cabinets.find((c) => c.id === cabinet)?.splitters ?? 1;
  toasts.show(`${name} upgraded for ${formatMoney(result.cost)}: room for ${formatNumber(splitters * SPLIT_RATIO)} customers`, true, 'upgrade', {
    who: 'engineer',
    mood: 'delighted',
    pic: 'cabinet',
    text: `Room for ${SPLIT_RATIO} more`,
  });
  return true;
}

/** Under a cabinet's Upgrade: what it costs, or why it can't be had now. */
export function priceOrWhy(quote: SplitterQuote): string {
  return quote.ok ? formatMoney(SPLITTER_COST) : shortProblem(quote.reasons[0] ?? '').text;
}

interface RowDom {
  root: HTMLElement;
  letter: HTMLElement;
  word: HTMLElement;
  detail: HTMLElement;
  figures: HTMLElement;
  upgrade: HTMLButtonElement;
  price: HTMLElement;
  key: string;
}

interface Dom {
  face: HTMLElement;
  says: HTMLElement;
  ports: HTMLElement;
  dots: HTMLElement;
  cards: HTMLElement;
  add: HTMLButtonElement;
  price: HTMLElement;
  cash: HTMLElement;
  blocked: TapFlag;
  credit: TapFlag;
  count: HTMLElement;
  empty: HTMLElement;
  list: HTMLElement;
  rows: Map<CabinetId, RowDom>;
  plan: TownPlan;
  net: InternetSection;
}

export class OfficePanel {
  private sheet: Sheet | null = null;
  private dom: Dom | null = null;
  private order: CabinetId[] = [];
  private picked: CabinetId | null = null;
  private waiting: { state: GameState; at: number; homes: ReadonlyMap<CabinetId, number> } | null = null;
  private seen = { state: null as GameState | null, revision: -1 };
  private readonly drawn = new Map<HTMLElement, string>();

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly links: OfficeLinks,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Open the window, at one cabinet's row when it is given. */
  open(cabinet?: CabinetId): void {
    if (!this.isOpen) this.build();
    if (cabinet !== undefined) this.pick(cabinet, true);
  }

  /** Every frame, from main.ts: figures follow the game while the window is open. */
  update(session: GameSession): void {
    if (!this.isOpen || !this.dom) return;
    if (session.state === this.seen.state && session.revision === this.seen.revision) return;
    this.refresh();
  }

  private build(): void {
    const sheet = openSheet({
      title: 'Central office',
      className: 'office',
      onClose: () => {
        if (this.sheet !== sheet) return;
        closeTermPopover();
        this.sheet = null;
        this.dom = null;
        this.waiting = null;
        this.drawn.clear();
      },
    });
    this.sheet = sheet;
    this.order = [];
    this.picked = null;
    sheet.dialog.dataset['testid'] = 'office';
    // A tap on the CO opens this under the finger: it must not press what it lands on.
    ignoreOpeningTap(sheet.dialog)();
    addExplain(sheet);

    const face = el('span', { class: 'host-face' });
    const says = el('p', { class: 'host-says' });
    const ports = el('b', { class: 'num office-ports', attrs: { 'data-testid': 'office-ports' } });
    const dots = el('div', { class: 'office-dots' });
    const cards = el('span');
    const price = el('span', { class: 'office-price num' });
    const add = el('button', { class: 'btn office-add', attrs: { type: 'button', 'data-testid': 'office-add-card' }, on: { click: () => this.addCard() } }, [
      el('span', { class: 'office-add-name' }, ['Add line card', el('small', { text: `+${plural(OLT_PORTS_PER_CARD, 'port')}` })]),
      price,
    ]);
    const cash = el('div', { attrs: { 'data-testid': 'office-cash-after' } });
    const blocked = new TapFlag('office-blocked');
    const credit = new TapFlag('office-credit');
    const co = el('section', { class: 'office-co', attrs: { 'aria-label': 'Ports at the CO' } }, [
      el('div', { class: 'office-have' }, [
        el('div', { class: 'office-line' }, [pic('co', 'pic pic-big'), el('span', { class: 'stack' }, [ports, ' ', capEl('ports used')]), cards]),
        dots,
        el('p', { class: 'office-words' }, annotateTerms('Every splitter in a cabinet uses one PON port.')),
      ]),
      el('div', { class: 'office-buy' }, [add, cash, blocked.root, credit.root]),
    ]);

    const count = el('span');
    const empty = el('p', { class: 'office-empty' }, [pic('cabinet'), el('span', { text: 'No cabinets yet. Pick Cabinet on the map and put one on your cable.' })]);
    const list = el('ul', { class: 'office-cabinets', attrs: { 'data-testid': 'office-cabinets' } });
    const net = new InternetSection(this.session, this.toasts, () => this.refresh());
    const plan = new TownPlan((id) => this.pick(id, true), (id) => this.point(id));
    sheet.body.append(
      el('div', { class: 'host' }, [face, el('div', { class: 'host-bubble' }, [says, capEl(`${CAST.engineer.name}, ${CAST.engineer.job.toLowerCase()}`)])]),
      co,
      net.root,
      el('div', { class: 'office-main' }, [
        el('section', { class: 'office-list', attrs: { 'aria-label': 'Cabinets' } }, [
          el('div', { class: 'office-list-head' }, [el('h3', {}, [pic('cabinet'), count]), el('p', { class: 'office-words' }, [`Upgrade: ${formatMoney(SPLITTER_COST)}, room for ${SPLIT_RATIO} more customers, uses 1 port`])]),
          empty,
          list,
        ]),
        plan.root,
      ]),
    );
    this.dom = { face, says, ports, dots, cards, add, price, cash, blocked, credit, count, empty, list, rows: new Map(), plan, net };
    this.refresh();
  }

  /** Replace what `node` holds only when `value`, all it is drawn from, changed. */
  private draw(node: HTMLElement, value: unknown, build: () => Node[]): void {
    const key = JSON.stringify(value);
    if (this.drawn.get(node) === key) return;
    this.drawn.set(node, key);
    node.replaceChildren(...build());
  }

  private homesWaiting(state: GameState): ReadonlyMap<CabinetId, number> {
    const now = performance.now();
    if (!this.waiting || this.waiting.state !== state || now - this.waiting.at >= WAITING_REFRESH_MS) {
      this.waiting = { state, at: now, homes: waitingByCabinet(state) };
    }
    return this.waiting.homes;
  }

  private refresh(): void {
    const dom = this.dom;
    if (!dom) return;
    const { state } = this.session;
    this.seen = { state, revision: this.session.revision };
    const { olt } = state.network;
    const used = ponPortsUsed(state);

    const quote = quoteOltCard(state);
    setText(dom.ports, `${formatNumber(used)}/${formatNumber(olt.ponPorts)}`);
    const adding = olt.cards < OLT_MAX_CARDS ? Math.max(0, quote.ponPortsAfter - olt.ponPorts) : 0;
    this.draw(dom.dots, [used, olt.ponPorts, adding], () => [dotsEl(used, olt.ponPorts, adding)]);
    this.draw(dom.cards, olt.cards, () => [factEl({ pic: 'dots', value: `${olt.cards}/${OLT_MAX_CARDS}`, cap: 'line cards', label: 'line cards' })]);
    setText(dom.price, formatMoney(quote.cost));
    if (dom.add.disabled !== !quote.ok) dom.add.disabled = !quote.ok;
    dom.add.classList.toggle('is-needed', used >= olt.ponPorts);
    const { cash } = state.finance;
    this.draw(dom.cash, [cash, quote.cost], () => [cashMeterEl(cash, cash - quote.cost)]);
    const [first] = quote.reasons;
    const credit = sentences([creditHint(fundsOf(state), quote.cost) ?? '']);
    dom.blocked.set(first === undefined ? null : { ...shortProblem(first), detail: sentences([...quote.reasons, credit]) });
    dom.credit.set(first !== undefined || credit === '' ? null : { pic: 'bank', text: 'The Bank can help', tone: 'plain', detail: credit });

    dom.net.update(state);
    const rows = cabinetRows(state, this.homesWaiting(state));
    const says = officeSays(state, rows);
    this.draw(dom.face, says.mood, () => [faceEl('engineer', says.mood, 'face-lg')]);
    setText(dom.says, says.text);

    setText(dom.count, plural(rows.length, 'cabinet'));
    dom.empty.hidden = rows.length > 0;
    this.order = cabinetOrder(rows, this.order);
    for (const [id, d] of dom.rows) {
      if (rows.some((r) => r.id === id)) continue;
      d.root.remove();
      dom.rows.delete(id);
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    for (const id of this.order) {
      const row = byId.get(id);
      if (!row) continue;
      let d = dom.rows.get(id);
      if (!d) {
        d = this.rowDom(row);
        dom.rows.set(id, d);
        dom.list.append(d.root);
      }
      this.refreshRow(state, d, row);
    }
    dom.plan.draw(state, this.order.flatMap((id) => byId.get(id) ?? []), this.picked);
  }

  private rowDom({ id, name }: CabinetRow): RowDom {
    const letter = el('span', { class: 'office-letter', attrs: { 'aria-hidden': 'true' } });
    const word = el('span');
    const detail = el('p', { class: 'office-words words' });
    const figures = el('div', { class: 'office-figures' });
    const price = el('span', { class: 'num' });
    const upgrade = el('button', { class: 'btn office-upgrade', attrs: { type: 'button', 'aria-label': `Upgrade ${name}` }, on: { click: () => this.upgrade(id, name) } }, [el('span', { text: 'Upgrade' }), price]);
    const locate = el('button', { class: 'btn office-locate', attrs: { type: 'button', 'aria-label': `Locate ${name}` }, on: { click: () => this.locate(id) } }, [pic('pin'), 'Locate']);
    const root = el('li', { class: 'office-cabinet', attrs: { 'data-cabinet': String(id) }, on: { pointerenter: () => this.point(id), pointerleave: () => this.point(null), focusin: () => this.point(id), focusout: () => this.point(null), click: () => this.pick(id) } }, [
      letter,
      el('div', { class: 'office-about' }, [el('h4', { text: name }), word]),
      el('div', { class: 'office-buttons' }, [locate, upgrade]),
      figures,
      detail,
    ]);
    return { root, letter, word, detail, figures, upgrade, price, key: '' };
  }

  private refreshRow(state: GameState, d: RowDom, row: CabinetRow): void {
    const quote = quoteSplitter(state, row.id);
    if (d.upgrade.disabled !== !quote.ok) d.upgrade.disabled = !quote.ok;
    setText(d.price, priceOrWhy(quote));
    const key = JSON.stringify(row);
    if (key === d.key) return;
    d.key = key;
    d.letter.className = `office-letter tone-${row.tone}`;
    setText(d.letter, cabinetLetter(this.order.indexOf(row.id)));
    d.word.className = `office-need tone-${row.tone}`;
    setText(d.word, row.word);
    setText(d.detail, row.detail);
    d.root.classList.toggle('is-urgent', row.need === 'full' || row.need === 'filling');
    d.figures.replaceChildren(portsMeterEl(row.used, row.capacity), slotsEl(row.splitters));
  }

  /** Mark a row (and its dot on the plan); `show` brings it into view. */
  private pick(id: CabinetId, show = false): void {
    const dom = this.dom;
    if (!dom || !dom.rows.has(id)) return;
    this.picked = id;
    for (const [other, d] of dom.rows) d.root.classList.toggle('is-picked', other === id);
    if (show) dom.rows.get(id)?.root.scrollIntoView({ block: 'center' });
    dom.plan.mark(id);
  }

  /** The pointer or the focus is on a row or a dot: mark both, else the picked one. */
  private point(id: CabinetId | null): void {
    const dom = this.dom;
    if (!dom) return;
    for (const [other, d] of dom.rows) d.root.classList.toggle('is-pointed', other === id);
    dom.plan.mark(id ?? this.picked);
  }

  private upgrade(id: CabinetId, name: string): void {
    // Who is waiting changes with the room: count again.
    this.waiting = null;
    upgradeCabinet(this.session, this.toasts, id, name);
    this.refresh();
  }

  private locate(id: CabinetId): void {
    this.close();
    this.links.locate(id);
  }

  private addCard(): void {
    const result = this.session.dispatch({ type: 'addOltCard' });
    const { olt } = this.session.state.network;
    if (result.ok) {
      this.toasts.show(`Line card added for ${formatMoney(result.cost)}: ${olt.cards} of ${OLT_MAX_CARDS}, ${formatNumber(olt.ponPorts)} PON ports`, true, undefined, {
        who: 'engineer',
        mood: 'delighted',
        pic: 'co',
        text: `+${plural(OLT_PORTS_PER_CARD, 'port')}`,
      });
    } else {
      this.toasts.show(result.reason, false, undefined, refusalNews(result.reason, 'engineer'));
    }
    this.refresh();
  }
}

/** A cabinet's splitter slots: filled ones hold a splitter. */
function slotsEl(splitters: number): HTMLElement {
  const label = `${splitters} of ${MAX_SPLITTERS_PER_CABINET} splitters`;
  return el('div', { class: 'office-slots', attrs: { role: 'img', 'aria-label': label, title: label } }, [
    capEl('splitters'),
    el('span', {}, Array.from({ length: MAX_SPLITTERS_PER_CABINET }, (_, i) => el('i', { class: i < splitters ? 'on' : '' }))),
  ]);
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svg(tag: string, attrs: Record<string, string>, children: Node[] = []): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/**
 * The town from above: its streets, the live cable, the CO and every cabinet as
 * its letter in the list, in the color of how it is. A picture of the list beside it (the list
 * has every name and button), so it is one image to a screen reader.
 */
class TownPlan {
  readonly root = el('figure', { class: 'office-plan', attrs: { 'data-testid': 'office-plan', 'aria-hidden': 'true' } });
  private readonly dots = new Map<CabinetId, SVGElement>();
  private city: City | null = null;
  private cable: SVGElement | null = null;
  private layer: SVGElement | null = null;
  private cableKey = '';
  private dotsKey = '';

  constructor(
    private readonly pick: (id: CabinetId) => void,
    private readonly point: (id: CabinetId | null) => void,
  ) {}

  /** `rows` in the order of the list: the letters follow it. */
  draw(state: GameState, rows: readonly CabinetRow[], picked: CabinetId | null): void {
    const { city, network } = state;
    const at = (node: number) => city.nodes[node] ?? { x: 0, y: 0 };
    const line = (id: number) => {
      const s = city.segments[id];
      return s ? `M${at(s.a).x} ${at(s.a).y}L${at(s.b).x} ${at(s.b).y}` : '';
    };
    if (city !== this.city) {
      this.city = city;
      this.cableKey = this.dotsKey = '';
      this.cable = svg('path', { class: 'plan-cable' });
      this.layer = svg('g', {});
      const co = at(city.coNode);
      const xs = city.nodes.map((n) => n.x);
      const ys = city.nodes.map((n) => n.y);
      const pad = 4;
      const x = Math.min(...xs) - pad;
      const y = Math.min(...ys) - pad;
      this.root.replaceChildren(
        svg('svg', { viewBox: `${x} ${y} ${Math.max(...xs) + pad - x} ${Math.max(...ys) + pad - y}` }, [
          svg('path', { class: 'plan-streets', d: city.segments.map((s) => line(s.id)).join('') }),
          this.cable,
          svg('rect', { class: 'plan-co', x: String(co.x - 2.4), y: String(co.y - 2.4), width: '4.8', height: '4.8', rx: '1.3' }),
          Object.assign(svg('text', { class: 'plan-co-name', x: String(co.x), y: String(co.y + 0.85) }), { textContent: 'CO' }),
          this.layer,
        ]),
      );
    }
    const live = network.spans.filter((s) => s.stage === 'live').map((s) => s.segment);
    if (this.cableKey !== live.join()) {
      this.cableKey = live.join();
      this.cable?.setAttribute('d', live.map(line).join(''));
    }
    const key = rows.map((r) => `${r.id}:${r.tone}`).join();
    if (key === this.dotsKey) return;
    this.dotsKey = key;
    this.dots.clear();
    for (const [i, r] of rows.entries()) {
      const { x, y } = at(r.node);
      const dot = svg('g', { class: `plan-dot tone-${r.tone}` }, [
        Object.assign(svg('title', {}), { textContent: `${r.name}: ${r.word}` }),
        svg('circle', { cx: String(x), cy: String(y), r: '3' }),
        Object.assign(svg('text', { x: String(x), y: String(y + 1.25) }), { textContent: cabinetLetter(i) }),
      ]);
      dot.addEventListener('click', () => this.pick(r.id));
      dot.addEventListener('pointerenter', () => this.point(r.id));
      dot.addEventListener('pointerleave', () => this.point(null));
      this.dots.set(r.id, dot);
    }
    // The neediest is drawn last: on top where two stand close together.
    this.layer?.replaceChildren(...[...this.dots.values()].reverse());
    this.mark(picked);
  }

  /** Make one cabinet's dot stand out. */
  mark(id: CabinetId | null): void {
    for (const [other, dot] of this.dots) dot.classList.toggle('is-marked', other === id);
  }
}
