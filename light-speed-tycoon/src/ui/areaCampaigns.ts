// Every area with its area push, under the Marketing window's "Show all areas"
// (marketingPanel.ts): one row per cabinet with how many of its homes buy, how
// that has moved lately, what going door to door there would bring and whether it pays, the button that starts it,
// and the way to the area on the map. One area after another: a press never
// closes the panel, and a row never moves.
//
// areaRow and campaignOffer are pure (areaCampaigns.test.ts); AreaCampaigns
// draws them and updates in place, so a focused button stays focused.

import { CAMPAIGN_DAYS, CUSTOMER_QUOTE_MONTHS } from '../sim/balance';
import { formatDate } from '../sim/calendar';
import { AREA_TREND_MONTHS, customerAreas, quoteCampaign } from '../sim/customers';
import { cornerName } from '../sim/streets';
import type { AdviceAction, CabinetId, CampaignQuote, CustomerArea, GameState, MarketingOutcome } from '../sim/types';
import { el, setText } from './dom';
import { formatMoney, formatNumber, formatPercent, plural } from './format';
import { capEl, factEl, pic, ringEl } from './glance';
import type { GlanceTone } from './glance';
import type { Toasts } from './overlays';
import type { PictureId } from './pictures';
import type { GameSession } from './session';

/** How a month of a channel, or a campaign, turned out: a mark and a word. */
export const OUTCOMES: Readonly<Record<MarketingOutcome, { pic: PictureId; word: string }>> = {
  flop: { pic: 'flop', word: 'Flop' },
  weak: { pic: 'weak', word: 'Weak' },
  solid: { pic: 'solid', word: 'Solid' },
  hit: { pic: 'hit', word: 'Hit' },
};

/** "about 4 months": how long a campaign runs at full strength. */
export function campaignLengthWords(): string {
  return `about ${plural(Math.max(1, Math.round((CAMPAIGN_DAYS * 12) / 365)), 'month')}`;
}

/** An area as its row describes it (areaRow). */
export interface AreaRow {
  cabinet: CabinetId;
  /** The cabinet's corner. */
  place: string;
  passings: number;
  subscribed: number;
  takeRate: number | null;
  /** subscribed - subscribedBefore, or null when unknown. */
  trend: number | null;
  /** "447 homes · 21% are customers · lit 11 months" */
  facts: string;
  /** "+37 in 3 months", "No change in 3 months", "New" */
  trendText: string;
}

/** The campaign button of an area's row (campaignOffer). */
export interface CampaignOffer {
  /** ready: a press starts one. blocked: it says why not. running / resting: nothing to press for now. */
  state: 'ready' | 'blocked' | 'running' | 'resting';
  /** On the button: "$1,240", "Jun 3". */
  value: string;
  /** Under it: "start", "push ends", "next push". */
  cap: string;
  /** Customers it should bring ("+9", "<1"), or null while none can start. */
  brings: string | null;
  /** What each of them would cost ("$144"), or null when hardly anyone would come. */
  each: string | null;
  /** Whether they would earn that back. */
  pays: boolean;
  /** Share of the running campaign already gone, 0..1. */
  done: number;
  /** How the running one turned out, or null. */
  outcome: MarketingOutcome | null;
  /** The whole of it, for the tooltip, screen readers and the ? button. */
  text: string;
}

/** "Jun 3" */
const shortDate = (day: number): string => formatDate(day).replace(/, \d+$/, '');

const OUTCOME_SO_FAR: Readonly<Record<MarketingOutcome, string>> = { hit: "it's a hit!", solid: "it's going well.", weak: "it's off to a slow start.", flop: 'it flopped.' };

/** What the campaign button of an area says: the price, or when the running one ends, or when the next may start. Pure. */
export function campaignOffer(area: Pick<CustomerArea, 'campaign'>, quote: CampaignQuote, day: number, place: string): CampaignOffer {
  const none = { brings: null, each: null, pays: false, done: 0, outcome: null };
  const c = area.campaign;
  if (c !== null && day < c.endDay) {
    const done = Math.min(1, Math.max(0, (day - c.startDay) / (c.endDay - c.startDay)));
    return { ...none, state: 'running', value: shortDate(c.endDay), cap: 'push ends', done, outcome: c.outcome, text: `Area push at ${place}, running until ${formatDate(c.endDay)}: ${OUTCOME_SO_FAR[c.outcome]}` };
  }
  if (!quote.ok && quote.availableDay !== null && quote.availableDay > day) {
    return { ...none, state: 'resting', value: shortDate(quote.availableDay), cap: 'next push', text: `People at ${place} need a break first. The next area push can start ${formatDate(quote.availableDay)}.` };
  }
  const extra = Math.round(quote.extraSignups);
  const some = extra >= 1 && quote.costPerCustomer !== null;
  const gain = some
    ? `about ${plural(extra, 'more customer')} in ${plural(CUSTOMER_QUOTE_MONTHS, 'month')}, about ${formatMoney(quote.costPerCustomer!)} each. ${quote.pays ? 'Pays for itself.' : "Doesn't pay for itself."}`
    : `hardly anyone more in ${plural(CUSTOMER_QUOTE_MONTHS, 'month')}.`;
  const why = quote.ok ? '' : `${quote.reasons[0] ?? 'Not possible here now'}. `;
  return {
    ...none,
    state: quote.ok ? 'ready' : 'blocked',
    value: formatMoney(quote.cost),
    cap: 'start',
    brings: extra >= 1 ? `+${formatNumber(extra)}` : '<1',
    each: some ? formatMoney(quote.costPerCustomer!) : null,
    pays: some && quote.pays,
    text: `${why}Start an area push at ${place} for ${formatMoney(quote.cost)}: ${gain}`,
  };
}

/** "lit 11 months" / "lit this month". */
function litWords(months: number | null): string {
  if (months === null) return 'not lit yet';
  return months < 1 ? 'lit this month' : `lit ${plural(months, 'month')}`;
}

/** An area row: its corner, homes, share signed, months lit and trend. Pure. */
export function areaRow(state: GameState, area: CustomerArea): AreaRow {
  const trend = area.subscribedBefore === null ? null : area.subscribed - area.subscribedBefore;
  const span = plural(AREA_TREND_MONTHS, 'month');
  const share = area.takeRate === null ? 'nobody to sell to yet' : `${formatPercent(area.takeRate)} are customers`;
  return {
    cabinet: area.cabinet,
    place: cornerName(state.city, area.node),
    passings: area.passings,
    subscribed: area.subscribed,
    takeRate: area.takeRate,
    trend,
    facts: `${plural(area.passings, 'home')} · ${share} · ${litWords(area.monthsLit)}`,
    trendText: trend === null ? 'New' : trend === 0 ? `No change in ${span}` : `${trend > 0 ? '+' : '-'}${formatNumber(Math.abs(trend))} in ${span}`,
  };
}

/** Belle says how a campaign started here turned out. */
function campaignToast(toasts: Toasts, place: string, cost: number, outcome: MarketingOutcome): void {
  const good = outcome === 'hit' || outcome === 'solid';
  const { pic: picture, word } = OUTCOMES[outcome];
  const said =
    outcome === 'hit'
      ? 'Ringing off the hook!'
      : outcome === 'solid'
        ? 'Great reception out there!'
        : outcome === 'weak'
          ? 'Tough crowd on that block'
          : 'Nobody answered the door';
  toasts.show(`Area push started at ${place} for ${formatMoney(cost)}: ${word.toLowerCase()}`, good ? true : 'warn', 'campaign', {
    who: 'care',
    mood: outcome === 'hit' ? 'delighted' : good ? 'friendly' : 'worried',
    pic: picture,
    text: said,
  });
}

/** Start an area push, and say how it went. Whether it started. */
export function startPush(session: GameSession, toasts: Toasts, cabinet: CabinetId): boolean {
  const result = session.dispatch({ type: 'runCampaign', cabinet });
  if (!result.ok) {
    toasts.show(`No area push: ${result.reason}`, false, 'campaign', { who: 'care', mood: 'worried', pic: 'stop', text: 'No area push' });
    return false;
  }
  const area = customerAreas(session.state).find((a) => a.cabinet === cabinet);
  campaignToast(toasts, area ? cornerName(session.state.city, area.node) : 'one of your areas', result.cost, area?.campaign?.outcome ?? 'solid');
  return true;
}

interface AreaDom {
  root: HTMLElement;
  share: HTMLElement;
  place: HTMLElement;
  view: HTMLElement;
  words: HTMLElement;
  push: HTMLButtonElement;
  value: HTMLElement;
  cap: HTMLElement;
  show: HTMLButtonElement;
  offer: CampaignOffer | null;
  key: string;
}

export class AreaCampaigns {
  readonly root: HTMLElement;
  private readonly list = el('ul', { class: 'marketing-areas' });
  private readonly empty = el('p', { class: 'marketing-empty', text: 'No lit areas yet: place a cabinet where your fiber reaches homes.' });
  private readonly rows = new Map<CabinetId, AreaDom>();

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    /** "Map" on a row: the panel closes and the map goes there. */
    private readonly show: (action: AdviceAction) => void,
    /** After a campaign starts. */
    private readonly changed: () => void,
  ) {
    this.root = el('div', { class: 'marketing-campaigns', attrs: { 'data-section': 'areas' } }, [this.empty, this.list]);
  }

  /** The row of this area, if it has one. */
  rowOf(cabinet: CabinetId): HTMLElement | null {
    return this.rows.get(cabinet)?.root ?? null;
  }

  update(state: GameState): void {
    const areas = customerAreas(state);
    this.empty.hidden = areas.length > 0;
    for (const area of areas) {
      let row = this.rows.get(area.cabinet);
      if (!row) {
        row = this.rowDom(area.cabinet);
        this.rows.set(area.cabinet, row);
        this.list.append(row.root);
      }
      const view = areaRow(state, area);
      const offer = campaignOffer(area, quoteCampaign(state, area.cabinet), state.day, view.place);
      row.offer = offer;
      setText(row.place, view.place);
      setText(row.words, `${view.facts} · ${view.trendText}. ${offer.text}`);
      setText(row.value, offer.value);
      setText(row.cap, offer.cap);
      row.push.setAttribute('aria-label', offer.text);
      row.push.title = offer.text;
      row.push.dataset['state'] = offer.state;
      row.push.classList.toggle('is-worth', offer.state === 'ready' && offer.pays);
      // Still focusable: a press while one runs says when the next can start.
      row.push.setAttribute('aria-disabled', String(offer.state !== 'ready'));
      row.show.setAttribute('aria-label', `Show me ${view.place} on the map`);
      const key = JSON.stringify([view.passings, view.takeRate, view.trend, offer.brings, offer.each, offer.pays, offer.outcome, Math.round(offer.done * 40)]);
      if (key !== row.key) {
        row.key = key;
        this.draw(row, view, offer);
      }
    }
    const live = new Set(areas.map((a) => a.cabinet));
    for (const [id, row] of this.rows) {
      if (live.has(id)) continue;
      row.root.remove();
      this.rows.delete(id);
    }
  }

  private draw(row: AreaDom, view: AreaRow, offer: CampaignOffer): void {
    row.share.replaceChildren(view.takeRate === null ? pic('cabinet', 'pic pic-lg') : ringEl(view.takeRate, 'buy', `${formatPercent(view.takeRate)} are customers`));
    const facts: HTMLElement[] = [factEl({ pic: 'house', value: formatNumber(view.passings), cap: 'homes passed', label: 'homes' })];
    const { trend } = view;
    if (trend !== null && trend !== 0) {
      facts.push(factEl({ pic: trend > 0 ? 'join' : 'leave', value: `${trend > 0 ? '+' : '-'}${formatNumber(Math.abs(trend))}`, cap: trend > 0 ? 'joined lately' : 'left lately', label: `in ${plural(AREA_TREND_MONTHS, 'month')}`, tone: trend > 0 ? 'good' : 'bad' }));
    }
    if (offer.brings !== null) facts.push(factEl({ pic: 'megaphone', value: offer.brings, cap: 'a push brings', label: `with an area push, in ${plural(CUSTOMER_QUOTE_MONTHS, 'month')}` }));
    if (offer.each !== null) {
      const tone: GlanceTone = offer.pays ? 'good' : 'bad';
      facts.push(factEl({ pic: offer.pays ? 'solid' : 'flop', value: offer.each, cap: offer.pays ? 'each, pays off' : 'each, too costly', label: offer.pays ? 'each: pays for itself' : 'each: does not pay for itself', tone }));
    }
    if (offer.outcome !== null) {
      const { pic: picture, word } = OUTCOMES[offer.outcome];
      facts.push(
        factEl({ pic: picture, value: word, cap: 'push so far', label: 'area push' }),
        el('span', { class: 'marketing-run', attrs: { role: 'img', 'aria-label': `${formatPercent(offer.done)} done` } }, [el('i', { attrs: { style: `width:${offer.done * 100}%` } })]),
      );
    }
    row.view.replaceChildren(...facts);
  }

  private rowDom(cabinet: CabinetId): AreaDom {
    const share = el('div', { class: 'marketing-area-share' });
    const place = el('h4');
    const view = el('div', { class: 'marketing-area-view' });
    const words = el('p', { class: 'marketing-words words' });
    const value = el('b', { class: 'num' });
    const cap = capEl('');
    const push = el('button', { class: 'btn marketing-push', attrs: { type: 'button' }, on: { click: () => this.start(cabinet) } }, [pic('megaphone'), el('span', { class: 'stack' }, [value, ' ', cap])]);
    const show = el('button', { class: 'btn marketing-map', attrs: { type: 'button', title: 'Show me' }, on: { click: () => this.show({ kind: 'focusCabinet', cabinet }) } }, [pic('pin'), capEl('Map')]);
    const root = el('li', { class: 'marketing-area', attrs: { 'data-cabinet': String(cabinet) } }, [share, el('div', { class: 'marketing-area-main' }, [place, view, words]), push, show]);
    return { root, share, place, view, words, push, value, cap, show, offer: null, key: '' };
  }

  /** Start a campaign from its row. The panel stays open, so the next area is one press away. */
  private start(cabinet: CabinetId): void {
    const row = this.rows.get(cabinet);
    if (!row) return;
    const { offer } = row;
    if (offer && (offer.state === 'running' || offer.state === 'resting')) {
      this.toasts.show(offer.text, 'warn', 'campaign', { who: 'care', mood: 'explaining', pic: 'megaphone', text: `${offer.state === 'running' ? 'Runs until' : 'Next from'} ${offer.value}` });
      return;
    }
    if (startPush(this.session, this.toasts, cabinet)) this.changed();
  }
}
