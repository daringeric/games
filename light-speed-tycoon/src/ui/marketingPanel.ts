// The Marketing window. The player sets what to spend a month and Belle does
// the rest (autoMarketing.ts), so there is no mix to keep checking: one dial
// and her switch, whether it is working, what she did lately, and who starts
// an area push (off, ask first, or Belle by herself). The mix itself, slider
// by slider (marketingMix.ts), and referral credits (referralCredits.ts) are
// folded away below for a player who would rather run it.
//
// Changes apply as they are made (they are free and undoable), except an area
// push, whose button names its price.

import { bestPush, pushKey } from '../sim/autoMarketing';
import type { PushIdea } from '../sim/autoMarketing';
import { homesToWin } from '../sim/advisor';
import { CUSTOMER_QUOTE_MONTHS, MARKETING_CHANNELS } from '../sim/balance';
import { formatDate } from '../sim/calendar';
import { customerAreas } from '../sim/customers';
import { channelSpec, costVerdict, currentMix, customerWorth, marketingImpact, marketingReport } from '../sim/marketing';
import { cornerName } from '../sim/streets';
import type { AdviceAction, CabinetId, GameState, PushMode, SpendReason } from '../sim/types';
import { AreaCampaigns, campaignLengthWords, startPush } from './areaCampaigns';
import { belleSays, BUDGET_STOPS, deedLine, marketerSays, moreWouldPay, pushWords, reasonNow, spendingWords } from './belleWords';
import { CAST, faceEl } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import { formatMoney, formatNumber, plural } from './format';
import { addExplain, capEl, pic } from './glance';
import { MixSliders, stopOf } from './marketingMix';
import type { Toasts } from './overlays';
import { ReferralCredits } from './referralCredits';
import type { GameSession } from './session';
import { titleIn } from './townMap';

/** Real time between forecasts while the clock runs, ms (each plays months forward). */
const QUOTE_REFRESH_MS = 1_000;
/** Things Belle did, shown at once. */
const DEEDS_SHOWN = 4;

const PUSH_CHOICES: readonly { mode: PushMode; name: string }[] = [
  { mode: 'off', name: 'Off' },
  { mode: 'ask', name: 'Ask me first' },
  { mode: 'auto', name: 'Automatic' },
];

/** Where an amount sits on the dial, 0..1. */
export function dialAt(dollars: number): number {
  const above = BUDGET_STOPS.findIndex((stop) => stop >= dollars);
  if (above === -1) return 1;
  if (above === 0) return 0;
  const low = BUDGET_STOPS[above - 1]!;
  return (above - 1 + (dollars - low) / (BUDGET_STOPS[above]! - low)) / (BUDGET_STOPS.length - 1);
}

/** What the panel should open at: one area's push, or a part of it. */
export interface MarketingFocus {
  cabinet?: CabinetId;
  section?: 'areas' | 'referrals';
}

export interface MarketingPanelDeps {
  /** "Map" on an area: main.ts glides the map there. The sheet closes first. */
  showMe(action: AdviceAction): void;
}

/** A part of the window that folds away behind a button. */
class Fold {
  readonly button: HTMLButtonElement;
  readonly body: HTMLElement;

  constructor(
    readonly names: { show: string; hide: string },
    id: string,
    children: Node[],
    private readonly onOpen: () => void,
  ) {
    this.body = el('div', { class: 'marketing-fold', attrs: { id, hidden: '' } }, children);
    this.button = el('button', { class: 'btn marketing-show', attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': id }, on: { click: () => this.set(this.body.hidden) } }, [names.show]);
  }

  get open(): boolean {
    return !this.body.hidden;
  }

  set(open: boolean): void {
    this.body.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
    setText(this.button, open ? this.names.hide : this.names.show);
    if (open) this.onOpen();
  }
}

interface Dom {
  face: HTMLElement;
  says: HTMLElement;
  saysKey: string;
  spendCap: HTMLElement;
  amount: HTMLElement;
  dial: HTMLInputElement;
  now: HTMLElement;
  runs: HTMLButtonElement;
  impact: HTMLElement;
  deeds: HTMLElement;
  deedsCard: HTMLElement;
  cols: HTMLElement;
  modes: Map<PushMode, HTMLButtonElement>;
  push: HTMLElement;
  pushKey: string;
  mixNow: HTMLElement;
  areasFold: Fold;
  mixFold: Fold;
  areas: AreaCampaigns;
  mix: MixSliders;
  referrals: ReferralCredits;
}

export class MarketingPanel {
  private sheet: Sheet | null = null;
  private dom: Dom | null = null;
  private seen = { state: null as GameState | null, town: -1, revision: -1, at: -Infinity };
  /** The budget as the dial has it while it is being moved. */
  private draft: number | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly deps: MarketingPanelDeps,
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Open the panel, at one area or part of it when given. */
  open(focus: MarketingFocus = {}): void {
    if (!this.sheet?.isOpen) this.build();
    const { dom } = this;
    if (!dom) return;
    let at: HTMLElement | null = null;
    if (focus.cabinet !== undefined || focus.section === 'areas') {
      dom.areasFold.set(true);
      at = focus.cabinet === undefined ? dom.areas.root : dom.areas.rowOf(focus.cabinet);
    } else if (focus.section === 'referrals') {
      dom.mixFold.set(true);
      at = dom.referrals.root;
    }
    if (!at) return;
    at.scrollIntoView({ block: focus.section === 'areas' ? 'start' : 'center' });
    at.classList.add('marketing-flash');
  }

  /** Every frame, from main.ts: figures follow the game while the panel is open. */
  update(session: GameSession): void {
    if (!this.isOpen || !this.dom) return;
    const replaced = session.state !== this.seen.state || session.state.town !== this.seen.town;
    if (!replaced && session.revision === this.seen.revision) return;
    if (!replaced && performance.now() - this.seen.at < QUOTE_REFRESH_MS) return;
    if (replaced) {
      this.draft = null;
      this.dom.mix.reset();
    }
    this.refresh();
  }

  private build(): void {
    const sheet = openSheet({
      title: titleIn(this.session.state, 'Marketing'),
      className: 'marketing',
      page: 'marketing',
      onClose: () => {
        if (this.sheet === sheet) {
          this.sheet = null;
          this.dom = null;
          this.draft = null;
        }
      },
    });
    this.sheet = sheet;
    addExplain(sheet);

    const face = el('span', { class: 'host-face' });
    const says = el('p', { class: 'host-says' });
    const spendCap = capEl('');
    const amount = el('b', { class: 'num marketing-budget-amount' });
    const dial = el('input', { class: 'marketing-slider marketing-dial', attrs: { type: 'range', min: '0', max: String(BUDGET_STOPS.length - 1), step: '1', 'aria-label': 'Marketing budget, dollars a month' } });
    dial.addEventListener('input', () => {
      this.draft = BUDGET_STOPS[Number(dial.value)] ?? 0;
      this.drawBudget();
    });
    dial.addEventListener('change', () => this.setBudget());
    const now = el('p', { class: 'marketing-now', attrs: { 'aria-live': 'polite' } });
    const runs = el('button', { class: 'marketing-toggle', attrs: { type: 'button', role: 'switch', 'data-testid': 'belle-runs' }, on: { click: () => this.flipRuns() } }, [el('span', { class: 'marketing-toggle-track', attrs: { 'aria-hidden': 'true' } }, [el('i')]), 'Belle runs it']);
    const budget = el('section', { class: 'marketing-card marketing-budget', attrs: { 'aria-label': 'Budget' } }, [
      el('div', { class: 'marketing-card-head' }, [el('div', { class: 'marketing-spend-up-to' }, [spendCap, el('span', {}, [amount, ' ', capEl('a month')])]), runs]),
      dial,
      now,
      el('p', { class: 'marketing-words words', text: 'With Belle running it, this is the most she may spend. Each month she spends only what should bring in more than it costs, moves money to what works here, and leaves the rest in the bank.' }),
    ]);

    const impact = el('div', { class: 'marketing-impact' });
    const deeds = el('ul', { class: 'marketing-deeds' });
    const deedsCard = el('section', { class: 'marketing-card', attrs: { 'aria-label': 'What Belle did' } }, [el('h3', { text: 'What Belle did' }), deeds]);
    const cols = el('div', { class: 'marketing-cols' }, [
      el('section', { class: 'marketing-card', attrs: { 'aria-label': 'Is it working?' } }, [
        el('h3', { text: 'Is it working?' }),
        impact,
        el('p', { class: 'marketing-words words', text: 'Customers who joined because of ads and area pushes. A few of them would have found you later on their own.' }),
      ]),
      deedsCard,
    ]);

    const modes = new Map<PushMode, HTMLButtonElement>();
    const choices = el('div', { class: 'marketing-modes', attrs: { role: 'radiogroup', 'aria-label': 'Area pushes' } });
    for (const { mode, name } of PUSH_CHOICES) {
      const button = el('button', { class: 'btn marketing-mode', text: name, attrs: { type: 'button', role: 'radio', 'data-mode': mode }, on: { click: () => this.setPushes(mode), keydown: (e) => this.modeKey(e as KeyboardEvent, mode) } });
      modes.set(mode, button);
      choices.append(button);
    }
    const push = el('div', { class: 'marketing-push-now', attrs: { 'aria-live': 'polite' } });

    const again = () => this.refresh();
    const areas = new AreaCampaigns(this.session, this.toasts, (action) => this.show(action), again);
    const areasFold = new Fold({ show: 'Show all areas', hide: 'Hide areas' }, 'marketing-areas', [areas.root], again);
    const pushes = el('section', { class: 'marketing-card', attrs: { 'aria-label': 'Area pushes' } }, [
      el('div', { class: 'marketing-card-head' }, [el('div', { class: 'marketing-name' }, [el('h3', { text: 'Area pushes' }), capEl(`a team knocks on every door in one area for ${campaignLengthWords()}`)]), choices]),
      push,
      el('p', { class: 'marketing-words words', text: 'A door-to-door push in one area, then the boost fades. Best right after an area goes live.' }),
      areasFold.button,
      areasFold.body,
    ]);

    const mix = new MixSliders(this.session, this.toasts, again);
    const referrals = new ReferralCredits(this.session, this.toasts, again);
    const mixNow = capEl('');
    const mixFold = new Fold({ show: 'Show', hide: 'Hide' }, 'marketing-mix', [mix.root, referrals.root], again);
    const mixCard = el('section', { class: 'marketing-card', attrs: { 'aria-label': 'The mix' } }, [
      el('div', { class: 'marketing-card-head' }, [el('div', { class: 'marketing-name' }, [el('h3', { text: 'The mix' }), mixNow]), mixFold.button]),
      mixFold.body,
    ]);

    sheet.body.append(
      el('div', { class: 'host' }, [face, el('div', { class: 'host-bubble' }, [says, capEl(`${CAST.care.name}, marketing`)])]),
      budget,
      cols,
      pushes,
      mixCard,
    );
    this.dom = { face, says, saysKey: '', spendCap, amount, dial, now, runs, impact, deeds, deedsCard, cols, modes, push, pushKey: '(not drawn)', mixNow, areasFold, mixFold, areas, mix, referrals };
    this.refresh();
  }

  /** Every figure from the game as it stands. */
  private refresh(): void {
    const { dom } = this;
    if (!dom) return;
    const { state } = this.session;
    this.seen = { state, town: state.town, revision: this.session.revision, at: performance.now() };
    const { orders, log } = state.marketing;
    const why = reasonNow(state);
    const homes = homesToWin(state);
    const more = homes.lit && !homes.few && (!orders.runs || why === 'full') && moreWouldPay(state);
    const says = orders.runs ? belleSays(state.sales.marketingPerMonth, orders, why, more) : marketerSays(marketingReport(state), { ...homes, more });
    const saysKey = `${says.mood}|${says.text}`;
    if (saysKey !== dom.saysKey) {
      dom.saysKey = saysKey;
      dom.face.replaceChildren(faceEl('care', says.mood, 'face-lg'));
      setText(dom.says, says.text);
    }
    this.drawBudget(why);
    this.drawImpact(state);

    dom.deedsCard.hidden = log.length === 0;
    dom.cols.classList.toggle('is-single', log.length === 0);
    const lines = log.slice(-DEEDS_SHOWN).reverse().map((deed) => deedLine(state, deed));
    dom.deeds.replaceChildren(...lines.map((d) => el('li', {}, [el('time', { text: d.when }), el('span', { text: d.text })])));

    this.drawPushes(state);
    const { gameOver } = state;
    for (const control of [dom.dial, dom.runs, ...dom.modes.values()]) control.disabled = gameOver !== null;

    const mix = currentMix(state);
    const funded = MARKETING_CHANNELS.filter((c) => mix[c.id] > 0).sort((a, b) => mix[b.id] - mix[a.id]);
    const name = (id: (typeof MARKETING_CHANNELS)[number]['id']) => channelSpec(id).name.toLowerCase();
    setText(dom.mixNow, funded.length > 0 ? funded.map((c) => `${name(c.id)} ${formatMoney(mix[c.id])}`).join(', ') : `${MARKETING_CHANNELS.map((c) => name(c.id)).join(', ')}: move the sliders yourself`);
    if (dom.areasFold.open) dom.areas.update(state);
    if (dom.mixFold.open) {
      dom.mix.update(state);
      dom.referrals.update(state);
    }
  }

  /** The dial: what may be spent, and what is. */
  private drawBudget(why?: SpendReason): void {
    const { dom } = this;
    if (!dom) return;
    const { state } = this.session;
    const { orders } = state.marketing;
    const spending = state.sales.marketingPerMonth;
    const budget = this.draft ?? orders.budget;
    setText(dom.spendCap, orders.runs ? 'Spend up to' : 'Spend');
    setText(dom.amount, formatMoney(budget));
    if (this.draft === null) dom.dial.value = String(stopOf(budget, BUDGET_STOPS));
    dom.dial.style.setProperty('--at', String(dialAt(budget)));
    dom.dial.style.setProperty('--now', String(orders.runs ? Math.min(dialAt(spending), dialAt(budget)) : dialAt(budget)));
    dom.dial.setAttribute('aria-valuetext', `${formatMoney(budget)} a month`);
    dom.runs.setAttribute('aria-checked', String(orders.runs));
    if (this.draft !== null) setText(dom.now, orders.runs ? 'Let go, and Belle plans the month again.' : 'Let go to set it.');
    else if (why) setText(dom.now, spendingWords(spending, orders, why));
  }

  private drawImpact(state: GameState): void {
    const { impact } = this.dom!;
    const total = marketingImpact(state);
    const stat = (value: string, words: string, tone = '') => el('div', { class: 'marketing-stat' }, [el('b', { class: `num ${tone}`.trim(), text: value }), ' ', capEl(words)]);
    if (total.months === 0 || total.spend === 0) {
      impact.replaceChildren(el('p', { class: 'marketing-empty', text: total.months === 0 ? 'The first results come at the end of the month.' : 'Nothing spent yet, so nothing to show.' }));
      return;
    }
    const verdict = costVerdict(state, total.costPerCustomer);
    const tone = verdict === 'poor' ? 'tone-bad' : verdict === 'fair' ? '' : 'tone-good';
    impact.replaceChildren(
      capEl(total.months >= CUSTOMER_QUOTE_MONTHS ? `last ${CUSTOMER_QUOTE_MONTHS} months` : `last ${plural(total.months, 'month')}`),
      el('div', { class: 'marketing-stats' }, [
        stat(`+${formatNumber(Math.round(total.customers))}`, 'customers brought in', 'tone-good'),
        stat(total.costPerCustomer === null ? '–' : formatMoney(total.costPerCustomer), 'what each one cost', tone),
        stat(formatMoney(Math.round(customerWorth(state))), 'what each one brings in a year'),
      ]),
    );
  }

  private drawPushes(state: GameState): void {
    const dom = this.dom!;
    const { orders } = state.marketing;
    for (const [mode, button] of dom.modes) {
      const on = mode === orders.pushes;
      button.setAttribute('aria-checked', String(on));
      button.tabIndex = on ? 0 : -1;
    }
    const running = customerAreas(state).filter((a) => a.campaign !== null && state.day < a.campaign.endDay);
    const lines: string[] = [];
    const [first] = running;
    if (running.length === 1 && first?.campaign) lines.push(`One is running at ${cornerName(state.city, first.node)} until ${formatDate(first.campaign.endDay)}.`);
    else if (running.length > 1) lines.push(`${running.length} are running now.`);
    const idea = orders.pushes === 'off' ? null : bestPush(state);
    if (orders.pushes === 'off') lines.push('Nobody starts one but you, from the list of areas.');
    else if (orders.pushes === 'auto') lines.push(orders.budget === 0 ? 'Belle needs a budget to start one.' : orders.runs ? 'Belle starts one when it should pay for itself, out of the budget.' : 'Belle starts one when it should pay for itself. It costs extra, on top of the mix.');
    else if (!idea) lines.push(running.length > 0 ? 'No other area is worth one right now.' : 'No area is worth one right now. Belle asks when one is.');
    const ask = orders.pushes === 'ask' ? idea : null;
    const text = ask ? pushWords(state, ask) : '';
    const key = JSON.stringify([lines, ask?.quote.cabinet ?? null, text, state.finance.cash >= (ask?.quote.cost ?? 0)]);
    if (key === dom.pushKey) return;
    dom.pushKey = key;
    // Whatever had the focus may go: the choice above keeps it.
    const held = dom.push.contains(document.activeElement);
    dom.push.replaceChildren(
      ...lines.map((line) => el('p', { class: 'marketing-now', text: line })),
      ...(ask ? [this.pushRow(state, ask, text)] : []),
    );
    if (held) dom.modes.get(orders.pushes)?.focus({ preventScroll: true });
  }

  /** The push Belle suggests: where, what it should bring, and go or not now. */
  private pushRow(state: GameState, { node, quote }: PushIdea, text: string): HTMLElement {
    const place = cornerName(state.city, node);
    return el('div', { class: 'marketing-proposal', attrs: { 'data-testid': 'push-proposal' } }, [
      pic('doorToDoor', 'pic pic-lg'),
      el('div', { class: 'marketing-name' }, [el('h4', { text: place }), capEl(text)]),
      el('button', { class: 'btn marketing-map', attrs: { type: 'button', title: 'Show me', 'aria-label': `Show me ${place} on the map` }, on: { click: () => this.show({ kind: 'focusCabinet', cabinet: quote.cabinet }) } }, [pic('pin'), capEl('Map')]),
      el('button', { class: 'btn marketing-later', text: 'Not now', attrs: { type: 'button' }, on: { click: () => this.later(quote.cabinet) } }),
      el('button', { class: 'btn primary marketing-go', text: 'Go', attrs: { type: 'button', 'aria-label': `Start an area push at ${place} for ${formatMoney(quote.cost)}` }, on: { click: () => this.go(quote.cabinet) } }),
    ]);
  }

  private show(action: AdviceAction): void {
    this.sheet?.aside();
    this.deps.showMe(action);
  }

  private go(cabinet: CabinetId): void {
    startPush(this.session, this.toasts, cabinet);
    this.refresh();
  }

  private later(cabinet: CabinetId): void {
    this.session.dispatch({ type: 'snoozeAdvice', key: pushKey(cabinet) });
    this.refresh();
  }

  private setBudget(): void {
    const perMonth = this.draft;
    this.draft = null;
    if (perMonth !== null) {
      const result = this.session.dispatch({ type: 'setMarketing', perMonth });
      if (!result.ok) this.toasts.show(`Marketing not changed: ${result.reason}`, false, 'marketing', { who: 'care', mood: 'worried', pic: 'stop', text: "Can't change" });
    }
    this.refresh();
  }

  private flipRuns(): void {
    this.session.dispatch({ type: 'setMarketingOrders', runs: !this.session.state.marketing.orders.runs });
    this.refresh();
  }

  private setPushes(pushes: PushMode): void {
    this.session.dispatch({ type: 'setMarketingOrders', pushes });
    this.refresh();
  }

  /** Arrow keys move the choice, as in any set of radio buttons. */
  private modeKey(e: KeyboardEvent, mode: PushMode): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const at = PUSH_CHOICES.findIndex((c) => c.mode === mode);
    const next = PUSH_CHOICES[(at + step + PUSH_CHOICES.length) % PUSH_CHOICES.length]!.mode;
    this.setPushes(next);
    this.dom?.modes.get(next)?.focus();
  }
}
