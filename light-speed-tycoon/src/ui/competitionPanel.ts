// The Competition window: who every home gets its internet from, each company's
// offer beside yours, what is rumored to come, and what you can do about it
// (competition.ts has the words, competition.css the looks). It opens from
// Rex, from Customers and from Pricing, and follows the game while it is open.

import { quotePayoffs } from '../sim/customers';
import { BUNDLE_PAYOFF_COST } from '../sim/balance';
import type { GameState, PayoffQuote } from '../sim/types';
import { CAST, faceEl } from './cast';
import { answerRows, bundlesSold, newsRows, offerRows, PAYOFF_WHAT, payoffLook, rexSays, speedWords } from './competition';
import type { AnswerId, OfferRow } from './competition';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { horizonWords, worthEl } from './customersPanel';
import { el, setText } from './dom';
import { formatMoney, formatNumber, formatPercent } from './format';
import { capEl, factEl, pic } from './glance';
import { ignoreOpeningTap } from './mapPanel';
import type { Toasts } from './overlays';
import { providerBar } from './providers';
import type { GameSession } from './session';
import { titleIn } from './townMap';

export interface CompetitionLinks {
  /** Color every home on the map by the company it chose. */
  map(): void;
  /** The window (or card) an answer is made in. */
  answer(id: AnswerId): void;
}

/** What paying off bundles is worth plays a year forward twice: worked out again at most this often while the game runs. */
const QUOTE_MS = 1_000;

interface Dom {
  face: HTMLElement;
  says: HTMLElement;
  split: HTMLElement;
  offers: HTMLElement;
  news: HTMLElement;
  payoffs: HTMLElement;
  toggle: HTMLButtonElement;
  onOff: HTMLElement;
  payoffFacts: HTMLElement;
  payoffText: HTMLElement;
  answers: HTMLElement;
}

export class CompetitionPanel {
  private sheet: Sheet | null = null;
  private dom: Dom | null = null;
  private seen = { state: null as GameState | null, revision: -1 };
  private quote: { at: number; value: PayoffQuote } | null = null;
  private readonly drawn = new Map<HTMLElement, string>();

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly links: CompetitionLinks,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  open(): void {
    if (!this.isOpen) this.build();
  }

  /** Every frame, from main.ts. */
  update(session: GameSession): void {
    if (!this.isOpen || !this.dom) return;
    if (session.state === this.seen.state && session.revision === this.seen.revision) return;
    this.refresh();
  }

  private build(): void {
    const sheet = openSheet({
      title: titleIn(this.session.state, 'Competition'),
      className: 'rivals',
      page: 'rivals',
      onClose: () => {
        if (this.sheet !== sheet) return;
        this.sheet = null;
        this.dom = null;
        this.quote = null;
        this.drawn.clear();
      },
    });
    this.sheet = sheet;
    sheet.dialog.dataset['testid'] = 'competition';
    ignoreOpeningTap(sheet.dialog)();

    const section = (name: string, cls: string, head: Node, ...children: Node[]) => el('section', { class: `rivals-box ${cls}`, attrs: { 'aria-label': name } }, [el('h3', {}, [head, name]), ...children]);
    const face = el('span', { class: 'host-face' });
    const says = el('p', { class: 'host-says', attrs: { 'data-testid': 'rivals-says' } });
    const split = el('div');
    const map = el('button', { class: 'btn rivals-map', attrs: { type: 'button', 'data-testid': 'rivals-map' }, on: { click: () => { this.sheet?.aside(); this.links.map(); } } }, [pic('house'), 'Show on the map']);
    const offers = el('ul', { class: 'rivals-offers', attrs: { 'data-testid': 'rivals-offers' } });
    const news = el('ol', { class: 'rivals-news', attrs: { 'data-testid': 'rivals-news' } });
    const onOff = el('span');
    const toggle = el('button', { class: 'marketing-toggle', attrs: { type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-label': 'Pay off cable bundles', 'data-testid': 'rivals-payoffs' }, on: { click: () => this.flip() } }, [
      el('span', { class: 'marketing-toggle-track', attrs: { 'aria-hidden': 'true' } }, [el('i')]),
      onOff,
    ]);
    const payoffFacts = el('div', { class: 'facts' });
    const payoffText = el('p', { class: 'rivals-words' });
    const payoffs = el('div', { class: 'rivals-payoffs' }, [pic('tv', 'pic pic-lg'), el('div', { class: 'rivals-payoffs-name' }, [el('h4', { text: 'Pay off cable bundles' }), capEl(PAYOFF_WHAT)]), toggle, payoffFacts, payoffText]);
    const answers = el('ul', { class: 'rivals-answers' });

    sheet.body.append(
      el('div', { class: 'host' }, [face, el('div', { class: 'host-bubble' }, [says, capEl(`${CAST.rival.name}, ${CAST.rival.job.toLowerCase()}`)])]),
      section('Who homes chose', 'rivals-split', pic('house'), split, map),
      section('What each one sells', 'rivals-sell', pic('tag'), offers),
      el('div', { class: 'rivals-cols' }, [section('Word around town', 'rivals-word', pic('megaphone'), news), section('What you can do', 'rivals-do', pic('bulb'), payoffs, answers)]),
    );
    this.dom = { face, says, split, offers, news, payoffs, toggle, onOff, payoffFacts, payoffText, answers };
    this.refresh();
  }

  /** Replace what `node` holds only when `value`, all it is drawn from, changed. */
  private draw(node: HTMLElement, value: unknown, build: () => Node[]): void {
    const key = JSON.stringify(value);
    if (this.drawn.get(node) === key) return;
    this.drawn.set(node, key);
    node.replaceChildren(...build());
  }

  private refresh(): void {
    const { dom } = this;
    if (!dom) return;
    const { state } = this.session;
    if (state !== this.seen.state) this.quote = null;
    this.seen = { state, revision: this.session.revision };

    const says = rexSays(state);
    this.draw(dom.face, says.mood, () => [faceEl('rival', says.mood, 'face-lg')]);
    setText(dom.says, says.text);

    const offers = offerRows(state);
    this.draw(dom.split, offers.map((r) => r.homes), () => [providerBar(state)]);
    this.draw(dom.offers, offers, () => offers.map(offerEl));

    const news = newsRows(state);
    this.draw(dom.news, news, () => news.map((n) => el('li', { class: n.rumor ? 'is-rumor' : '', attrs: { 'data-key': n.key } }, [pic(n.pic), el('span', { class: 'rivals-news-words' }, [el('b', { text: n.text }), el('small', { text: n.rumor ? `Rumor. ${n.when}` : n.when })])])));

    dom.payoffs.hidden = !bundlesSold(state) && !state.customers.payoffs;
    if (!dom.payoffs.hidden) this.drawPayoffs(dom, state);
    const answers = answerRows(state);
    this.draw(dom.answers, answers, () =>
      answers.map((a) =>
        el('li', { class: 'rivals-answer' }, [
          pic(a.pic),
          el('span', { class: 'rivals-answer-words' }, [el('b', { text: a.title }), el('small', { text: a.text })]),
          el('button', { class: 'btn', text: a.button, attrs: { type: 'button', 'data-answer': a.id }, on: { click: () => { this.close(); this.links.answer(a.id); } } }),
        ]),
      ),
    );
  }

  private drawPayoffs(dom: Dom, state: GameState): void {
    const now = performance.now();
    if (!this.quote || now - this.quote.at >= QUOTE_MS) this.quote = { at: now, value: quotePayoffs(state) };
    const quote = this.quote.value;
    const look = payoffLook(state, quote);
    dom.toggle.setAttribute('aria-checked', String(look.on));
    dom.toggle.disabled = state.gameOver !== null;
    setText(dom.onOff, look.on ? 'On' : 'Off');
    setText(dom.payoffText, look.text);
    dom.payoffFacts.hidden = look.tied === 0;
    this.draw(dom.payoffFacts, [look.tied, quote], () => [
      factEl({ pic: 'house', value: formatNumber(look.tied), cap: look.tied === 1 ? 'home tied up' : 'homes tied up', label: 'homes on your streets tied to a cable bundle' }),
      factEl({ pic: 'coin', value: `${formatMoney(Math.round(quote.costPerMonth))}/mo`, cap: 'to pay them off', label: 'a month to pay them off' }),
      worthEl(quote.netValue, horizonWords()),
    ]);
  }

  private flip(): void {
    const on = !this.session.state.customers.payoffs;
    const result = this.session.dispatch({ type: 'setPayoffs', on });
    if (!result.ok) {
      this.toasts.show(`Bundles not changed: ${result.reason}`, false, 'payoffs', { who: 'care', mood: 'worried', pic: 'stop', text: 'Not changed' });
      return;
    }
    this.toasts.show(on ? `You pay off cable bundles now: ${formatMoney(BUNDLE_PAYOFF_COST)} for each home that switches` : 'You no longer pay off cable bundles', true, 'payoffs', { who: 'care', mood: on ? 'delighted' : 'friendly', pic: 'tv', text: on ? 'Cutting Rex’s cord!' : 'Bundle payoffs on hold' });
    this.refresh();
  }
}

function offerEl(row: OfferRow): HTMLElement {
  const cell = (cls: string, label: string, ...what: (Node | null)[]) => el('span', { class: `rivals-cell ${cls}` }, [...what, capEl(label)]);
  return el('li', { class: 'rivals-offer', attrs: { 'data-provider': row.id } }, [
    el('b', { class: 'rivals-name' }, [el('i', { attrs: { 'aria-hidden': 'true' } }), row.name]),
    cell('rivals-price', row.from ? 'a month and up' : 'a month', el('b', { class: 'num', text: row.price === null ? '–' : formatMoney(row.price) })),
    cell('rivals-down', row.from ? 'top download' : 'download', el('b', { class: 'num', text: speedWords(row.downMbps) })),
    cell('rivals-up', row.from ? 'top upload' : 'upload', el('b', { class: 'num', text: speedWords(row.upMbps) })),
    cell('rivals-homes', `${row.homes === 1 ? 'home' : 'homes'}, ${row.homes > 0 && row.share < 0.01 ? 'under 1%' : formatPercent(row.share)}`, el('b', { class: 'num', text: formatNumber(row.homes) })),
    el('p', { class: 'rivals-words', text: row.note }),
  ]);
}
