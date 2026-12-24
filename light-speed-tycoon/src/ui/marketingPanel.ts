// The Marketing panel: everything that wins new customers. Where the
// marketing money goes and what each kind of it brought, referral credits
// (referralCredits.ts), and every area with a campaign for it
// (areaCampaigns.ts). The player mixes the channels and
// finds out which work in this town: every closed month each channel's result
// is a roll of its own odds (sim/marketing.ts), shown as a row of marks, with
// what a new customer cost and a word on whether that is worth it.
//
// Everything here comes from marketingReport and the quotes: what the player
// can know. The town's hidden taste, and the month under way, stay unsaid.
//
// Changes apply as they are made (they are free and undoable): a slider
// re-quotes while it moves and is sent when it is let go.

import { titleIn } from './townMap';
import { CUSTOMER_QUOTE_MONTHS, MARKETING_CHANNELS, MARKETING_MAX_PER_MONTH } from '../sim/balance';
import type { MarketingChannelSpec } from '../sim/balance';
import { homesToWin } from '../sim/advisor';
import { quoteMarketing, quoteMarketingMix } from '../sim/customers';
import { channelSpec, costVerdict, currentMix, marketingReport, mixTotal, suggestMix } from '../sim/marketing';
import type { AdviceAction, CabinetId, ChannelId, GameState, MarketingMix, MarketingMixQuote, MarketingOutcome, MarketingReport, MarketingVerdict } from '../sim/types';
import { AreaCampaigns, OUTCOMES } from './areaCampaigns';
import { CAST, faceEl } from './cast';
import type { Mood } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import { formatMoney, formatNumber, plural } from './format';
import { addExplain, capEl, factEl, flagEl, pic } from './glance';
import type { GlanceTone } from './glance';
import type { Toasts } from './overlays';
import { ReferralCredits } from './referralCredits';
import type { GameSession } from './session';

/** Real time between forecasts while the clock runs, ms (each plays months forward). */
const QUOTE_REFRESH_MS = 1_000;
/** Closed months of results shown per channel. */
export const RESULTS_SHOWN = 6;

/** The slider's stops, dollars a month: fine steps where a small company spends, coarse above. */
export const SPEND_STOPS: readonly number[] = [0, 100, 200, 300, 400, 500, 750, 1_000, 1_500, 2_000, 3_000, 4_000, 6_000, 8_000, 10_000, 15_000].filter((d) => d <= MARKETING_MAX_PER_MONTH);

/** What each kind of marketing is like, in a few words. */
export const CHANNEL_CAPS: Readonly<Record<ChannelId, string>> = {
  hangers: 'cheap, best on new streets',
  doorTeam: 'strong, costs more',
  mail: 'steady, few surprises',
  social: 'streaky, wears out fast',
  radio: 'the whole town at once',
  events: 'often flop, sometimes huge',
};

export const VERDICTS: Readonly<Record<MarketingVerdict, { word: string; tone: GlanceTone }>> = {
  // Belle says it once for all of them.
  new: { word: '', tone: 'plain' },
  great: { word: 'Great buy', tone: 'good' },
  good: { word: 'Good buy', tone: 'good' },
  fair: { word: 'So-so', tone: 'warn' },
  poor: { word: 'Waste', tone: 'bad' },
};

/** The stop nearest a budget (the default mix need not sit on one). */
export function stopOf(dollars: number): number {
  let best = 0;
  SPEND_STOPS.forEach((stop, i) => {
    if (Math.abs(stop - dollars) < Math.abs((SPEND_STOPS[best] ?? 0) - dollars)) best = i;
  });
  return best;
}

/** "+12", "+3.8", "0": customers a month as a row shows them. */
export function gainText(perMonth: number): string {
  if (!(perMonth >= 0.05)) return '0';
  return perMonth < 9.95 ? `+${perMonth.toFixed(1)}` : `+${formatNumber(Math.round(perMonth))}`;
}

export interface MarketerSays {
  mood: Mood;
  text: string;
  /** The channel it is about, or null. */
  channel: ChannelId | null;
}

/** What there is to win: homes that can buy (`lit`), whether few of them are left, and whether MORE_MONEY more a month would pay (`more`). */
export interface Prospects {
  lit: boolean;
  few: boolean;
  more: boolean;
}

/** The raise Belle weighs, dollars a month. */
const MORE_MONEY = 500;

/** Would MORE_MONEY more a month, on today's mix, sign customers at a good price? */
export function moreWouldPay(state: GameState): boolean {
  const now = quoteMarketing(state, state.sales.marketingPerMonth);
  const raised = quoteMarketing(state, state.sales.marketingPerMonth + MORE_MONEY);
  const extra = raised.extraPerMonth - now.extraPerMonth;
  if (!raised.ok || !(extra >= 0.05)) return false;
  const verdict = costVerdict(state, MORE_MONEY / extra);
  return verdict === 'great' || verdict === 'good';
}

/** What Belle makes of it in a few words: whether there is anyone to win, else the worst channel, whether more money would pay, or the best channel. Pure. */
export function marketerSays(report: MarketingReport, { lit, few, more }: Prospects = { lit: true, few: false, more: false }): MarketerSays {
  if (!lit) return { mood: 'explaining', text: 'Light a street first. Then we tell everyone!', channel: null };
  if (few) return { mood: 'explaining', text: 'Few homes left to win. Light new streets!', channel: null };
  const funded = report.channels.filter((c) => c.spend > 0);
  if (report.total.spend === 0) return { mood: 'friendly', text: 'Pick a few and see what sticks.', channel: null };
  const judged = funded.filter((c) => c.verdict !== 'new' && c.average !== null);
  const raise: MarketerSays = { mood: 'friendly', text: 'Lots of homes to win. More money would pay off.', channel: null };
  if (judged.length === 0 && more) return raise;
  if (judged.length === 0) return { mood: 'thinking', text: 'Give it a couple of months.', channel: null };
  const cost = (c: (typeof judged)[number]) => c.average?.costPerCustomer ?? Infinity;
  const byCost = [...judged].sort((a, b) => cost(a) - cost(b));
  const worst = byCost.at(-1)!;
  if (worst.verdict === 'poor') return { mood: 'worried', text: `${channelSpec(worst.channel).name}: money down the drain.`, channel: worst.channel };
  if (more) return raise;
  const tired = funded.find((c) => c.fatigue >= 0.6);
  if (tired) return { mood: 'thinking', text: `${channelSpec(tired.channel).name}: people are tired of it.`, channel: tired.channel };
  const best = byCost[0]!;
  return { mood: 'delighted', text: `${channelSpec(best.channel).name}: your best buy.`, channel: best.channel };
}

/** A channel's chances in words: "Flops 1 in 5, hits 1 in 4." Pure. */
export function oddsText(spec: Pick<MarketingChannelSpec, 'odds'>): string {
  const { flop, weak, solid, hit } = spec.odds;
  return `Each month: ${flop}% flop, ${weak}% weak, ${solid}% solid, ${hit}% hit.`;
}

interface ChannelDom {
  root: HTMLElement;
  slider: HTMLInputElement;
  amount: HTMLElement;
  gain: HTMLElement;
  results: HTMLElement;
  past: HTMLElement;
  resultsKey: string;
  verdict: HTMLElement;
  lately: HTMLElement;
  tired: HTMLElement;
  about: HTMLElement;
}

interface Dom {
  face: HTMLElement;
  says: HTMLElement;
  saysKey: string;
  spend: HTMLElement;
  gain: HTMLElement;
  each: HTMLElement;
  words: HTMLElement;
  left: HTMLElement;
  room: HTMLElement;
  pick: HTMLButtonElement;
  channels: Map<ChannelId, ChannelDom>;
  areas: AreaCampaigns;
  referrals: ReferralCredits;
}

/** What the panel should open at: one area's campaign, or a part of it. */
export interface MarketingFocus {
  cabinet?: CabinetId;
  section?: 'areas' | 'referrals';
}

export interface MarketingPanelDeps {
  /** "Map" on an area: main.ts glides the map there. The sheet closes first. */
  showMe(action: AdviceAction): void;
}

export class MarketingPanel {
  private sheet: Sheet | null = null;
  private dom: Dom | null = null;
  private seen = { state: null as GameState | null, revision: -1, at: -Infinity };
  /** The mix as the sliders have it while one is being dragged. */
  private draft: MarketingMix | null = null;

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
    const at = focus.cabinet !== undefined ? dom.areas.rowOf(focus.cabinet) : focus.section === 'referrals' ? dom.referrals.root : focus.section === 'areas' ? dom.areas.root : null;
    if (!at) return;
    at.scrollIntoView({ block: focus.section === 'areas' ? 'start' : 'center' });
    at.classList.add('marketing-flash');
  }

  /** Every frame, from main.ts: figures follow the game while the panel is open. */
  update(session: GameSession): void {
    if (!this.isOpen || !this.dom) return;
    const replaced = session.state !== this.seen.state;
    if (!replaced && session.revision === this.seen.revision) return;
    if (!replaced && performance.now() - this.seen.at < QUOTE_REFRESH_MS) return;
    if (replaced) this.draft = null;
    this.refresh();
  }

  private build(): void {
    const sheet = openSheet({
      title: titleIn(this.session.state, 'Marketing'),
      className: 'marketing',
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
    const spend = el('span');
    const gain = el('span');
    const each = el('span');
    const words = el('p', { class: 'marketing-words words' });
    // Fuller cabinets: what it takes to fit the new customers in.
    const left = el('span');
    const room = el('ul', { class: 'flags marketing-room' });
    const pick = el('button', { class: 'btn marketing-pick', attrs: { type: 'button', title: "Same budget, shifted to what's worked best so far", 'data-testid': 'marketing-pick' }, on: { click: () => this.useSuggestion() } }, [pic('bulb'), 'Move to what works']);
    const arrow = () => pic('arrow', 'pic marketing-arrow');
    const key = el(
      'p',
      { class: 'marketing-key', attrs: { 'aria-hidden': 'true' } },
      [el('span', { text: 'Each month:' }), ...(['flop', 'weak', 'solid', 'hit'] as const).map((o) => el('span', {}, [pic(OUTCOMES[o].pic), OUTCOMES[o].word]))],
    );
    const top = el('div', { class: 'marketing-top' }, [
      el('div', { class: 'host' }, [face, el('div', { class: 'host-bubble' }, [says, capEl(`${CAST.care.name}, ${CAST.care.job.toLowerCase()}`)]), pick]),
      el('div', { class: 'marketing-flow', attrs: { 'aria-live': 'polite' } }, [spend, arrow(), gain, arrow(), each]),
      room,
      words,
      el('div', { class: 'marketing-extra' }, [left, key]),
    ]);

    const channels = new Map<ChannelId, ChannelDom>();
    const list = el('ul', { class: 'marketing-channels' });
    for (const spec of MARKETING_CHANNELS) {
      const c = this.channelDom(spec);
      channels.set(spec.id, c);
      list.append(c.root);
    }

    const again = () => this.refresh();
    const referrals = new ReferralCredits(this.session, this.toasts, again);
    const areas = new AreaCampaigns(this.session, this.toasts, (action) => {
      this.close();
      this.deps.showMe(action);
    }, again);
    sheet.body.append(top, list, referrals.root, areas.root);
    this.dom = { face, says, saysKey: '', spend, gain, each, words, left, room, pick, channels, areas, referrals };
    this.refresh();
  }

  private channelDom(spec: MarketingChannelSpec): ChannelDom {
    const { id } = spec;
    const slider = el('input', {
      class: 'marketing-slider',
      attrs: { type: 'range', min: '0', max: String(SPEND_STOPS.length - 1), step: '1', 'aria-label': `${spec.name}, dollars a month`, 'data-channel': id },
    });
    const amount = el('b', { class: 'num marketing-amount' });
    const gain = el('span', { class: 'marketing-gain' });
    const verdict = el('span', { class: 'marketing-verdict' });
    const lately = capEl('');
    const tired = el('span', { class: 'marketing-tired', attrs: { hidden: '' } }, [pic('clock'), 'Worn out']);
    const results = el('span', { class: 'marketing-results', attrs: { role: 'img' } });
    const past = el('span', { class: 'marketing-odds-fact' }, [results, capEl(`last ${RESULTS_SHOWN} months`)]);
    const about = el('p', { class: 'marketing-words words' });
    const { flop, weak, solid, hit } = spec.odds;
    // The odds as a bar: how the month's roll can land.
    const odds = el(
      'span',
      { class: 'marketing-odds', attrs: { role: 'img', 'aria-label': oddsText(spec), title: oddsText(spec) } },
      ([['flop', flop], ['weak', weak], ['solid', solid], ['hit', hit]] as const).map(([o, pct]) => el('i', { class: `odds-${o}`, attrs: { style: `width:${pct}%` } })),
    );
    slider.addEventListener('input', () => {
      this.draft = { ...(this.draft ?? currentMix(this.session.state)), [id]: SPEND_STOPS[Number(slider.value)] ?? 0 };
      this.quote();
    });
    slider.addEventListener('change', () => this.apply());
    const root = el('li', { class: 'marketing-channel', attrs: { 'data-channel': id } }, [
      pic(id, 'pic pic-xl'),
      el('div', { class: 'marketing-channel-head' }, [el('span', { class: 'marketing-name' }, [el('h3', { text: spec.name }), capEl(CHANNEL_CAPS[id])]), el('span', { class: 'marketing-judged' }, [verdict, lately])]),
      el('div', { class: 'marketing-spend' }, [slider, amount]),
      el('div', { class: 'marketing-line' }, [el('span', { class: 'marketing-odds-fact' }, [odds, capEl('monthly odds')]), past, tired, gain]),
      about,
    ]);
    return { root, slider, amount, gain, results, past, resultsKey: '(not drawn)', verdict, lately, tired, about };
  }

  /** Every figure from the game as it stands. */
  private refresh(): void {
    const dom = this.dom;
    if (!dom) return;
    const { state } = this.session;
    this.seen = { state, revision: this.session.revision, at: performance.now() };
    const report = marketingReport(state);

    const homes = homesToWin(state);
    const says = marketerSays(report, { ...homes, more: homes.lit && !homes.few && moreWouldPay(state) });
    dom.left.replaceChildren(factEl({ pic: 'house', value: homes.left > 0 ? `~${formatNumber(homes.left)}` : '0', cap: 'homes to win', label: 'homes on your streets still likely to sign up at your prices', tone: homes.few ? 'warn' : undefined }));
    const saysKey = `${says.mood}|${says.text}`;
    if (saysKey !== dom.saysKey) {
      dom.saysKey = saysKey;
      dom.face.replaceChildren(faceEl('care', says.mood, 'face-lg'));
      setText(dom.says, says.text);
    }

    const months = state.marketing.history.slice(-RESULTS_SHOWN);
    for (const c of report.channels) {
      const d = dom.channels.get(c.channel)!;
      const spec = channelSpec(c.channel);
      const shown = months.map((m) => m.channels.find((x) => x.channel === c.channel)?.outcome ?? null);
      const key = shown.join(',');
      if (key !== d.resultsKey) {
        d.resultsKey = key;
        d.past.hidden = !shown.some((o) => o !== null);
        d.results.replaceChildren(...shown.map((o) => (o ? pic(OUTCOMES[o].pic) : el('i', { class: 'marketing-none' }))));
        const said = shown.filter((o): o is MarketingOutcome => o !== null).map((o) => OUTCOMES[o].word.toLowerCase());
        const label = said.length > 0 ? `Results, oldest first: ${said.join(', ')}` : 'No results yet';
        d.results.setAttribute('aria-label', label);
        d.results.title = label;
      }
      const verdict = VERDICTS[c.verdict];
      const judged = c.spend > 0 || c.average !== null;
      setText(d.verdict, judged ? verdict.word : '');
      setText(d.lately, !judged || c.verdict === 'new' || c.average === null ? '' : c.average.costPerCustomer === null ? 'no sign-ups lately' : `${formatMoney(c.average.costPerCustomer)} each lately`);
      d.verdict.className = `marketing-verdict tone-${verdict.tone}`;
      d.tired.hidden = c.fatigue < 0.5;
      d.root.classList.toggle('is-off', c.spend === 0);
      setText(
        d.about,
        [
          spec.hint,
          oddsText(spec),
          c.average === null ? '' : `Lately ${formatMoney(c.average.spend)} a month brought about ${plural(Math.round(c.average.signups), 'customer')}${c.average.costPerCustomer === null ? '' : ` (${formatMoney(c.average.costPerCustomer)} each)`}.`,
          c.fatigue >= 0.5 ? 'People have seen too much of it — pause it for a bit to let it recover.' : '',
        ]
          .filter(Boolean)
          .join(' '),
      );
    }
    this.quote();
    dom.referrals.update(state);
    dom.areas.update(state);
  }

  /** The sliders' mix (or the game's) forecast: the totals and each channel's part. */
  private quote(): void {
    const dom = this.dom;
    if (!dom) return;
    const { state } = this.session;
    const mix = this.draft ?? currentMix(state);
    const quote: MarketingMixQuote = quoteMarketingMix(state, mix);
    const total = mixTotal(mix);
    const over = !quote.ok;
    dom.spend.replaceChildren(factEl({ pic: 'coin', value: `${formatMoney(total)}/mo`, cap: 'you spend', label: 'on marketing', tone: over ? 'bad' : undefined }));
    dom.gain.replaceChildren(factEl({ pic: 'join', value: `${gainText(quote.extraPerMonth)}/mo`, cap: 'more customers', label: 'more customers', tone: quote.extraPerMonth >= 0.5 ? 'good' : undefined }));
    dom.each.replaceChildren(factEl({ pic: 'tag', value: quote.costPerCustomer === null || quote.extraPerMonth < 0.05 ? '–' : formatMoney(quote.costPerCustomer), cap: 'each', label: 'per new customer' }));
    const extraShown = gainText(quote.extraPerMonth).slice(1);
    const extraNoun = extraShown === '1' || extraShown === '1.0' ? 'customer' : 'customers';
    setText(dom.words, over ? quote.reasons[0]! : total === 0 ? 'No marketing: new customers come from neighbors and time alone.' : quote.extraPerMonth < 0.05 ? `${formatMoney(total)} a month brings hardly anyone yet: it works on homes your lit streets pass.` : `${formatMoney(total)} a month should bring about ${extraShown} more ${extraNoun} a month. Results vary by town — watch how each channel does.`);
    dom.room.replaceChildren(...(quote.splitterCost > 0 && !over ? [flagEl({ pic: 'splitter', text: `Plus ${formatMoney(quote.splitterCost)} in splitters`, tone: 'warn', detail: `Your cabinets have no room for that many: over the next ${CUSTOMER_QUOTE_MONTHS} months you also need about ${formatMoney(quote.splitterCost)} in splitters` })] : []));
    // Only once the months have shown something to go by.
    const learned = this.draft === null && total > 0 && marketingReport(state).channels.some((c) => c.verdict !== 'new');
    const better = learned ? suggestMix(state) : null;
    dom.pick.hidden = better === null || MARKETING_CHANNELS.every((c) => better[c.id] === mix[c.id]);
    for (const c of quote.channels) {
      const d = dom.channels.get(c.channel)!;
      const stop = String(stopOf(c.spend));
      if (d.slider.value !== stop && document.activeElement !== d.slider) d.slider.value = stop;
      else if (this.draft === null) d.slider.value = stop;
      d.slider.disabled = state.gameOver !== null;
      d.slider.style.setProperty('--at', `${(Number(stop) / (SPEND_STOPS.length - 1)) * 100}%`);
      d.slider.setAttribute('aria-valuetext', `${formatMoney(c.spend)} a month`);
      setText(d.amount, formatMoney(c.spend));
      d.gain.replaceChildren(
        ...(c.spend === 0 ? [] : [factEl({ pic: 'join', value: gainText(c.extraPerMonth), cap: 'a month', label: 'more customers a month' }), factEl({ pic: 'tag', value: c.costPerCustomer === null ? '–' : formatMoney(c.costPerCustomer), cap: 'each', label: 'each' })]),
      );
    }
  }

  /** The same money, the way Belle would split it from what the months have shown. */
  private useSuggestion(): void {
    this.draft = suggestMix(this.session.state);
    this.apply();
  }

  private apply(): void {
    const mix = this.draft;
    if (!mix) return;
    this.draft = null;
    const result = this.session.dispatch({ type: 'setMarketingMix', mix });
    if (!result.ok) {
      const overLimit = /exceed|at most/i.test(result.reason);
      this.toasts.show(`Marketing not changed: ${result.reason}`, false, 'marketing', { who: 'care', mood: 'worried', pic: 'stop', text: overLimit ? 'Over the limit' : "Can't change" });
    }
    this.refresh();
  }
}
