// The cable company's deals on Penny's card: what cable charges where, what a
// retention offer is, costs and keeps, and one button to send it. Once it is
// sent, by the player or by Penny on auto, the card says so until the deal
// ends. Plain words, not Penny's: these are the figures of a decision.

import { activePromos, bestIncumbentAnswer } from '../sim/incumbent';
import { RETENTION_PERCENT_OFF } from '../sim/balance';
import { formatDate } from '../sim/calendar';
import { cablePrice } from '../sim/rivals';
import { cornerName } from '../sim/streets';
import { onAuto } from '../sim/tracks';
import type { CabinetId, GameState } from '../sim/types';
import { el } from './dom';
import { formatMoney, plural } from './format';

/** Deals shown on the card; Pricing has them all. */
const DEALS_SHOWN = 2;

export interface DealWords {
  cabinet: CabinetId;
  title: string;
  /** What cable does. */
  deal: string;
  /** The answer: sent, on offer, or not worth it. */
  answer: string;
  sent: boolean;
  /** The button's words; null when there is nothing for the player to send. */
  send: string | null;
}

/** Every deal running in the town in view, those without an answer first. Pure. */
export function dealWords(state: GameState): DealWords[] {
  const penny = onAuto(state, 'accountant');
  return activePromos(state)
    .map((promo) => {
      const best = bestIncumbentAnswer(state, promo.cabinet);
      const q = best.retention;
      const node = state.network.cabinets.find((c) => c.id === promo.cabinet)?.node;
      const until = formatDate(promo.endDay);
      const kept = Math.round(q.cancellationsAvoided);
      const offer = `A retention offer gives them ${RETENTION_PERCENT_OFF}% off until then. It costs about ${formatMoney(Math.round(q.totalCost))} in bills and keeps ${kept < 1 ? 'hardly anyone' : `about ${plural(kept, 'customer')}`}`;
      const answer = promo.answered
        ? `Retention offer sent: your customers there pay ${RETENTION_PERCENT_OFF}% less until ${until}.`
        : !q.ok
          ? 'You have no customers there to lose.'
          : best.kind === 'introPromo'
            ? `${offer}. An intro promo in Pricing would pay more, and prices are yours.`
            : penny
            ? `${offer}${q.pays ? '. Penny sends it within the week.' : ', so Penny lets the deal run out.'}`
            : `${offer}${q.pays ? ', so it is worth it.' : ', so it is not worth it.'}`;
      return {
        cabinet: promo.cabinet,
        title: `Cable deal${node === undefined ? '' : ` near ${cornerName(state.city, node)}`}`,
        deal: `Cable charges ${formatMoney(promo.price)} a month instead of ${formatMoney(cablePrice(state))} until ${until}.${q.ok ? ` Some of your ${plural(q.units, 'customer')} there may switch.` : ''}`,
        answer,
        sent: promo.answered,
        send: !promo.answered && q.ok && !penny ? `Send ${RETENTION_PERCENT_OFF}% off` : null,
      };
    })
    .sort((a, b) => Number(a.sent) - Number(b.sent));
}

/** The deals as a list for the card, or null while cable runs none. */
export function dealsEl(state: GameState, send: (cabinet: CabinetId) => void): HTMLElement | null {
  const deals = dealWords(state);
  if (deals.length === 0) return null;
  const more = deals.length - DEALS_SHOWN;
  return el('div', { class: 'deals', attrs: { 'data-testid': 'cable-deals' } }, [
    ...deals.slice(0, DEALS_SHOWN).map((d) =>
      el('section', { class: d.sent ? 'deal is-sent' : 'deal' }, [
        el('b', { text: d.title }),
        el('p', { text: d.deal }),
        el('p', { class: 'deal-answer', text: d.answer }),
        d.send === null ? null : el('button', { class: 'btn', text: d.send, attrs: { type: 'button', 'data-deal': String(d.cabinet) }, on: { click: () => send(d.cabinet) } }),
      ]),
    ),
    more > 0 ? el('p', { class: 'deal-more', text: `${plural(more, 'more deal')} in Pricing.` }) : null,
  ]);
}
