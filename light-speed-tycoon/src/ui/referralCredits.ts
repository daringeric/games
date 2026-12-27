// The Marketing panel's referral credits (marketingPanel.ts): money off for a
// customer who brings a neighbor, and for the neighbor. One switch, with what
// it brings, costs and is worth over a year. referralLines is pure
// (referralCredits.test.ts); ReferralCredits draws it and updates in place.

import { REFERRAL_CREDIT } from '../sim/balance';
import { quoteReferrals } from '../sim/customers';
import { roughMoney } from '../sim/sales';
import type { GameState, ReferralQuote } from '../sim/types';
import { horizonWords, worthEl } from './customersPanel';
import { el, setText } from './dom';
import { formatMoney, formatNumber, plural } from './format';
import { capEl, factEl, pic } from './glance';
import type { Toasts } from './overlays';
import type { GameSession } from './session';

export const REFERRALS_WHAT = `A customer who brings a neighbor gets ${formatMoney(REFERRAL_CREDIT)} off, and so does the neighbor. Happy customers bring more neighbors.`;

/** A forecast count in words: "about 12", "less than one", "none" (n not rounded). */
export function aboutCount(n: number): string {
  if (!(n > 0.05)) return 'none';
  if (n < 0.5) return 'less than one';
  return `about ${formatNumber(n)}`;
}

/** The referral credits lines (referralLines). */
export interface ReferralLines {
  on: boolean;
  /** "On" / "Off" */
  state: string;
  /** What credits on would bring: "About 3 referrals a month, about $150 a month in credits: about 1 more customer a month (about $150 each)." */
  forecast: string;
  /** "Turning them on: worth about $400 over a year." etc. */
  verdict: string;
}

/** Referral credits in words from the credits-on quote (spec I.4). Pure. */
export function referralLines(on: boolean, q: ReferralQuote): ReferralLines {
  let forecast: string;
  if (!q.ok) forecast = '';
  else if (!(q.referralsPerMonth >= 0.05)) forecast = 'Hardly any referrals expected now, so credits would cost little and bring few customers.';
  else {
    const refs = q.referralsPerMonth < 0.5 ? 'Less than one referral' : `About ${plural(Math.round(q.referralsPerMonth), 'referral')}`;
    const count = aboutCount(q.extraPerMonth);
    const one = count === 'less than one' || Math.round(q.extraPerMonth) === 1;
    // "no more customers a month (about $987 each)" would price customers it says don't come: under the count's own floor, say hardly any.
    const extra = q.costPerCustomer === null || count === 'none' ? 'almost all would have joined anyway' : `${count} more ${one ? 'customer' : 'customers'} a month (about ${formatMoney(q.costPerCustomer)} each)`;
    // roughMoney rounds to $10: a few dollars of credits would read "about $0".
    const credits = q.costPerMonth < 5 ? 'a few dollars a month in credits' : `about ${roughMoney(q.costPerMonth)} a month in credits`;
    forecast = `${refs} a month, ${credits}: ${extra}.`;
  }
  const value = q.netValue;
  const lead = on ? 'Keeping them on' : 'Turning them on';
  let verdict: string;
  if (!q.ok) verdict = '';
  else if (Math.abs(value) < 50) verdict = `${lead}: about break-even over ${horizonWords()}.`;
  else if (value > 0) verdict = `${lead}: worth about ${roughMoney(value)} over ${horizonWords()}.`;
  else verdict = `${lead}: costs about ${roughMoney(-value)} more than it brings in over ${horizonWords()}.`;
  return { on, state: on ? 'On' : 'Off', forecast, verdict };
}

export class ReferralCredits {
  readonly root: HTMLElement;
  private readonly onOff = el('span');
  private readonly toggle = el('button', { class: 'marketing-toggle', attrs: { type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-label': 'Referral credits' }, on: { click: () => this.flip() } }, [
    el('span', { class: 'marketing-toggle-track', attrs: { 'aria-hidden': 'true' } }, [el('i')]),
    this.onOff,
  ]);
  private readonly facts = el('div', { class: 'marketing-area-view' });
  private readonly forecast = el('p', { class: 'marketing-words referral-forecast words' });
  private readonly verdict = el('p', { class: 'marketing-words referral-verdict words' });

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    private readonly changed: () => void,
  ) {
    this.root = el('section', { class: 'marketing-referrals', attrs: { 'aria-label': 'Referral credits', 'data-section': 'referrals' } }, [
      pic('people', 'pic pic-xl'),
      el('div', { class: 'marketing-name' }, [el('h3', { text: 'Referral credits' }), capEl(`${formatMoney(REFERRAL_CREDIT)} off for both neighbors`)]),
      this.toggle,
      this.facts,
      el('p', { class: 'marketing-words words', text: REFERRALS_WHAT }),
      this.forecast,
      this.verdict,
    ]);
  }

  update(state: GameState): void {
    const quote = quoteReferrals(state, true);
    const lines = referralLines(state.customers.referrals, quote);
    this.toggle.setAttribute('aria-checked', String(lines.on));
    this.toggle.disabled = state.gameOver !== null;
    setText(this.onOff, lines.state);
    setText(this.forecast, lines.forecast);
    setText(this.verdict, lines.verdict);
    this.facts.replaceChildren(
      factEl({ pic: 'join', value: `+${quote.extraPerMonth < 0.5 ? (quote.extraPerMonth > 0.05 ? '<1' : '0') : formatNumber(quote.extraPerMonth)}/mo`, cap: lines.on ? 'more customers' : 'more customers if on', label: lines.on ? 'more customers' : 'more customers if on' }),
      factEl({ pic: 'coin', value: `${formatMoney(quote.costPerMonth)}/mo`, cap: lines.on ? 'in credits' : 'in credits if on', label: lines.on ? 'in credits' : 'in credits if on' }),
      worthEl(quote.netValue, horizonWords()),
    );
  }

  private flip(): void {
    const on = !this.session.state.customers.referrals;
    const result = this.session.dispatch({ type: 'setReferrals', on });
    if (!result.ok) {
      this.toasts.show(`Referral credits not changed: ${result.reason}`, false, 'referrals', { who: 'care', mood: 'worried', pic: 'stop', text: 'Not changed' });
      return;
    }
    this.toasts.show(on ? `Referral credits on: ${formatMoney(REFERRAL_CREDIT)} off for each side of a referral` : 'Referral credits off', true, 'referrals', { who: 'care', mood: on ? 'delighted' : 'thinking', pic: 'people', text: on ? 'Referrals on. Let it buzz!' : 'Referrals on hold' });
    this.changed();
  }
}
