// The mix, folded away at the foot of the Marketing window
// (marketingPanel.ts): a slider per kind of marketing, how its last months
// went, what a customer from it cost and a word on whether that is worth it.
// Belle keeps it up while she runs marketing; moving a slider takes it over.
//
// Everything here comes from marketingReport and the quotes: what the player
// can know. The town's hidden taste, and the month under way, stay unsaid.
// Changes apply as they are made (they are free and undoable): a slider
// re-quotes while it moves and is sent when it is let go.

import { CUSTOMER_QUOTE_MONTHS, MARKETING_CHANNELS, MARKETING_MAX_PER_MONTH } from '../sim/balance';
import type { MarketingChannelSpec } from '../sim/balance';
import { quoteMarketingMix } from '../sim/customers';
import { channelSpec, currentMix, marketingReport, mixTotal, suggestMix } from '../sim/marketing';
import type { ChannelId, GameState, MarketingMix, MarketingOutcome, MarketingVerdict } from '../sim/types';
import { OUTCOMES } from './areaCampaigns';
import { el, setText } from './dom';
import { formatMoney, formatNumber, plural } from './format';
import { capEl, factEl, flagEl, pic } from './glance';
import type { GlanceTone } from './glance';
import type { Toasts } from './overlays';
import type { GameSession } from './session';

/** Closed months of results shown per channel. */
export const RESULTS_SHOWN = 6;

/** The sliders' stops, dollars a month: fine steps where a small company spends, coarse above. */
export const SPEND_STOPS: readonly number[] = [0, 100, 200, 300, 400, 500, 750, 1_000, 1_500, 2_000, 3_000, 4_000, 6_000, 8_000, 10_000, 15_000].filter((d) => d <= MARKETING_MAX_PER_MONTH);

/** What each kind of marketing is like, in a few words. */
export const CHANNEL_CAPS: Readonly<Record<ChannelId, string>> = {
  hangers: 'cheap, best on new streets',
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

/** The stop nearest an amount (it need not sit on one). */
export function stopOf(dollars: number, stops: readonly number[] = SPEND_STOPS): number {
  let best = 0;
  stops.forEach((stop, i) => {
    if (Math.abs(stop - dollars) < Math.abs((stops[best] ?? 0) - dollars)) best = i;
  });
  return best;
}

/** "+12", "+3.8", "0": customers a month as a row shows them. */
export function gainText(perMonth: number): string {
  if (!(perMonth >= 0.05)) return '0';
  return perMonth < 9.95 ? `+${perMonth.toFixed(1)}` : `+${formatNumber(Math.round(perMonth))}`;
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

export class MixSliders {
  readonly root: HTMLElement;
  private readonly channels = new Map<ChannelId, ChannelDom>();
  private readonly flow = { spend: el('span'), gain: el('span'), each: el('span') };
  private readonly room = el('ul', { class: 'flags marketing-room' });
  private readonly words = el('p', { class: 'marketing-words words' });
  private readonly note = el('p', { class: 'marketing-note' });
  private readonly pick: HTMLButtonElement;
  /** The mix as the sliders have it while one is being dragged. */
  private draft: MarketingMix | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    /** After the mix changes. */
    private readonly changed: () => void,
  ) {
    this.pick = el('button', { class: 'btn marketing-pick', attrs: { type: 'button', title: "Same budget, shifted to what's worked best so far", 'data-testid': 'marketing-pick' }, on: { click: () => this.useSuggestion() } }, [pic('bulb'), 'Move to what works']);
    const arrow = () => pic('arrow', 'pic marketing-arrow');
    const key = el(
      'p',
      { class: 'marketing-key', attrs: { 'aria-hidden': 'true' } },
      [el('span', { text: 'Each month:' }), ...(['flop', 'weak', 'solid', 'hit'] as const).map((o) => el('span', {}, [pic(OUTCOMES[o].pic), OUTCOMES[o].word]))],
    );
    const list = el('ul', { class: 'marketing-channels' });
    for (const spec of MARKETING_CHANNELS) {
      const c = this.channelDom(spec);
      this.channels.set(spec.id, c);
      list.append(c.root);
    }
    this.root = el('div', { class: 'marketing-mix' }, [
      el('div', { class: 'marketing-mix-head' }, [this.note, this.pick]),
      el('div', { class: 'marketing-flow', attrs: { 'aria-live': 'polite' } }, [this.flow.spend, arrow(), this.flow.gain, arrow(), this.flow.each]),
      this.room,
      this.words,
      key,
      list,
    ]);
  }

  /** Forget a slider half moved: another game or town is in view. */
  reset(): void {
    this.draft = null;
  }

  /** Every figure from the game as it stands. */
  update(state: GameState): void {
    const report = marketingReport(state);
    const months = state.marketing.history.slice(-RESULTS_SHOWN);
    setText(this.note, state.marketing.orders.runs ? 'Belle keeps this up. Move a slider and it is yours to run.' : 'You run the mix. Changes count right away.');
    for (const c of report.channels) {
      const d = this.channels.get(c.channel)!;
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
      el('div', { class: 'marketing-channel-head' }, [el('span', { class: 'marketing-name' }, [el('h4', { text: spec.name }), capEl(CHANNEL_CAPS[id])]), el('span', { class: 'marketing-judged' }, [verdict, lately])]),
      el('div', { class: 'marketing-spend' }, [slider, amount]),
      el('div', { class: 'marketing-line' }, [el('span', { class: 'marketing-odds-fact' }, [odds, capEl('monthly odds')]), past, tired, gain]),
      about,
    ]);
    return { root, slider, amount, gain, results, past, resultsKey: '(not drawn)', verdict, lately, tired, about };
  }

  /** The sliders' mix (or the game's) forecast: the totals and each channel's part. */
  private quote(): void {
    const { state } = this.session;
    const mix = this.draft ?? currentMix(state);
    const quote = quoteMarketingMix(state, mix);
    const total = mixTotal(mix);
    const over = !quote.ok;
    const { spend, gain, each } = this.flow;
    spend.replaceChildren(factEl({ pic: 'coin', value: `${formatMoney(total)}/mo`, cap: 'spending', label: 'on marketing', tone: over ? 'bad' : undefined }));
    gain.replaceChildren(factEl({ pic: 'join', value: `${gainText(quote.extraPerMonth)}/mo`, cap: 'more customers', label: 'more customers', tone: quote.extraPerMonth >= 0.5 ? 'good' : undefined }));
    each.replaceChildren(factEl({ pic: 'tag', value: quote.costPerCustomer === null || quote.extraPerMonth < 0.05 ? '–' : formatMoney(quote.costPerCustomer), cap: 'each', label: 'per new customer' }));
    const extraShown = gainText(quote.extraPerMonth).slice(1);
    const extraNoun = extraShown === '1' || extraShown === '1.0' ? 'customer' : 'customers';
    setText(this.words, over ? quote.reasons[0]! : total === 0 ? 'No marketing: new customers come from neighbors and time alone.' : quote.extraPerMonth < 0.05 ? `${formatMoney(total)} a month brings hardly anyone yet: it works on homes your lit streets pass.` : `${formatMoney(total)} a month should bring about ${extraShown} more ${extraNoun} a month. Results vary by town — watch how each channel does.`);
    this.room.replaceChildren(...(quote.splitterCost > 0 && !over ? [flagEl({ pic: 'splitter', text: `Plus ${formatMoney(quote.splitterCost)} in splitters`, tone: 'warn', detail: `Your cabinets have no room for that many: over the next ${CUSTOMER_QUOTE_MONTHS} months you also need about ${formatMoney(quote.splitterCost)} in splitters` })] : []));
    // Only once the months have shown something to go by, and only when nobody does it for the player.
    const learned = !state.marketing.orders.runs && this.draft === null && total > 0 && marketingReport(state).channels.some((c) => c.verdict !== 'new');
    const better = learned ? suggestMix(state) : null;
    this.pick.hidden = better === null || MARKETING_CHANNELS.every((c) => better[c.id] === mix[c.id]);
    for (const c of quote.channels) {
      const d = this.channels.get(c.channel)!;
      const stop = String(stopOf(c.spend));
      if (d.slider.value !== stop && document.activeElement !== d.slider) d.slider.value = stop;
      else if (this.draft === null) d.slider.value = stop;
      d.slider.disabled = state.gameOver !== null;
      const at = String(Number(stop) / (SPEND_STOPS.length - 1));
      d.slider.style.setProperty('--at', at);
      d.slider.style.setProperty('--now', at);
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
    const { orders } = this.session.state.marketing;
    const handed = orders.runs;
    const result = this.session.dispatch({ type: 'setMarketingMix', mix });
    if (!result.ok) {
      const overLimit = /exceed|at most/i.test(result.reason);
      this.toasts.show(`Marketing not changed: ${result.reason}`, false, 'marketing', { who: 'care', mood: 'worried', pic: 'stop', text: overLimit ? 'Over the limit' : "Can't change" });
    } else if (handed) {
      this.toasts.show('You run the marketing mix now. Switch "Belle runs it" back on whenever you like.', true, 'marketing', { who: 'care', mood: 'friendly', pic: 'megaphone', text: 'You run the mix now' });
    }
    this.changed();
  }
}
