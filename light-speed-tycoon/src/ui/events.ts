// What is happening, in pictures: which character says it, one picture and a
// few words. Two kinds. News is one short pill when something happens
// (overlays.ts Toasts; the sim's whole sentence is a tap away and read out to
// screen readers). Alerts are what still needs the player: a face at the edge
// of the map with a badge and a count, there until it is dealt with, and a tap
// goes to it (alertTray.ts). Pure models, no DOM.

import { INSOLVENCY_GRACE_MONTHS } from '../sim/balance';
import { BUYER_NAME } from '../sim/buyout';
import { formatDate } from '../sim/calendar';
import { bankHealth } from '../sim/debt';
import { investorShare } from '../sim/investor';
import { MILESTONES } from '../sim/milestones';
import { ponPortsUsed } from '../sim/network';
import { noticeFrom } from '../sim/notices';
import { inTown } from '../sim/region';
import { cablePrice, rivalEventBehind } from '../sim/rivals';
import { junoCanPay, strandedCabinets } from '../sim/team';
import { troubleElsewhere } from '../sim/towns';
import { onAuto } from '../sim/tracks';
import type { AdviceAction, GameState, Notice, TeamMember } from '../sim/types';
import type { CastId, Mood } from './cast';
import { formatMoney, plural } from './format';
import { HEALTH_TONE, healthSentence, healthWordOf } from './health';
import type { PictureId } from './pictures';

/** The most words a pill or a bubble says before a tap. */
export const NEWS_WORDS = 5;

export interface News {
  who?: CastId;
  mood?: Mood;
  pic: PictureId;
  text: string;
}

const isOut = (state: GameState) => state.network.spans.filter((s) => s.outage !== null);

/** A sim notice as news, looked up in the town it is about. */
export function newsOf(notice: Notice, state: GameState): News {
  return noticeFrom(state, notice) === null ? newsHere(notice, state) : inTown(state, notice.town ?? state.town, () => newsHere(notice, state));
}

/** The whole sentence behind the news: from another town it says which. */
export function noticeWords(notice: Notice, state: GameState): string {
  const from = noticeFrom(state, notice);
  return from === null ? notice.message : `${from}: ${notice.message}`;
}

/** A rival's news: the cable company boasts itself, Belle tells about the newcomers. */
function rivalNews(state: GameState, notice: Notice): News {
  const event = rivalEventBehind(state, notice);
  if (!event) return { who: 'rival', mood: 'delighted', pic: 'megaphone', text: 'Word from the cable boss' };
  if (event.who === 'cable') return { who: 'rival', mood: 'delighted', pic: 'megaphone', text: event.kind === 'bundles' ? 'My 2-year bundles are live!' : 'Copper just got faster!' };
  const name = event.who === 'wireless' ? 'Wireless' : 'Satellite';
  return { who: 'care', mood: 'worried', pic: 'megaphone', text: event.kind === 'arrives' ? `${name} came to town` : `${name} is faster now` };
}

function newsHere(notice: Notice, state: GameState): News {
  const say = (who: CastId, mood: Mood, pic: PictureId, text: string): News => ({ who, mood, pic, text });
  const hasInvestor = investorShare(state) > 0;
  switch (notice.kind) {
    case 'cabinetFull':
      return say('engineer', 'worried', 'cabinetFull', 'Cabinet full');
    case 'oltFull':
      return say('engineer', 'worried', 'dots', 'CO is full');
    case 'internetFull':
      return say('care', 'alarmed', 'globe', 'Phones blowing up: slow internet!');
    case 'circuitLive':
      return say('engineer', 'delighted', 'globe', 'New circuit’s lit up!');
    case 'serviceLost':
      return say('care', 'alarmed', 'leave', 'Phones ringing: customers cut off!');
    case 'insolvencyWarning': {
      // A countdown to the end of the game: every close in the red says how long is left.
      const left = Math.max(1, INSOLVENCY_GRACE_MONTHS - state.finance.negativeMonths);
      return say('accountant', 'alarmed', 'cash', `Overdrawn: ${plural(left, 'month')} left`);
    }
    case 'installsPaused':
      return say('accountant', 'worried', 'cash', 'No cash for installs');
    case 'installsResumed':
      return say('crew', 'delighted', 'wrench', 'Back on the drops!');
    case 'rulesUpdated':
      return say('engineer', 'explaining', 'bulb', 'Some rules changed');
    case 'paymentDue':
      return say('banker', 'worried', 'calendar', 'Short for the loan payment');
    case 'paymentMissed':
      return say('banker', 'alarmed', 'bank', 'Loan payment missed');
    case 'covenantWarning':
      return say('banker', 'worried', 'bank', 'Bank warning');
    case 'covenantPenalty':
      return say('banker', 'worried', 'bank', 'Higher interest now');
    case 'creditFrozen':
      return say('banker', 'alarmed', 'bank', 'No more borrowing');
    case 'covenantCured':
      return say('banker', 'delighted', 'bank', 'Back in my good graces');
    case 'loanPaidOff':
      return say('banker', 'delighted', 'check', 'Paid in full. Splendid.');
    case 'debtSwept':
      return say('banker', 'thinking', 'cash', 'Bank took spare cash');
    case 'accelerationWarning':
      return say('banker', 'alarmed', 'warn', 'Bank may call loans');
    case 'loansCalled':
      return say('banker', 'alarmed', 'bank', 'Calling every loan due');
    case 'tierRetired':
      return say('care', 'thinking', 'tag', 'Customers changed plans');
    case 'priceStep':
      return say('care', 'thinking', 'tag', 'Some bills went up');
    case 'incumbentPromo': {
      const promo = state.sales.incumbentPromos.find((p) => p.cabinet === notice.cabinet);
      return say('rival', 'delighted', 'megaphone', promo ? `Cable deal: ${formatMoney(promo.price)}/mo` : 'Cable deal nearby');
    }
    case 'incumbentPromoEnded':
      return say('rival', 'worried', 'megaphone', 'Cable deal over');
    case 'cablePrice':
      return say('rival', 'friendly', 'tag', `Cable now ${formatMoney(cablePrice(state))}/mo`);
    case 'rivalNews':
      return rivalNews(state, notice);
    case 'cableDown':
      return say('rival', 'alarmed', 'warn', 'Cable down! Just minor static!');
    case 'storm': {
      const out = isOut(state).length;
      return say('crew', 'alarmed', 'storm', out > 0 ? `Storm: ${plural(out, 'street')} down` : 'Weathered that storm!');
    }
    case 'digIn':
      return say('crew', 'alarmed', 'digger', 'Backhoe bit our fiber!');
    case 'serviceRestored':
      return say('crew', 'delighted', 'wrench', 'All spliced, back online!');
    case 'milestone':
      if (notice.milestone === 'cashFlowPositive') return say('accountant', 'delighted', 'cash', 'In the black!');
      return say('engineer', 'delighted', 'trophy', MILESTONES.find((m) => m.id === notice.milestone)?.title ?? 'Milestone');
    case 'buyoutOffer':
      return hasInvestor ? say('investor', 'delighted', 'cash', 'Exit offer on the table') : say('banker', 'delighted', 'cash', 'Offer for your company');
    case 'buyoutLapsed':
      return hasInvestor ? say('investor', 'thinking', 'cash', 'Buyer walked; keep building') : say('banker', 'thinking', 'cash', 'That offer has expired');
    case 'buyersUp':
      return hasInvestor ? say('investor', 'delighted', 'cash', 'Multiples are heating up') : say('banker', 'delighted', 'cash', 'Buyers paying top dollar');
    case 'buyersDown':
      return hasInvestor ? say('investor', 'worried', 'cash', 'Buyers cooled off today') : say('banker', 'worried', 'cash', 'Buyers are tightening belts');
    case 'gameOver':
      return state.gameOver?.reason === 'sold'
        ? hasInvestor
          ? say('investor', 'delighted', 'cash', 'Exit locked in!')
          : say('banker', 'delighted', 'cash', 'Company sold')
        : say('accountant', 'alarmed', 'stop', 'Game over');
  }
}

export type AlertKey = 'offer' | 'elsewhere' | 'cash' | 'outage' | 'dark' | 'cabinetFull' | 'coFull' | 'internet' | 'installs' | 'bank' | 'cableDeal';

export interface Alert {
  key: AlertKey;
  who: CastId;
  mood: Mood;
  pic: PictureId;
  tone: 'good' | 'warn' | 'danger';
  /** How many of them; 1 shows no number. */
  count: number;
  text: string;
  /** The whole story: tooltip and screen readers. */
  detail: string;
  /** Where a tap goes: one place per thing (a tap steps through them), or a panel. */
  go: AdviceAction[];
}

/** Everything that needs the player now, most pressing first. */
export function alertsOf(state: GameState): Alert[] {
  if (state.gameOver) return [];
  const out: Alert[] = [];
  const add = (alert: Alert) => out.push(alert);
  const { offer } = state.buyout;
  if (offer) {
    add({ key: 'offer', who: 'banker', mood: 'delighted', pic: 'cash', tone: 'good', count: 1, text: `Offer: ${formatMoney(offer.price)}`, detail: `${BUYER_NAME} wants to buy your company. The offer stands until ${formatDate(offer.untilDay)}.`, go: [{ kind: 'openPanel', panel: 'buyout' }] });
  }
  if (state.finance.cash < 0) {
    add({ key: 'cash', who: 'accountant', mood: 'alarmed', pic: 'cash', tone: 'danger', count: 1, text: 'Cash is below $0', detail: 'We’re in the red—close too many months below $0 and we have to close the books.', go: [{ kind: 'openPanel', panel: 'bank' }] });
  }
  // On auto a character keeps quiet about what they are handling; money trouble and outages always show.
  const juno = onAuto(state, 'engineer');
  const elsewhere = troubleElsewhere(state).map((t) => (juno ? { ...t, fullCabinets: 0 } : t)).filter((t) => t.broken + t.fullCabinets > 0);
  if (elsewhere.length > 0) {
    const what = (t: (typeof elsewhere)[number]) =>
      [t.broken > 0 ? `${plural(t.broken, 'street')} down` : '', t.fullCabinets > 0 ? `${plural(t.fullCabinets, 'full cabinet')}` : ''].filter(Boolean).join(' and ');
    const [first] = elsewhere;
    add({
      key: 'elsewhere',
      who: 'engineer',
      mood: 'worried',
      pic: 'pin',
      tone: 'warn',
      count: elsewhere.reduce((n, t) => n + t.broken + t.fullCabinets, 0),
      text: elsewhere.length === 1 && first ? `${first.name} needs you` : 'Other towns need you',
      detail: `${elsewhere.map((t) => `${t.name}: ${what(t)}`).join('. ')}.`,
      go: [{ kind: 'openPanel', panel: 'towns' }],
    });
  }
  const down = isOut(state);
  if (down.length > 0) {
    add({
      key: 'outage',
      who: 'crew',
      mood: 'alarmed',
      pic: 'down',
      tone: 'danger',
      count: down.length,
      text: down.length === 1 ? 'Street down' : 'Streets down',
      detail: `My crews are out splicing ${plural(down.length, 'street')} back together.`,
      go: down.map((s) => ({ kind: 'focusSegment', segment: s.segment })),
    });
  }
  // Cabinets that are finished but light nothing, with no cable to the CO ordered either (a break shows as the outage above).
  const unjoined = strandedCabinets(state);
  if (unjoined.length > 0 && !(juno && junoCanPay(state, 'join'))) {
    add({
      key: 'dark',
      who: 'engineer',
      mood: 'thinking',
      pic: 'noLink',
      tone: 'warn',
      count: unjoined.length,
      text: unjoined.length === 1 ? 'Cabinet in the dark' : 'Cabinets in the dark',
      detail: `${plural(unjoined.length, 'cabinet')} got no light yet—run fiber back to the CO to plug it in.`,
      go: unjoined.map((c) => ({ kind: 'focusCabinet', cabinet: c.id })),
    });
  }
  const full = state.sales.fullCabinets;
  if (full.length > 0 && !(juno && junoCanPay(state, 'splitter'))) {
    add({
      key: 'cabinetFull',
      who: 'engineer',
      mood: 'worried',
      pic: 'cabinetFull',
      tone: 'warn',
      count: full.length,
      text: full.length === 1 ? 'Cabinet full' : 'Cabinets full',
      detail: 'Signups are being turned away: upgrade it for more ports.',
      go: full.map((cabinet) => ({ kind: 'focusCabinet', cabinet })),
    });
  }
  if (ponPortsUsed(state) >= state.network.olt.ponPorts && !(juno && junoCanPay(state, 'card'))) {
    add({ key: 'coFull', who: 'engineer', mood: 'worried', pic: 'dots', tone: 'warn', count: 1, text: 'CO is full', detail: 'Add a line card before the next cabinet or splitter.', go: [{ kind: 'openPanel', panel: 'olt' }] });
  }
  const coming = state.internet.circuits.some((c) => c.liveDay > state.day);
  if (state.internet.slowSince !== null && !(juno && coming)) {
    const arriving = Math.min(...state.internet.circuits.filter((c) => c.liveDay > state.day).map((c) => c.liveDay - state.day));
    const help = Number.isFinite(arriving) ? `More arrives in ${plural(arriving, 'day')}.` : 'Order another circuit at the CO.';
    add({ key: 'internet', who: 'care', mood: 'worried', pic: 'globe', tone: 'danger', count: 1, text: 'Slow evenings: phones ringing', detail: `Evening traffic maxed out our circuits, and my headset won’t stop buzzing. ${help}`, go: [{ kind: 'openPanel', panel: 'olt' }] });
  }
  if (state.sales.installsPaused && state.finance.cash >= 0) {
    add({ key: 'installs', who: 'accountant', mood: 'worried', pic: 'join', tone: 'warn', count: 1, text: 'No cash for installs', detail: 'New sign-ups are waiting—our balance won’t cover their installs yet.', go: [{ kind: 'openPanel', panel: 'bank' }] });
  }
  const health = bankHealth(state);
  const tone = health.called ? 'danger' : HEALTH_TONE[health.level];
  if (tone !== 'ok') {
    add({ key: 'bank', who: 'banker', mood: tone === 'danger' ? 'alarmed' : 'worried', pic: 'bank', tone, count: 1, text: `Bank: ${healthWordOf(health)}`, detail: healthSentence(health), go: [{ kind: 'openPanel', panel: 'bank' }] });
  }
  const deals = state.sales.incumbentPromos.filter((p) => state.day < p.endDay && !p.answered);
  if (deals.length > 0 && !onAuto(state, 'accountant')) {
    const price = Math.min(...deals.map((p) => p.price));
    add({
      key: 'cableDeal',
      who: 'rival',
      mood: 'delighted',
      pic: 'megaphone',
      tone: 'warn',
      count: deals.length,
      text: `Cable deal: ${formatMoney(price)}/mo`,
      detail: `Rex is undercutting you in ${plural(deals.length, 'area')}: answer his promo in Pricing.`,
      go: [{ kind: 'openPanel', panel: 'pricing' }],
    });
  }
  return out;
}

/**
 * The notices whose standing alert already shows them: another one only raises
 * the bubble's count. Never insolvencyWarning: each one is a step nearer the
 * end of the game, so each speaks up.
 */
export const NOTICE_ALERT: Partial<Record<Notice['kind'], AlertKey>> = {
  cabinetFull: 'cabinetFull',
  oltFull: 'coFull',
  internetFull: 'internet',
  buyoutOffer: 'offer',
  installsPaused: 'installs',
  incumbentPromo: 'cableDeal',
  storm: 'outage',
  digIn: 'outage',
};

/** Money trouble and outages: always worth a pill, whoever is on auto. */
const TROUBLE: ReadonlySet<Notice['kind']> = new Set<Notice['kind']>([
  'insolvencyWarning', 'installsPaused', 'paymentDue', 'paymentMissed', 'covenantWarning', 'covenantPenalty', 'creditFrozen', 'debtSwept', 'accelerationWarning', 'loansCalled',
  'serviceLost', 'digIn', 'storm',
]);

/** Small things that sort themselves out or change nothing today: they are in the month's briefing, never a pill. */
const SMALL: ReadonlySet<Notice['kind']> = new Set<Notice['kind']>([
  'circuitLive', 'installsResumed', 'serviceRestored', 'priceStep', 'tierRetired', 'cablePrice', 'incumbentPromoEnded', 'buyersUp', 'buyersDown', 'buyoutLapsed',
]);

/** Whose news the rest is: hands-on it is a pill, on auto it is not. */
const OWNER: Partial<Record<Notice['kind'], TeamMember>> = {
  cabinetFull: 'engineer',
  oltFull: 'engineer',
  internetFull: 'engineer',
  incumbentPromo: 'accountant',
  cableDown: 'care',
  covenantCured: 'banker',
  loanPaidOff: 'banker',
};

/** Whether a notice is worth a pill over the map. The briefing lists every one of them. */
export function worthAPill(notice: Notice, state: GameState): boolean {
  // A storm that broke nothing is only weather.
  if (notice.kind === 'storm') return inTown(state, notice.town ?? state.town, () => isOut(state).length > 0);
  if (TROUBLE.has(notice.kind)) return true;
  if (SMALL.has(notice.kind)) return false;
  // Rex boasts for himself, Belle tells about the newcomers.
  const owner = notice.kind === 'rivalNews' ? (newsOf(notice, state).who ?? 'rival') : OWNER[notice.kind];
  return owner === undefined || !onAuto(state, owner);
}

/** The alert that already shows this notice: for a full cabinet or a break in another town, the one about that town. */
export function standingAlert(notice: Notice, state: GameState): AlertKey | undefined {
  if (noticeFrom(state, notice) === null) return NOTICE_ALERT[notice.kind];
  return ['cabinetFull', 'storm', 'digIn'].includes(notice.kind) ? 'elsewhere' : undefined;
}
