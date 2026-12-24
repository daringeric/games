// The Towns window: every town the company runs and the neighbors it could
// open next, each with its streets from above. A town being run says how it
// is doing and takes the map there; a neighbor says how many homes it has and
// what a central office there costs. On top, what the first new town takes.
// The figures come from townCards (pure); TownsPanel draws them and updates in
// place, so a button never moves out from under a tap while the clock runs.

import './towns.css';
import { BUYOUT_FLOW_MONTHS, NEIGHBOR_TOWNS, TOWN_OPEN_COST, TOWN_SITE_PER_MONTH } from '../sim/balance';
import { getService } from '../sim/network';
import { raiseTerms } from '../sim/raising';
import { inTown, townIds, townName } from '../sim/region';
import { homesIn, neighborCity, openTownIds, quoteTown, townSummaries } from '../sim/towns';
import type { City, GameState, SegmentId } from '../sim/types';
import { buyoutSteps, goalRowEl } from './buyoutSheet';
import type { GoalRow } from './buyoutSheet';
import { CAST, faceEl } from './cast';
import type { Mood } from './cast';
import { confirmDialog, openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import { formatMoney, formatNumber, formatPercent, formatSignedMoney, plural } from './format';
import { addExplain, capEl, pic } from './glance';
import { internetStatus } from './internetSection';
import type { Toasts } from './overlays';
import type { GameSession } from './session';
import { streetsPath, svg, townViewBox } from './townMap';

export interface TownCard {
  id: number;
  name: string;
  /** Run by the company, or a neighbor it could open. */
  open: boolean;
  /** On the map now. */
  here: boolean;
  /** Homes lit over homes there, 0..1 (0 for a neighbor). */
  share: number;
  /** "62% lit" or "About 2,200 homes" */
  homes: string;
  /** "1,050 of 1,700 homes" or "Nobody has fiber there yet" */
  detail: string;
  /** "410 customers", or null for a neighbor. */
  customers: string | null;
  /** What it left last month, "+$12,300", or null before its first month. */
  flow: string | null;
  losing: boolean;
  /** "2 streets down, 1 full cabinet", or null with nothing wrong. */
  trouble: string | null;
  /** Whether a neighbor can be opened now. */
  ok: boolean;
}

/** Every town being run in id order, then the neighbors, small to big. Pure. */
export function townCards(state: GameState): TownCard[] {
  const running = townSummaries(state).map((t): TownCard => {
    const wrong = [t.trouble.broken > 0 ? `${plural(t.trouble.broken, 'street')} down` : '', t.trouble.fullCabinets > 0 ? plural(t.trouble.fullCabinets, 'full cabinet') : ''].filter(Boolean);
    return {
      id: t.id,
      name: t.name,
      open: true,
      here: t.id === state.town,
      share: t.homes.share,
      homes: `${formatPercent(t.homes.share)} lit`,
      detail: `${formatNumber(t.homes.lit)} of ${plural(t.homes.total, 'home')}`,
      customers: plural(t.customers, 'customer'),
      flow: t.flow === null ? null : formatSignedMoney(t.flow),
      losing: (t.flow ?? 0) < 0,
      trouble: wrong.length > 0 ? wrong.join(', ') : null,
      ok: true,
    };
  });
  const next = openTownIds(state).map((id): TownCard => {
    const city = neighborCity(state, id);
    return {
      id,
      name: city.name,
      open: false,
      here: false,
      share: 0,
      homes: `About ${formatNumber(Math.round(homesIn(city, state.day) / 50) * 50)} homes`,
      detail: 'No fiber there yet',
      customers: null,
      flow: null,
      losing: false,
      trouble: null,
      ok: quoteTown(state, id).ok,
    };
  });
  return [...running, ...next];
}

/** What opening a town takes: the cash flow, and the money. Pure. */
export function openingRows(state: GameState): GoalRow[] {
  const flow = buyoutSteps(state).find((r) => r.id === 'cashFlow');
  const { cash } = state.finance;
  const ok = cash >= TOWN_OPEN_COST;
  return [
    ...(flow ? [{ ...flow, note: `Over your last ${BUYOUT_FLOW_MONTHS} months, after loan payments` }] : []),
    { id: 'cost', pic: 'cash', ok, name: `Have ${formatMoney(TOWN_OPEN_COST)} to open it`, figure: formatMoney(cash), note: 'For a central office there', share: Math.min(1, Math.max(0, cash / TOWN_OPEN_COST)) },
  ];
}

/** What Juno makes of it. */
export function townsSay(state: GameState): { mood: Mood; text: string } {
  const cards = townCards(state);
  const wrong = cards.find((c) => c.trouble !== null && !c.here);
  if (wrong) return { mood: 'worried', text: `${wrong.name} needs you.` };
  const next = cards.filter((c) => !c.open);
  if (next.length === 0) return { mood: 'delighted', text: 'We run every town around here!' };
  if (next.some((c) => c.ok)) return { mood: 'delighted', text: state.towns.length > 0 ? 'We can open another town.' : 'We can open a second town!' };
  const [flow] = openingRows(state);
  return flow?.ok ? { mood: 'thinking', text: 'Save up, then we open the next town.' } : { mood: 'explaining', text: 'Make money here first. Then we grow.' };
}

interface CardDom {
  root: HTMLElement;
  lit: SVGElement;
  litKey: string;
  flag: HTMLElement;
  homes: HTMLElement;
  detail: HTMLElement;
  bar: HTMLElement;
  customers: HTMLElement;
  flow: HTMLElement;
  trouble: HTMLElement;
  troubleText: HTMLElement;
  go: HTMLButtonElement;
}

interface Dom {
  face: HTMLElement;
  mood: string;
  says: HTMLElement;
  net: HTMLElement;
  rows: HTMLElement;
  rowsKey: string;
  raise: HTMLElement;
  raiseText: HTMLElement;
  cards: HTMLElement;
  /** Which towns are run, as the cards were built. */
  shape: string;
  of: Map<number, CardDom>;
}

export interface TownsLinks {
  /** The central office: the circuits every town shares. */
  office(): void;
  /** An investor's terms (RaiseSheet). */
  raise(): void;
}

export class TownsPanel {
  private sheet: Sheet | null = null;
  private dom: Dom | null = null;
  private seen = { state: null as GameState | null, revision: -1 };

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly links: TownsLinks,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  open(): void {
    if (this.isOpen || this.session.isOver) return;
    const sheet = openSheet({
      title: 'Towns',
      className: 'towns',
      onClose: () => {
        if (this.sheet !== sheet) return;
        this.sheet = null;
        this.dom = null;
      },
    });
    this.sheet = sheet;
    sheet.dialog.dataset['testid'] = 'towns';
    addExplain(sheet);
    const face = el('span', { class: 'host-face' });
    const says = el('p', { class: 'host-says' });
    const net = el('b', { class: 'num' });
    const rows = el('ol', { class: 'goal-rows towns-needs', attrs: { 'aria-label': 'To open another town', 'data-testid': 'towns-needs' } });
    const cards = el('ul', { class: 'towns-cards' });
    const raiseText = el('p');
    const raise = el('div', { class: 'raise-hint', attrs: { 'data-testid': 'towns-raise', hidden: '' } }, [
      raiseText,
      el('button', { class: 'btn', text: 'See the terms', attrs: { type: 'button' }, on: { click: () => { this.close(); this.links.raise(); } } }),
    ]);
    sheet.body.append(
      el('div', { class: 'host' }, [face, el('div', { class: 'host-bubble' }, [says, capEl(`${CAST.engineer.name}, ${CAST.engineer.job.toLowerCase()}`)])]),
      rows,
      raise,
      cards,
      el('div', { class: 'towns-net' }, [
        pic('globe'),
        el('span', { class: 'towns-net-words' }, [net, ' ', el('span', { text: 'of your internet used at the busiest hour. All your towns share the same circuits.' })]),
        el('button', { class: 'btn towns-circuits', text: 'See circuits', attrs: { type: 'button' }, on: { click: () => { this.close(); this.links.office(); } } }),
      ]),
      el('p', { class: 'towns-words', text: `Every town keeps running, whichever one you are looking at. They share one bank account. Prices, marketing and support are set town by town, and each extra central office adds ${formatMoney(TOWN_SITE_PER_MONTH)} a month to your office costs.` }),
    );
    this.dom = { face, mood: '', says, net, rows, rowsKey: '', raise, raiseText, cards, shape: '', of: new Map() };
    this.refresh();
  }

  /** Every frame, from main.ts: figures follow the game while the window is open. */
  update(session: GameSession): void {
    if (!this.isOpen || (session.state === this.seen.state && session.revision === this.seen.revision)) return;
    this.refresh();
  }

  private refresh(): void {
    const { dom } = this;
    if (!dom) return;
    const { state, revision } = this.session;
    this.seen = { state, revision };
    const says = townsSay(state);
    if (dom.mood !== says.mood) {
      dom.mood = says.mood;
      dom.face.replaceChildren(faceEl('engineer', says.mood, 'face-lg'));
    }
    setText(dom.says, says.text);
    setText(dom.net, internetStatus(state).percent);

    const cards = townCards(state);
    const needs = cards.some((c) => !c.open) ? openingRows(state) : [];
    const rowsKey = JSON.stringify(needs);
    if (rowsKey !== dom.rowsKey) {
      dom.rowsKey = rowsKey;
      dom.rows.replaceChildren(...needs.map(goalRowEl));
      dom.rows.hidden = needs.length === 0;
    }
    const terms = raiseTerms(state);
    dom.raise.hidden = !terms.ok;
    if (terms.ok) setText(dom.raiseText, `An investor would put in up to ${formatMoney(terms.max)} to open and build the next town.`);
    const shape = `${state.seed}|${state.town}|${townIds(state).join()}`;
    if (shape !== dom.shape) {
      dom.shape = shape;
      dom.of.clear();
      dom.cards.replaceChildren(...cards.map((c) => this.build(state, c)));
    }
    for (const c of cards) this.fill(state, c);
  }

  private build(state: GameState, card: TownCard): HTMLElement {
    const city: City = card.open ? inTown(state, card.id, () => state.city) : neighborCity(state, card.id);
    const co = city.nodes[city.coNode] ?? { x: 0, y: 0 };
    const lit = svg('path', { class: 'towns-lit' });
    const map = svg('svg', { viewBox: townViewBox(city, 3), preserveAspectRatio: 'xMidYMid meet' }, [
      svg('path', { class: 'plan-streets', d: streetsPath(city, city.segments.map((s) => s.id)) }),
      lit,
      ...(card.open ? [svg('circle', { class: 'towns-co', cx: String(co.x), cy: String(co.y), r: '2.4' })] : []),
    ]);
    const flag = el('span', { class: 'towns-flag' });
    const homes = el('b');
    const detail = el('span');
    const bar = el('i');
    const customers = el('b', { class: 'num' });
    const flow = el('b', { class: 'num' });
    const troubleText = el('span');
    const trouble = el('p', { class: 'towns-trouble', attrs: { hidden: '' } }, [pic('warn'), troubleText]);
    const go = el('button', { class: `btn towns-go${card.open ? '' : ' sheet-primary'}`, attrs: { type: 'button', 'data-testid': `town-go-${card.id}` }, on: { click: () => (card.open ? this.visit(card.id) : void this.buy(card.id)) } });
    const root = el('li', { class: `towns-card${card.open ? '' : ' is-next'}${card.here ? ' is-here' : ''}`, attrs: { 'data-town': String(card.id) } }, [
      el('div', { class: 'towns-map', attrs: { 'aria-hidden': 'true' } }, [map as unknown as HTMLElement]),
      el('div', { class: 'towns-about' }, [
        el('h3', {}, [card.name, flag]),
        el('p', { class: 'towns-homes' }, [homes, ' ', detail]),
        card.open ? el('span', { class: 'towns-bar', attrs: { 'aria-hidden': 'true' } }, [bar]) : null,
        card.open ? el('p', { class: 'towns-figures' }, [customers, ' ', flow]) : null,
        trouble,
      ]),
      go,
    ]);
    this.dom?.of.set(card.id, { root, lit, litKey: '', flag, homes, detail, bar, customers, flow, trouble, troubleText, go });
    return root;
  }

  private fill(state: GameState, card: TownCard): void {
    const dom = this.dom?.of.get(card.id);
    if (!dom) return;
    setText(dom.flag, card.here ? 'You are here' : card.open ? '' : NEIGHBOR_SIZE[card.id] ?? '');
    setText(dom.homes, card.homes);
    setText(dom.detail, card.detail);
    if (card.open) {
      const [key, d] = inTown(state, card.id, () => {
        const lit: SegmentId[] = [...getService(state).litSegments];
        const now = `${lit.length}:${state.network.version}`;
        return [now, now === dom.litKey ? '' : streetsPath(state.city, lit)] as const;
      });
      if (key !== dom.litKey) {
        dom.litKey = key;
        dom.lit.setAttribute('d', d);
      }
      dom.bar.style.width = `${(card.share * 100).toFixed(1)}%`;
      setText(dom.customers, card.customers ?? '');
      setText(dom.flow, card.flow === null ? '' : `${card.flow} last month`);
      dom.flow.classList.toggle('is-losing', card.losing);
    }
    dom.trouble.hidden = card.trouble === null;
    setText(dom.troubleText, card.trouble ?? '');
    setText(dom.go, card.here ? 'On the map now' : card.open ? `Go to ${card.name}` : `Open for ${formatMoney(TOWN_OPEN_COST)}`);
    const off = card.here || !card.ok;
    if (dom.go.disabled !== off) dom.go.disabled = off;
  }

  private visit(id: number): void {
    const { state } = this.session;
    const name = townName(state, id);
    if (this.session.dispatch({ type: 'viewTown', town: id }).ok) this.toasts.show(`Now looking at ${name}.`, 'ok', undefined, { who: 'engineer', mood: 'friendly', pic: 'pin', text: name });
    this.close();
  }

  private async buy(id: number): Promise<void> {
    const { state } = this.session;
    const { name } = neighborCity(state, id);
    this.session.interrupt();
    const yes = await confirmDialog({
      title: `Open a central office in ${name}?`,
      detail: `It costs ${formatMoney(TOWN_OPEN_COST)}, then ${formatMoney(TOWN_SITE_PER_MONTH)} a month. Nothing is built there yet: you lay cable from the new central office, as you did in ${townName(state, 0)}. ${state.city.name} keeps running. Come back any time from Towns.`,
      facts: [
        { pic: 'cash', value: formatMoney(TOWN_OPEN_COST), cap: 'to open', label: 'to open' },
        { pic: 'bank', value: formatMoney(state.finance.cash - TOWN_OPEN_COST), cap: 'cash left', label: 'cash left' },
      ],
      who: 'engineer',
      mood: 'delighted',
      confirmLabel: 'Open it',
      cancelLabel: 'Not yet',
    });
    this.session.resume();
    // Another game may have come into play meanwhile.
    if (!yes || state !== this.session.state) return;
    const result = this.session.dispatch({ type: 'openTown', town: id });
    if (result.ok) {
      this.toasts.show(`Welcome to ${name}. Your central office is ready: lay cable from it to the first streets.`, 'ok', undefined, { who: 'engineer', mood: 'delighted', pic: 'co', text: `${name} is open` });
      this.close();
    } else {
      this.toasts.show(result.reason, false);
      this.refresh();
    }
  }
}

/** How the neighbors compare, by id. */
const NEIGHBOR_SIZE: Readonly<Record<number, string>> = Object.fromEntries(NEIGHBOR_TOWNS.map((t, i) => [t.id, ['Small', 'Medium', 'Big'][i] ?? '']));
