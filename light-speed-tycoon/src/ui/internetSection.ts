// The central-office window's internet part (officePanel.ts): how much of the
// circuits to the exchange the busiest hour uses, each circuit held or on its
// way, and the two sizes a provider will rent you. The words are worked out
// in internetStatus (pure); InternetSection draws them and updates in place.

import { INTERNET_CIRCUITS_MAX, INTERNET_INCLUDED_MBPS, INTERNET_NEARLY_FULL, INTERNET_OFFERS } from '../sim/balance';
import { circuitOffer, formatGbps, internetUse, isLive, quoteCancelCircuit, quoteCircuit, spareCircuit, suggestCircuit } from '../sim/internet';
import type { Circuit, CircuitOfferId, GameState } from '../sim/types';
import { confirmDialog } from './confirm';
import { el, setText } from './dom';
import { formatMoney, plural } from './format';
import { capEl, pic, shortProblem } from './glance';
import type { GlanceTone } from './glance';
import { annotateTerms } from './glossary';
import type { Toasts } from './overlays';
import type { GameSession } from './session';
import { refusalNews } from './tapFlag';

export interface InternetStatus {
  /** "0.85 / 1 Gbps" */
  figure: string;
  /** "85%" of what the live circuits carry. */
  percent: string;
  word: string;
  detail: string;
  tone: GlanceTone;
  level: 'ok' | 'nearly' | 'slow';
}

/** Days until the next circuit on order is live, or null with none. */
export function nextCircuitDays(state: GameState): number | null {
  const days = state.internet.circuits.filter((c) => !isLive(state, c)).map((c) => c.liveDay - state.day);
  return days.length > 0 ? Math.min(...days) : null;
}

export function internetStatus(state: GameState): InternetStatus {
  const { peakMbps, capacityMbps, share } = internetUse(state);
  const coming = nextCircuitDays(state);
  const more = coming === null ? '' : ` More arrives in ${plural(coming, 'day')}.`;
  const base = { figure: `${formatGbps(peakMbps).replace(' Gbps', '')} / ${formatGbps(capacityMbps)}`, percent: `${Math.round(share * 100)}%` };
  if (share > 1) return { ...base, level: 'slow', tone: 'bad', word: 'Too full: evenings are slow', detail: `Customers get unhappier every day it stays full.${more || ' Order more below.'}` };
  if (share >= INTERNET_NEARLY_FULL) return { ...base, level: 'nearly', tone: 'warn', word: 'Nearly full', detail: more ? more.trim() : 'Order more now: it takes weeks to arrive.' };
  return { ...base, level: 'ok', tone: 'good', word: 'Has room', detail: more.trim() };
}

const CAPTION = 'internet used at the busiest hour';

interface OfferDom {
  button: HTMLButtonElement;
  small: HTMLElement;
}

export class InternetSection {
  readonly root: HTMLElement;
  private readonly caption = capEl(CAPTION);
  private readonly figure = el('b', { class: 'num office-ports', attrs: { 'data-testid': 'net-use' } });
  private readonly word = el('span');
  private readonly bar = el('div', { class: 'net-bar', attrs: { 'aria-hidden': 'true' } }, [el('i', { class: 'has' }), el('i', { class: 'coming' }), el('i', { class: 'used' }), el('i', { class: 'limit' })]);
  private readonly detail = el('p', { class: 'office-words net-detail' });
  private readonly list = el('ul', { class: 'net-circuits', attrs: { 'data-testid': 'net-circuits', 'aria-label': 'Your circuits' } });
  private readonly offers = new Map<CircuitOfferId, OfferDom>();
  private listKey = '';

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    /** After an order or a circuit given up. */
    private readonly changed: () => void,
  ) {
    const buy = INTERNET_OFFERS.map((offer) => {
      const small = el('small', { class: 'num' });
      const size = formatGbps(offer.mbps);
      const button = el(
        'button',
        { class: 'btn office-add net-order', attrs: { type: 'button', 'data-testid': `net-order-${offer.id}` }, on: { click: () => this.order(offer.id) } },
        [
          el('span', { class: 'office-add-name' }, [`Add ${size}`, el('small', { text: `${offer.provider}, ${offer.days} days` })]),
          el('span', { class: 'net-price' }, [el('span', { class: 'num', text: `${formatMoney(offer.rent)}/mo` }), small]),
        ],
      );
      this.offers.set(offer.id, { button, small });
      return button;
    });
    this.root = el('section', { class: 'office-co office-net', attrs: { 'aria-label': 'Internet', 'data-testid': 'office-net' } }, [
      el('div', { class: 'office-have' }, [
        el('div', { class: 'office-line' }, [pic('globe', 'pic pic-big'), el('span', { class: 'stack' }, [this.figure, ' ', this.caption]), this.word]),
        this.bar,
        this.detail,
        this.list,
      ]),
      el('div', { class: 'office-buy' }, [...buy, el('p', { class: 'office-words' }, annotateTerms('Everything customers do online leaves town over your circuits to the exchange.'))]),
    ]);
  }

  update(state: GameState): void {
    const s = internetStatus(state);
    const { peakMbps, capacityMbps, orderedMbps } = internetUse(state);
    setText(this.figure, s.figure);
    setText(this.caption, state.towns.length > 0 ? `${CAPTION}, all towns together` : CAPTION);
    this.root.classList.toggle('is-slow', s.level === 'slow');
    this.word.className = `office-need tone-${s.tone}`;
    setText(this.word, s.word);
    setText(this.detail, s.detail);
    this.detail.hidden = s.detail === '';
    const full = Math.max(1, capacityMbps + orderedMbps, peakMbps);
    const pct = (mbps: number) => `${((100 * mbps) / full).toFixed(1)}%`;
    const [has, coming, used, limit] = [...this.bar.children] as HTMLElement[];
    has!.style.width = pct(capacityMbps);
    coming!.style.left = pct(capacityMbps);
    coming!.style.width = pct(orderedMbps);
    used!.style.width = pct(peakMbps);
    // Where what is live today ends, once the bar goes on past it.
    limit!.style.left = pct(capacityMbps);
    limit!.hidden = full <= capacityMbps;
    this.bar.dataset['level'] = s.level;

    const wanted = suggestCircuit(state);
    for (const [id, dom] of this.offers) {
      const quote = quoteCircuit(state, id);
      if (dom.button.disabled !== !quote.ok) dom.button.disabled = !quote.ok;
      dom.button.classList.toggle('is-needed', id === wanted);
      const [first] = quote.reasons;
      setText(dom.small, first === undefined ? `${formatMoney(quote.offer.setup)} setup` : state.internet.circuits.length >= INTERNET_CIRCUITS_MAX ? `${INTERNET_CIRCUITS_MAX} at most` : shortProblem(first).text);
      const tip = quote.reasons.join('; ');
      if (dom.button.title !== tip) dom.button.title = tip;
    }

    // Rebuilt only when what it says changes, so a button never vanishes under a press.
    const spare = spareCircuit(state)?.id ?? null;
    const rows = state.internet.circuits.map((c) => ({ c, days: isLive(state, c) ? 0 : c.liveDay - state.day, spare: c.id === spare }));
    const shape = JSON.stringify(rows.map((r) => [r.c.id, r.days > 0, r.spare]));
    if (shape !== this.listKey) {
      this.listKey = shape;
      this.list.replaceChildren(
        el('li', {}, [el('b', { class: 'num', text: formatGbps(INTERNET_INCLUDED_MBPS) }), el('span', { text: 'came with your CO' })]),
        ...rows.map(({ c, spare: extra }) => this.circuitRow(c, extra)),
      );
    }
    for (const { c, days } of rows) {
      const note = this.list.querySelector<HTMLElement>(`[data-circuit="${c.id}"] .net-note`);
      if (note && days > 0) setText(note, `arrives in ${plural(days, 'day')}`);
    }
  }

  private circuitRow(circuit: Circuit, spare: boolean): HTMLElement {
    const offer = circuitOffer(circuit.offer);
    const size = formatGbps(offer.mbps);
    const live = isLive(this.session.state, circuit);
    return el('li', { class: `${live ? '' : 'is-coming'}${spare ? ' is-spare' : ''}`, attrs: { 'data-circuit': String(circuit.id) } }, [
      el('b', { class: 'num', text: size }),
      el('span', { class: 'net-note', text: live ? `${offer.provider}, ${formatMoney(offer.rent)}/mo${spare ? '. You can do without it' : ''}` : '' }),
      el('button', { class: 'btn net-drop', text: live ? 'Give up' : 'Cancel', attrs: { type: 'button', 'aria-label': `${live ? 'Give up' : 'Cancel'} the ${size} circuit from ${offer.provider}` }, on: { click: () => void this.drop(circuit.id) } }),
    ]);
  }

  private order(id: CircuitOfferId): void {
    const offer = circuitOffer(id);
    const result = this.session.dispatch({ type: 'orderCircuit', offer: id });
    if (result.ok) {
      const size = formatGbps(offer.mbps);
      this.toasts.show(`${size} circuit ordered from ${offer.provider} for ${formatMoney(result.cost)}: live in ${plural(offer.days, 'day')}`, true, undefined, {
        who: 'engineer',
        mood: 'delighted',
        pic: 'globe',
        text: `${size} in ${plural(offer.days, 'day')}`,
      });
    } else {
      this.toasts.show(result.reason, false, undefined, refusalNews(result.reason, 'engineer'));
    }
    this.changed();
  }

  private async drop(id: number): Promise<void> {
    const { state } = this.session;
    const circuit = state.internet.circuits.find((c) => c.id === id);
    if (!circuit) return;
    const offer = circuitOffer(circuit.offer);
    const quote = quoteCancelCircuit(state, id);
    const live = isLive(state, circuit);
    const after = Math.round(quote.shareAfter * 100);
    const yes = await confirmDialog({
      title: live ? `Give up this ${formatGbps(offer.mbps)} circuit?` : `Cancel this ${formatGbps(offer.mbps)} order?`,
      detail:
        quote.shareAfter > 1
          ? `Heads up: dropping this puts peak evenings at ${after}%, so streams will stutter! You’d save ${formatMoney(quote.saves)}/mo (setup fee isn’t refunded), with ${formatGbps(quote.capacityAfter)} left.`
          : `Lightening the load saves ${formatMoney(quote.saves)}/mo (setup fee isn’t refunded). Your remaining ${formatGbps(quote.capacityAfter)} would run at ${after}% during peak hours.`,
      facts: [
        { pic: 'coin', value: `${formatMoney(quote.saves)}/mo`, cap: 'saved', label: 'saved', tone: 'good' },
        { pic: 'globe', value: `${after}%`, cap: 'full after', label: 'of your internet used after this', tone: quote.shareAfter > 1 ? 'bad' : quote.shareAfter >= INTERNET_NEARLY_FULL ? 'warn' : 'plain' },
      ],
      mood: quote.shareAfter > 1 ? 'alarmed' : 'thinking',
      confirmLabel: live ? 'Give it up' : 'Cancel the order',
      cancelLabel: 'Keep it',
    });
    if (!yes) return;
    const result = this.session.dispatch({ type: 'cancelCircuit', circuit: id });
    if (!result.ok) this.toasts.show(result.reason, false, undefined, refusalNews(result.reason, 'engineer'));
    this.changed();
    // Its button went with it: the keyboard carries on from the next thing here.
    if (document.activeElement === document.body) this.root.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }
}
