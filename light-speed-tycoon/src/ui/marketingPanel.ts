// The Marketing panel: where the marketing money goes, what each kind of it
// brought, and a campaign for one area. The player mixes the channels and
// finds out which work in this town: every closed month each channel's result
// is a roll of its own odds (sim/marketing.ts), shown as a row of marks, with
// what a new customer cost and a word on whether that is worth it.
//
// Everything here comes from marketingReport and the quotes: what the player
// can know. The town's hidden taste, and the month under way, stay unsaid.
//
// Changes apply as they are made (they are free and undoable): a slider
// re-quotes while it moves and is sent when it is let go.

import { CAMPAIGN_DAYS, CUSTOMER_QUOTE_MONTHS, MARKETING_CHANNELS, MARKETING_MAX_PER_MONTH } from '../sim/balance';
import type { MarketingChannelSpec } from '../sim/balance';
import { homesToWin } from '../sim/advisor';
import { formatDate } from '../sim/calendar';
import { customerAreas, quoteCampaign, quoteMarketing, quoteMarketingMix } from '../sim/customers';
import { channelSpec, costVerdict, currentMix, marketingReport, mixTotal, suggestMix } from '../sim/marketing';
import { cornerName } from '../sim/streets';
import type { CabinetId, CampaignQuote, ChannelId, CustomerArea, GameState, MarketingMix, MarketingMixQuote, MarketingOutcome, MarketingReport, MarketingVerdict } from '../sim/types';
import { CAST, faceEl } from './cast';
import type { Mood } from './cast';
import { openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, setText } from './dom';
import { formatMoney, formatNumber, formatPercent, plural } from './format';
import { addExplain, capEl, factEl, flagEl, pic, ringEl } from './glance';
import type { GlanceTone } from './glance';
import type { Toasts } from './overlays';
import type { PictureId } from './pictures';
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

export const OUTCOMES: Readonly<Record<MarketingOutcome, { pic: PictureId; word: string }>> = {
  flop: { pic: 'flop', word: 'Flop' },
  weak: { pic: 'weak', word: 'Weak' },
  solid: { pic: 'solid', word: 'Solid' },
  hit: { pic: 'hit', word: 'Hit' },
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

/** "about 4 months": how long a campaign runs at full strength. */
export function campaignLengthWords(): string {
  return `about ${plural(Math.max(1, Math.round((CAMPAIGN_DAYS * 12) / 365)), 'month')}`;
}

/** Belle says how a campaign started here or in Customers turned out. */
export function campaignToast(toasts: Toasts, place: string, cost: number, outcome: MarketingOutcome): void {
  const good = outcome === 'hit' || outcome === 'solid';
  const { pic: picture, word } = OUTCOMES[outcome];
  toasts.show(`Campaign started at ${place} for ${formatMoney(cost)}: ${word.toLowerCase()}`, good ? true : 'warn', 'campaign', {
    who: 'care',
    mood: outcome === 'hit' ? 'delighted' : good ? 'friendly' : 'worried',
    pic: picture,
    text: outcome === 'hit' ? 'Campaign: a hit!' : `Campaign: ${word.toLowerCase()} start`,
  });
}

/** One area's campaign as its card shows it (campaignCard). */
export interface CampaignCard {
  state: 'ready' | 'blocked' | 'running' | 'resting';
  /** What it costs, or null while one runs or the area rests. */
  cost: number | null;
  /** Customers it should bring within CUSTOMER_QUOTE_MONTHS, and what each costs. */
  extra: number | null;
  each: number | null;
  pays: boolean;
  /** Share of the campaign already run, 0..1 (running). */
  done: number;
  /** How the last or running one turned out, or null. */
  outcome: MarketingOutcome | null;
  /** The whole of it in a sentence. */
  text: string;
}

/** An area's campaign: the offer, the one running, or the rest after one. Pure. */
export function campaignCard(area: Pick<CustomerArea, 'campaign'>, quote: CampaignQuote, day: number): CampaignCard {
  const c = area.campaign;
  const outcome = c?.outcome ?? null;
  const base = { cost: null, extra: null, each: null, pays: false, done: 0, outcome };
  if (c && day < c.endDay) {
    return { ...base, state: 'running', done: Math.min(1, Math.max(0, (day - c.startDay) / (c.endDay - c.startDay))), text: `Campaign running until ${formatDate(c.endDay)} — ${c.outcome === 'hit' ? "it's a hit!" : c.outcome === 'solid' ? "it's going well." : c.outcome === 'weak' ? "it's off to a slow start." : 'it flopped.'}` };
  }
  if (!quote.ok && quote.availableDay != null) return { ...base, state: 'resting', text: `People here need a break first. Next campaign available ${formatDate(quote.availableDay)}.` };
  const over = `within ${plural(CUSTOMER_QUOTE_MONTHS, 'month')}`;
  const text =
    quote.extraSignups < 0.5 || quote.costPerCustomer === null
      ? `Costs ${formatMoney(quote.cost)} and brings hardly anyone ${over}.`
      : `Costs ${formatMoney(quote.cost)}: about ${plural(Math.round(quote.extraSignups), 'more customer')} ${over}, about ${formatMoney(quote.costPerCustomer)} each. ${quote.pays ? 'Pays for itself.' : "Doesn't pay for itself."}`;
  return {
    ...base,
    state: quote.ok ? 'ready' : 'blocked',
    cost: quote.cost,
    extra: quote.extraSignups,
    each: quote.costPerCustomer,
    pays: quote.pays,
    text: quote.ok ? text : `${quote.reasons[0] ?? 'Not possible here now'}. ${text}`,
  };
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

interface AreaDom {
  root: HTMLElement;
  place: HTMLElement;
  view: HTMLElement;
  words: HTMLElement;
  run: HTMLButtonElement;
  key: string;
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
  areas: Map<CabinetId, AreaDom>;
  areaList: HTMLElement;
  areasEmpty: HTMLElement;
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
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** Open the panel, at an area's campaign when one is given. */
  open(cabinet?: CabinetId): void {
    if (!this.sheet?.isOpen) this.build();
    if (cabinet === undefined) return;
    const row = this.dom?.areas.get(cabinet)?.root;
    row?.scrollIntoView({ block: 'center' });
    row?.classList.add('marketing-flash');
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
      title: 'Marketing',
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

    const face = el('span', { class: 'marketing-face' });
    const says = el('p', { class: 'marketing-says' });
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
      el('div', { class: 'marketing-host' }, [face, el('div', { class: 'marketing-bubble' }, [says, capEl(`${CAST.care.name}, ${CAST.care.job.toLowerCase()}`)]), pick]),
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

    const areaList = el('ul', { class: 'marketing-areas' });
    const areasEmpty = el('p', { class: 'marketing-words words', text: 'No lit areas yet: a campaign needs homes you can sell to.' });
    const campaigns = el('section', { class: 'marketing-campaigns', attrs: { 'aria-label': 'Campaigns' } }, [
      el('div', { class: 'marketing-name' }, [el('h3', { text: 'Campaigns' }), capEl('door-to-door sales in one area')]),
      el('p', { class: 'marketing-words words', text: `A door-to-door push in one area for ${campaignLengthWords()}, then the boost fades. Best right after an area goes live.` }),
      areasEmpty,
      areaList,
    ]);
    sheet.body.append(top, list, campaigns);
    this.dom = { face, says, saysKey: '', spend, gain, each, words, left, room, pick, channels, areas: new Map(), areaList, areasEmpty };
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
    this.refreshAreas(state);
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

  private refreshAreas(state: GameState): void {
    const dom = this.dom!;
    const areas = customerAreas(state);
    dom.areasEmpty.hidden = areas.length > 0;
    for (const area of areas) {
      let d = dom.areas.get(area.cabinet);
      if (!d) {
        d = this.areaDom(area.cabinet);
        dom.areas.set(area.cabinet, d);
        dom.areaList.append(d.root);
      }
      const place = cornerName(state.city, area.node);
      const card = campaignCard(area, quoteCampaign(state, area.cabinet), state.day);
      setText(d.place, place);
      setText(d.words, card.text);
      d.run.setAttribute('aria-label', `Run a campaign at ${place}`);
      d.run.disabled = card.state !== 'ready';
      const key = `${card.state}|${card.cost}|${Math.round(card.extra ?? 0)}|${card.each}|${Math.round(card.done * 40)}|${card.outcome}|${area.takeRate}`;
      if (key === d.key) continue;
      d.key = key;
      d.root.classList.toggle('is-running', card.state === 'running');
      d.run.hidden = card.cost === null;
      d.run.replaceChildren(pic('megaphone'), formatMoney(card.cost ?? 0));
      d.view.replaceChildren(
        ...(card.state === 'running'
          ? [pic(OUTCOMES[card.outcome ?? 'solid'].pic), el('span', { class: 'marketing-run', attrs: { role: 'img', 'aria-label': `${formatPercent(card.done)} done` } }, [el('i', { attrs: { style: `width:${card.done * 100}%` } })])]
          : card.state === 'resting'
            ? [pic('clock'), el('span', { text: 'Resting' })]
            : [
                factEl({ pic: 'join', value: `+${formatNumber(Math.round(card.extra ?? 0))}`, cap: 'customers', label: 'more customers' }),
                factEl({ pic: card.pays ? 'solid' : 'flop', value: card.each === null ? '–' : formatMoney(card.each), cap: card.pays ? 'each, pays off' : 'each, too costly', label: card.pays ? 'each: pays for itself' : 'each: does not pay for itself', tone: card.pays ? 'good' : 'bad' }),
              ]),
      );
      d.root.querySelector('.ring-fact')?.remove();
      d.root.prepend(ringEl(area.takeRate ?? 0, 'signed up', `${formatPercent(area.takeRate ?? 0)} are customers`));
    }
    for (const [id, d] of dom.areas) {
      if (areas.some((a) => a.cabinet === id)) continue;
      d.root.remove();
      dom.areas.delete(id);
    }
  }

  private areaDom(cabinet: CabinetId): AreaDom {
    const place = el('h4');
    const view = el('div', { class: 'marketing-area-view' });
    const words = el('p', { class: 'marketing-words words' });
    const run = el('button', { class: 'btn marketing-run-button', attrs: { type: 'button' }, on: { click: () => this.runCampaign(cabinet) } });
    const root = el('li', { class: 'marketing-area', attrs: { 'data-cabinet': String(cabinet) } }, [el('div', { class: 'marketing-area-main' }, [place, view, words]), run]);
    return { root, place, view, words, run, key: '' };
  }

  private runCampaign(cabinet: CabinetId): void {
    const result = this.session.dispatch({ type: 'runCampaign', cabinet });
    if (!result.ok) {
      this.toasts.show(`No campaign: ${result.reason}`, false, undefined, { who: 'care', mood: 'worried', pic: 'stop', text: 'No campaign' });
      return;
    }
    const outcome = customerAreas(this.session.state).find((a) => a.cabinet === cabinet)?.campaign?.outcome ?? 'solid';
    campaignToast(this.toasts, cornerName(this.session.state.city, this.session.state.network.cabinets.find((c) => c.id === cabinet)!.node), result.cost, outcome);
    this.refresh();
  }
}
