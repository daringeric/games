// Character suggestions: what each of the seven people has to say about their
// part of the business (alertTray.ts draws the faces under the top bar,
// sayCard.ts what one of them says when tapped). At most one thing each: a few
// words beside the face, a sentence or two behind a tap, and a button that
// does it. A character with nothing new still has a line about how their part
// is going, so every face can always be asked.
//
// Most of it is the advisor's advice (advisor.ts), sorted by whose job it is
// and said shorter. The rest is here: keys that start with `say:`, put off
// with "Not now" like any advice. What cannot wait is an alert instead
// (events.ts alertsOf).
//
// Pure models, no DOM. Working all of it out plays months forward, so it runs
// in steps (suggestionSteps) that the tray spreads over a few frames.

import { advicePlans, discountUnseen, homesToWin, isSnoozed, SUGGESTED_BORROWING_HEADROOM } from '../sim/advisor';
import type { AdvicePlan } from '../sim/advisor';
import { bestPush, planSpend, pushKey } from '../sim/autoMarketing';
import { BUNDLE_MONTHS, BUNDLE_PAYOFF_COST, CABLE_DOWN_NEWS_HOMES, INCUMBENT_PROMO_MIN_PASSINGS, INCUMBENT_PROMO_TAKE_RATE, TERM_LOAN_YEARS } from '../sim/balance';
import { buyoutChecks, companyValue, marketTrend } from '../sim/buyout';
import { quoteCampaign, quotePayoffs, unsignedUnitsIn, whyNotSwitched } from '../sim/customers';
import { bankHealth, maxSafeTermLoan, totalDebt } from '../sim/debt';
import { areaTakeRates, retriggerTakeRate } from '../sim/incumbent';
import { investedMoney, investorShare, splitSale, yearlyReturn } from '../sim/investor';
import { channelSpec, marketingReport } from '../sim/marketing';
import { operatingCashFlow, trailingRepairs } from '../sim/metrics';
import { getService } from '../sim/network';
import { raiseTerms } from '../sim/raising';
import { buryPlan, reliabilitySteps } from '../sim/reliability';
import type { Reliability } from '../sim/reliability';
import { cableDownAt, cablePrice, homesByProvider, rivalEvents } from '../sim/rivals';
import type { RivalEvent } from '../sim/rivals';
import { subscriberUnits } from '../sim/sales';
import { cornerName } from '../sim/streets';
import type { AdviceAction, AdviceId, CabinetId, Command, GameState, SegmentId } from '../sim/types';
import { BUDGET_STOPS, MORE_MONEY, moreWouldPay, pushWords, reasonNow } from './belleWords';
import type { CastId, Mood } from './cast';
import { speedWords } from './competition';
import { formatMoney, formatNumber, formatPercent, MONTH_NAMES, plural } from './format';
import { keepCash, payback } from './construction';
import { healthWordOf } from './health';
import { ideaBudget } from './ideas';
import { wantsWords } from './investorWords';
import { openOrders, partStatus, pickPart } from './jobWatch';

/** The most letters beside a face: with the face, about a quarter of a computer's row. */
export const SAY_WORDS_MAX = 30;

export type SuggestionDo =
  /** Send these to the game, and say `done` when they went through. */
  | { kind: 'commands'; commands: Command[]; done: string }
  | { kind: 'push'; cabinet: CabinetId }
  | { kind: 'go'; action: AdviceAction }
  /** Juno's "Where to build next" card. */
  | { kind: 'ideas' }
  /** The full books for last month. */
  | { kind: 'books' };

export interface SuggestionButton {
  label: string;
  does: SuggestionDo;
}

export interface Suggestion {
  who: CastId;
  /** The job they speak from, when it is not their usual one: Belle does the marketing too. */
  job?: string;
  /** What "Not now" puts off (advisor.snoozeAdvice), or null for how things are going: nothing new. */
  key: string | null;
  mood: Mood;
  /** Beside the face, at most SAY_WORDS_MAX letters. */
  text: string;
  /** One or two sentences behind a tap. */
  detail: string;
  /** The first is the one Juno and the others mean. */
  buttons: SuggestionButton[];
}

/** Advice an alert under the top bar says already (events.ts), by the alert's key. */
export const ALERT_SAYS: Readonly<Record<string, string>> = { cabinetFull: 'addSplitter:', coFull: 'addOltCard', internet: 'orderCircuit', offer: 'say:' };

/** The row under the top bar, left to right. */
export const SAY_ORDER: readonly CastId[] = ['engineer', 'care', 'crew', 'accountant', 'banker', 'investor', 'rival'];

const go = (label: string, panel: Extract<AdviceAction, { kind: 'openPanel' }>['panel']): SuggestionButton => ({ label, does: { kind: 'go', action: { kind: 'openPanel', panel } } });
const show = (action: AdviceAction): SuggestionButton => ({ label: 'Show me', does: { kind: 'go', action } });
const send = (label: string, done: string, ...commands: Command[]): SuggestionButton => ({ label, does: { kind: 'commands', commands, done } });
const WORKS = go('See construction', 'construction');
const BUILD: SuggestionButton = { label: 'Where to build next', does: { kind: 'ideas' } };

/** Juno's buttons: what this is about, and always where to build next, which their face opens when there is nothing else. */
const withIdeas = (...buttons: SuggestionButton[]): SuggestionButton[] => [...buttons.slice(0, 1), BUILD];

// ---------------------------------------------------------------------------
// The advisor's advice, by whose job it is
// ---------------------------------------------------------------------------

const MARKETING = 'marketing';

interface Voice {
  who: CastId;
  job?: string;
  mood: Mood;
  text: string;
  /** The sentences behind a tap, when the advice's own title and reason do not read well as something said. */
  detail?(plan: AdvicePlan, state: GameState): string;
  buttons(plan: AdvicePlan): SuggestionButton[];
}

const reasonOnly = ({ advice }: AdvicePlan) => advice.why;

/** "Upgrade for $1,800" */
const priced = (verb: string, cost: number | null) => (cost ? `${verb} for ${formatMoney(cost)}` : verb);

/** The advice's own commands, when it has any that can go ahead today. */
const doIt = ({ advice, commands }: AdvicePlan, verb: string, done: string): SuggestionButton[] => (commands.length > 0 ? [send(priced(verb, advice.cost), done, ...commands)] : []);

/** "Laurel Ave & 13th St: it's full and 42 homes are waiting. Costs $1,800." */
function placeFirst({ advice }: AdvicePlan, state: GameState): string {
  const { action, why } = advice;
  const node = action.kind === 'focusCabinet' ? state.network.cabinets.find((c) => c.id === action.cabinet)?.node : undefined;
  const place = action.kind === 'focusSegment' ? state.city.segments[action.segment]?.name : node === undefined ? undefined : cornerName(state.city, node);
  return place === undefined ? why : `${place}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`;
}

/**
 * Who says a rule's advice, and how. Rules that are not here are an alert
 * already (outages, a cable deal, loans called), or are Juno's build card
 * (firstBuild, expand).
 */
const VOICES: Partial<Record<AdviceId, Voice>> = {
  addSplitter: { who: 'engineer', mood: 'thinking', text: 'A cabinet needs more ports', detail: placeFirst, buttons: (p) => withIdeas(...doIt(p, 'Upgrade it', 'Cabinet upgraded'), show(p.advice.action)) },
  addOltCard: { who: 'engineer', mood: 'thinking', text: 'The CO is nearly full', detail: reasonOnly, buttons: (p) => withIdeas(...doIt(p, 'Add a card', 'Card added at the CO'), go('Open the CO', 'olt')) },
  orderCircuit: { who: 'engineer', mood: 'thinking', text: 'Internet is filling up', buttons: () => withIdeas(go('Open the CO', 'olt')) },
  openTown: { who: 'engineer', mood: 'delighted', text: 'Ready for a second town', detail: reasonOnly, buttons: () => withIdeas(go('See the towns', 'towns')) },
  stormUnderground: { who: 'crew', mood: 'worried', text: 'One street keeps breaking', detail: placeFirst, buttons: (p) => [...doIt(p, 'Bury it', 'Crews will bury that cable'), show(p.advice.action)] },
  support: { who: 'care', mood: 'explaining', text: 'Change our support?', detail: reasonOnly, buttons: (p) => [...doIt(p, 'Do it', 'Support changed'), go('See customers', 'customers')] },
  growCustomers: { who: 'care', job: MARKETING, mood: 'explaining', text: 'A way to more customers', detail: reasonOnly, buttons: (p) => [...doIt(p, 'Do it', 'Marketing changed'), go('See marketing', 'marketing')] },
  cashRunway: { who: 'accountant', mood: 'worried', text: 'Cash is running low', detail: reasonOnly, buttons: () => [go('Open the bank', 'bank'), { label: 'See the books', does: { kind: 'books' } }] },
  takeRate: { who: 'accountant', mood: 'thinking', text: 'Our prices slow sign-ups', detail: reasonOnly, buttons: () => [go('See prices', 'pricing')] },
  pricing: { who: 'accountant', mood: 'thinking', text: 'One price looks off', buttons: () => [go('See prices', 'pricing')] },
  lineup: { who: 'accountant', mood: 'explaining', text: 'Sell a cheaper plan too?', buttons: () => [go('See prices', 'pricing')] },
  redCpp: { who: 'accountant', mood: 'thinking', text: 'Homes cost a lot to reach', detail: reasonOnly, buttons: () => [{ label: 'Cheaper streets', does: { kind: 'ideas' } }, go('Open the bank', 'bank')] },
  paymentShort: { who: 'banker', mood: 'worried', text: 'A loan payment is coming', detail: reasonOnly, buttons: () => [go('Open the bank', 'bank')] },
  covenantCure: { who: 'banker', mood: 'worried', text: 'Close to our limits', buttons: () => [go('Open the bank', 'bank')] },
  frozenSweep: { who: 'banker', mood: 'thinking', text: 'How to borrow again', buttons: () => [go('Open the bank', 'bank')] },
};

/** Words for the advice that covers more than one thing. */
function wordsFor(plan: AdvicePlan, voice: Voice): Pick<Suggestion, 'text' | 'mood' | 'buttons'> {
  const { advice, commands } = plan;
  const said = { text: voice.text, mood: voice.mood, buttons: voice.buttons(plan) };
  if (advice.key === 'orderCircuit:spare') return { ...said, text: 'A circuit we can give up' };
  if (advice.id === 'support') {
    const [change] = commands;
    if (change?.type === 'setSupport') return { ...said, text: change.level === 'great' ? 'Great support would pay' : 'Support costs too much' };
  }
  if (advice.key === 'growCustomers:referrals') return { ...said, text: 'Try referral credits?', buttons: [...doIt({ ...plan, advice: { ...advice, cost: null } }, 'Turn them on', 'Referral credits are on'), go('See marketing', 'marketing')] };
  if (advice.id === 'growCustomers') {
    const [change] = commands;
    if (change?.type === 'setMarketing') {
      const more = advice.cost !== null;
      return { ...said, text: more ? 'More marketing would pay' : 'Spend less on marketing?', buttons: [send(`Spend ${formatMoney(change.perMonth)} a month`, 'Marketing changed', change), go('See marketing', 'marketing')] };
    }
  }
  return said;
}

function fromAdvice(state: GameState, plan: AdvicePlan): Suggestion | null {
  const { advice } = plan;
  const voice = VOICES[advice.id];
  // Belle says area pushes and a better mix herself (ofBelle).
  if (!voice || advice.key.startsWith('growCustomers:campaign') || advice.key === 'growCustomers:mix' || advice.key === 'growCustomers:hint') return null;
  // A street to light is Juno's card.
  if (advice.id === 'growCustomers' && plan.commands.some((c) => c.type === 'placeCabinet' || c.type === 'layCable')) return null;
  return { who: voice.who, ...(voice.job ? { job: voice.job } : {}), key: advice.key, detail: voice.detail?.(plan, state) ?? `${advice.title}. ${advice.why}`, ...wordsFor(plan, voice) };
}

// ---------------------------------------------------------------------------
// Their own
// ---------------------------------------------------------------------------

const fresh = (state: GameState, key: string) => !isSnoozed(state, { key, severity: 'tip' });

/** Belle: marketing money with few homes left, an area worth a push, or a better way to run it. */
function ofBelle(state: GameState, advised: Suggestion | undefined): Suggestion | null {
  const { orders } = state.marketing;
  const spending = state.sales.marketingPerMonth;
  const homes = homesToWin(state);
  if (!homes.lit) return advised ?? null;
  const rival = whileCableIsDown(state) ?? newcomer(state);
  if (rival) return rival;
  if (homes.few && spending > 0 && fresh(state, 'say:fewHomes')) {
    const left = homes.left === 0 ? 'nobody new on your streets is likely to sign up' : `only about ${plural(homes.left, 'home')} on your streets ${homes.left === 1 ? 'is' : 'are'} still likely to sign up`;
    const better = orders.runs ? spending : planSpend(state).spend;
    const buttons = [
      ...(better < spending ? [send(`Spend ${formatMoney(better)} a month`, 'Marketing changed', { type: 'setMarketing', perMonth: better })] : []),
      ...(orders.runs ? [] : [send('Belle runs it', 'Belle runs marketing', { type: 'setMarketingOrders', runs: true })]),
      BUILD,
    ];
    return { who: 'care', job: MARKETING, key: 'say:fewHomes', mood: 'thinking', text: orders.runs ? 'Few homes left to win' : 'Few homes left: spend less?', detail: `We spend ${formatMoney(spending)} a month on marketing, but ${left}. New streets would bring more.`, buttons: buttons.slice(0, 2) };
  }
  const push = orders.pushes === 'ask' ? bestPush(state) : null;
  if (push) {
    return {
      who: 'care',
      job: MARKETING,
      key: pushKey(push.quote.cabinet),
      mood: 'explaining',
      text: 'An area worth a push',
      detail: `Let's go door to door around ${cornerName(state.city, push.node)}. ${pushWords(state, push)}`,
      buttons: [{ label: `Go for ${formatMoney(push.quote.cost)}`, does: { kind: 'push', cabinet: push.quote.cabinet } }, show({ kind: 'focusCabinet', cabinet: push.quote.cabinet })],
    };
  }
  if (advised?.key?.startsWith('support')) return advised;
  const bundles = buyOutBundles(state);
  if (bundles) return bundles;
  if (!orders.runs && spending > 0 && fresh(state, 'say:runIt')) {
    const waste = marketingReport(state).channels.find((c) => c.spend > 0 && c.verdict === 'poor');
    if (waste) {
      return {
        who: 'care',
        job: MARKETING,
        key: 'say:runIt',
        mood: 'friendly',
        text: 'Let me run the marketing?',
        detail: `${channelSpec(waste.channel).name}: ${formatMoney(waste.spend)} a month, and hardly anyone signs up for it. Give me the budget and I move it to what works here.`,
        buttons: [send('Belle runs it', 'Belle runs marketing', { type: 'setMarketingOrders', runs: true }), go('See marketing', 'marketing')],
      };
    }
  }
  if (orders.runs && !homes.few && fresh(state, 'say:moreBudget') && reasonNow(state) === 'full' && spending >= orders.budget && moreWouldPay(state)) {
    const raise = BUDGET_STOPS.find((s) => s >= orders.budget + MORE_MONEY);
    if (raise !== undefined) {
      return {
        who: 'care',
        job: MARKETING,
        key: 'say:moreBudget',
        mood: 'friendly',
        text: 'More budget would pay off',
        detail: `All ${formatMoney(orders.budget)} a month is working, and there are about ${plural(homes.left, 'home')} left to win. I would only spend more while it pays for itself.`,
        buttons: [send(`Up to ${formatMoney(raise)} a month`, 'Budget raised', { type: 'setMarketing', perMonth: raise }), go('See marketing', 'marketing')],
      };
    }
  }
  return advised ?? null;
}

/** Days a rival's news is worth a word after it happened, and how long before it word gets around. */
const RIVAL_NEWS_DAYS = 45;
const RIVAL_RUMOR_DAYS = 120;

const COMPETITION = go('See the competition', 'competition');

/** The rival's doings that match `is` and are news now: just happened, or (`ahead`) about to. */
function rivalTalk(state: GameState, ahead: boolean, is: (event: RivalEvent) => boolean): RivalEvent | undefined {
  const { day, rivals } = state;
  return rivalEvents(state).find((e) => is(e) && (ahead ? e.day > day && e.day <= day + RIVAL_RUMOR_DAYS : e.day <= day && e.day > rivals.since && e.day > day - RIVAL_NEWS_DAYS) && fresh(state, rivalKey(e, ahead)));
}

const rivalKey = (e: RivalEvent, ahead: boolean) => `say:rival:${ahead ? 'soon' : 'now'}:${e.who}:${e.kind}:${e.day}`;

/** Belle: cable is down around homes that are not yours yet, and a push there reaches them while it is. */
function whileCableIsDown(state: GameState): Suggestion | null {
  if (state.marketing.orders.pushes !== 'ask') return null;
  let best: { cabinet: CabinetId; node: number; homes: number; cost: number; signups: number } | null = null;
  for (const cabinet of state.network.cabinets) {
    if (cabinet.stage !== 'live' || !cableDownAt(state, cabinet.id) || !fresh(state, pushKey(cabinet.id))) continue;
    const homes = unsignedUnitsIn(state, cabinet.id);
    if (homes < CABLE_DOWN_NEWS_HOMES || (best && homes <= best.homes)) continue;
    const quote = quoteCampaign(state, cabinet.id);
    if (quote.ok && quote.pays) best = { cabinet: cabinet.id, node: cabinet.node, homes, cost: quote.cost, signups: Math.round(quote.extraSignups) };
  }
  if (!best || best.signups < 1) return null;
  return {
    who: 'care',
    job: MARKETING,
    key: pushKey(best.cabinet),
    mood: 'delighted',
    text: 'Cable is down. Go now?',
    detail: `Cable is out this month around ${cornerName(state.city, best.node)}, and ${plural(best.homes, 'home')} there ${best.homes === 1 ? 'is' : 'are'} not yours yet. Going door to door now brings about ${plural(best.signups, 'customer')}.`,
    buttons: [{ label: `Go for ${formatMoney(best.cost)}`, does: { kind: 'push', cabinet: best.cabinet } }, show({ kind: 'focusCabinet', cabinet: best.cabinet })],
  };
}

/** Belle: another company came to town, or is about to. */
function newcomer(state: GameState): Suggestion | null {
  const arrived = rivalTalk(state, false, (e) => e.who !== 'cable');
  const coming = arrived ? undefined : rivalTalk(state, true, (e) => e.kind === 'arrives');
  const event = arrived ?? coming;
  if (!event?.plan) return null;
  const { price, downMbps } = event.plan;
  const name = event.who === 'wireless' ? 'Wireless' : 'Satellite';
  const offered = state.sales.pricing.tiers.filter((t) => t.offered).map((t) => t.price);
  const mine = offered.length > 0 ? Math.min(...offered) : null;
  const offer = `${speedWords(downMbps)} for ${formatMoney(price)} a month.`;
  const answer = mine !== null && mine > price ? `Our cheapest plan is ${formatMoney(mine)}, so homes that look at the price first may pick them.` : 'Our cheapest plan costs no more than that, so we are in good shape.';
  return {
    who: 'care',
    key: rivalKey(event, !arrived),
    mood: arrived ? 'worried' : 'thinking',
    text: arrived ? (event.kind === 'arrives' ? `${name} came to town` : `${name} is faster now`) : `${name} may come to town`,
    detail: arrived ? `${offer} ${answer}` : `Customers talk about a ${name.toLowerCase()} company that wants to sell here soon. The more homes we win before that, the better.`,
    buttons: arrived ? [COMPETITION, go('See prices', 'pricing')] : [COMPETITION, BUILD],
  };
}

/** Homes tied to a cable bundle that are worth a word from Belle. */
const TIED_WORTH_IT = 15;

/** Belle: homes that want to switch but wait for their cable bundle to run out, when paying them off brings in more than it costs. */
function buyOutBundles(state: GameState): Suggestion | null {
  if (state.customers.payoffs || !fresh(state, 'say:payoffs')) return null;
  const { tied } = whyNotSwitched(state).overall;
  if (tied < TIED_WORTH_IT) return null;
  const quote = quotePayoffs(state);
  if (quote.netValue <= 0 || quote.homes < 1) return null;
  return {
    who: 'care',
    key: 'say:payoffs',
    mood: 'explaining',
    text: 'Pay off their bundles?',
    detail: `${plural(tied, 'home')} on our streets ${tied === 1 ? 'is' : 'are'} tied to a cable bundle. For ${formatMoney(BUNDLE_PAYOFF_COST)} each we pay it off, and they can switch now.`,
    buttons: [send('Pay off bundles', 'Paying off bundles', { type: 'setPayoffs', on: true }), COMPETITION],
  };
}

/** Closed months in a row that lost money, and the months of cash left at that rate, before Penny speaks up: every new company loses some at first. */
const LOSING_MONTHS = 3;
const LOSING_CASH_MONTHS = 36;

/** Preston: money for the next town; or a sale today that would leave the player making up for the investor's part. */
function ofPreston(state: GameState): Suggestion | null {
  const terms = raiseTerms(state);
  if (terms.ok && fresh(state, 'say:raise')) {
    return {
      who: 'investor',
      key: 'say:raise',
      mood: 'explaining',
      text: 'I’d pay for another town',
      detail: `Don’t sell yet, and don’t go to the bank. I would put in up to ${formatMoney(terms.max)} for a ${terms.ownsBps > 0 ? 'bigger ' : ''}part of the company, with nothing to pay each month. You open another town with it.`,
      buttons: [go('See the terms', 'raise')],
    };
  }
  if (investorShare(state) === 0 || buyoutChecks(state).some((c) => !c.ok) || !fresh(state, 'say:investorBehind')) return null;
  const { topUp } = splitSale(state, companyValue(state).net);
  if (topUp <= 0) return null;
  return {
    who: 'investor',
    key: 'say:investorBehind',
    mood: 'worried',
    text: 'I expect a better return',
    detail: `If you sold today, my part would fall short of what you promised me, and ${formatMoney(topUp)} of yours would make up for it. A better price fixes that.`,
    buttons: [go('See the goal', 'buyout')],
  };
}

/** Penny: money going out month after month, with the end in sight. */
function losing(state: GameState): Suggestion | null {
  const recent = state.finance.reports.slice(-LOSING_MONTHS);
  if (recent.length < LOSING_MONTHS || !fresh(state, 'say:losing')) return null;
  const flow = (r: (typeof recent)[number]) => operatingCashFlow(r) - (r.debt ? r.debt.annualDebtService / 12 : 0);
  if (!recent.every((r) => (r.totals.revenue ?? 0) > 0 && flow(r) < 0)) return null;
  const loss = -recent.reduce((sum, r) => sum + flow(r), 0) / LOSING_MONTHS;
  const left = Math.floor(state.finance.cash / loss);
  if (left > LOSING_CASH_MONTHS) return null;
  return {
    who: 'accountant',
    key: 'say:losing',
    mood: 'thinking',
    text: 'We lose money each month',
    detail: `About ${formatMoney(Math.round(loss / 100) * 100)} a month, before any building: the cash lasts ${left < 1 ? 'less than a month' : `about ${plural(left, 'month')}`}. More customers on the streets we have is the quickest fix.`,
    buttons: [{ label: 'See the books', does: { kind: 'books' } }, go('See marketing', 'marketing')],
  };
}

/** The share of homes lit from which that is one step away and not a long road. */
const LIT_NEARLY = 0.6;
/** A loan worth mentioning, dollars, and how many times the cash on hand it is at least. */
const LOAN_WORTH_IT = 50_000;
const LOAN_OVER_CASH = 1.5;

/** Sterling: one step from an offer, a good time to sell, or room to borrow. */
function ofSterling(state: GameState): Suggestion | null {
  const checks = buyoutChecks(state);
  const missing = checks.filter((c) => !c.ok);
  const [last] = missing;
  if (state.buyout.offer === null && missing.length === 0 && state.buyout.market.mood === 'hot' && marketTrend(state) !== 'down' && fresh(state, 'say:hotMarket')) {
    return { who: 'banker', key: 'say:hotMarket', mood: 'delighted', text: 'Buyers are paying more', detail: 'Companies like ours sell for more than usual right now. It will not last forever.', buttons: [go('See the goal', 'buyout')] };
  }
  if (state.buyout.offer === null && missing.length === 1 && last && (last.id !== 'lit' || last.value >= LIT_NEARLY) && fresh(state, `say:oneStep:${last.id}`)) {
    const what =
      last.id === 'lit'
        ? `${formatPercent(last.value)} of the homes are lit, and buyers want ${formatPercent(last.goal)}.`
        : last.id === 'cashFlow'
          ? 'Buyers want to see it make money, loan payments included, three months running.'
          : 'Buyers want to see customers paying.';
    return { who: 'banker', key: `say:oneStep:${last.id}`, mood: 'explaining', text: 'One step from an offer', detail: `Somebody would buy this company, but for one thing. ${what}`, buttons: [go('See the goal', 'buyout'), ...(last.id === 'lit' ? [BUILD] : [])] };
  }
  const health = bankHealth(state);
  if (health.called || health.level !== 'good' || subscriberUnits(state) === 0 || discountUnseen(state) || !fresh(state, 'say:borrow')) return null;
  const years = TERM_LOAN_YEARS[TERM_LOAN_YEARS.length - 1]!;
  const safe = maxSafeTermLoan(state, years, SUGGESTED_BORROWING_HEADROOM);
  if (safe < LOAN_WORTH_IT || safe < LOAN_OVER_CASH * state.finance.cash) return null;
  return {
    who: 'banker',
    key: 'say:borrow',
    mood: 'friendly',
    text: 'You could borrow to build',
    detail: `The bank would lend you ${formatMoney(safe)} over ${years} years and still rest easy. That builds sooner than saving up for it.`,
    buttons: [go('See the loan', 'bank'), BUILD],
  };
}

/** How near cable's trigger an area is when Rex starts to grumble, as a share of its homes. */
const NEAR_TRIGGER = 0.05;

/** Rex: what cable just did or is up to, or an area about to be worth a cable deal. */
function ofRex(state: GameState): Suggestion | null {
  return cableBoasts(state) ?? cableNear(state);
}

function cableBoasts(state: GameState): Suggestion | null {
  const done = rivalTalk(state, false, (e) => e.who === 'cable');
  const event = done ?? rivalTalk(state, true, (e) => e.who === 'cable');
  if (!event) return null;
  const bundles = event.kind === 'bundles';
  const years = `${BUNDLE_MONTHS / 12}-year`;
  const [text, detail] = done
    ? bundles
      ? [`Try my ${years} bundles!`, `TV, phone and internet, and they are mine for ${plural(BUNDLE_MONTHS / 12, 'year')}. On streets you have not lit yet, more homes sign one every month.`]
      : ['I am faster now!', `${speedWords(event.plan?.downMbps ?? 0)} for ${formatMoney(event.plan?.price ?? 0)} a month. Still want to switch for the speed?`]
    : bundles
      ? ['I have a plan, kid', 'Bundles. TV, phone, internet, all on one long contract. Let us see how many homes you win once they sign.']
      : ['Something fast is coming', 'My engineers are busy, and that is all I say. Enjoy being the fast one while it lasts.'];
  return { who: 'rival', key: rivalKey(event, !done), mood: done ? 'delighted' : 'friendly', text, detail, buttons: done && !bundles ? [COMPETITION, go('See prices', 'pricing')] : [COMPETITION, BUILD] };
}

function cableNear(state: GameState): Suggestion | null {
  if (!fresh(state, 'say:cableNear')) return null;
  let closest: { cabinet: CabinetId; takeRate: number; short: number } | null = null;
  for (const area of areaTakeRates(state)) {
    if (area.passings < INCUMBENT_PROMO_MIN_PASSINGS) continue;
    const record = state.sales.incumbentPromos.find((p) => p.cabinet === area.cabinet);
    if (record && state.day < record.quietUntil) continue;
    const short = (record ? retriggerTakeRate(record) : INCUMBENT_PROMO_TAKE_RATE) - area.takeRate;
    if (short <= 0 || short > NEAR_TRIGGER || (closest && short >= closest.short)) continue;
    closest = { cabinet: area.cabinet, takeRate: area.takeRate, short };
  }
  if (!closest) return null;
  const { cabinet, takeRate } = closest;
  const node = state.network.cabinets.find((c) => c.id === cabinet)?.node ?? 0;
  return {
    who: 'rival',
    key: 'say:cableNear',
    mood: 'worried',
    text: 'You take my customers!',
    detail: `${formatPercent(takeRate)} of the homes around ${cornerName(state.city, node)} buy from you now. A few more, and I cut my price there.`,
    buttons: [show({ kind: 'focusCabinet', cabinet }), go('See prices', 'pricing')],
  };
}

/** Gus speaks up about burying streets that pay for themselves within this many years, and save at least this much a year. */
const BURY_YEARS = 5;
const BURY_SAVES = 1_000;
/** The part of the cash his plan uses: where the Construction window's slider starts. */
const BURY_SHARE = 0.5;

/** Gus: overhead streets that cost more to keep fixing than to bury, with half the cash. */
function ofGus(state: GameState, risk: Reliability, advised: Suggestion | undefined): Suggestion | null {
  if (!fresh(state, 'say:bury')) return advised ?? null;
  const { cash } = state.finance;
  const plan = buryPlan(state, risk, ideaBudget(cash, BURY_SHARE));
  if (!plan || plan.years > BURY_YEARS || plan.saves < BURY_SAVES || cash - plan.cost < keepCash(state)) return advised ?? null;
  const ours = new Set(plan.streets.map((s) => s.segment));
  const broke = state.weather.repairs.filter((r) => ours.has(r.segment)).length;
  return {
    who: 'crew',
    key: 'say:bury',
    mood: 'explaining',
    text: 'Bury our weakest cable?',
    detail: `${broke > 0 ? `It broke ${broke === 1 ? 'once' : `${formatNumber(broke)} times`} in two years.` : 'It hangs on poles, right where storms hit.'} Burying ${plural(plan.streets.length, 'block')} costs ${formatMoney(plan.cost)} and pays for itself in ${payback(plan.years)}.`,
    buttons: [go('See the plan', 'construction')],
  };
}

/** Days ahead Juno looks for new homes, and how many on one street are worth a word. */
const NEW_HOMES_DAYS = 120;
const NEW_HOMES_MIN = 6;

/** Juno: homes going up soon on a street with no cable yet. */
function ofJuno(state: GameState): Suggestion | null {
  if (state.network.cabinets.length === 0) return null;
  const wired = new Set(state.network.spans.map((s) => s.segment));
  const coming = new Map<SegmentId, number>();
  for (const p of state.city.parcels) {
    if (p.appearsDay > state.day && p.appearsDay <= state.day + NEW_HOMES_DAYS && !wired.has(p.segment)) coming.set(p.segment, (coming.get(p.segment) ?? 0) + p.units);
  }
  const [most] = [...coming].filter(([segment]) => fresh(state, `say:newHomes:${segment}`)).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  if (!most || most[1] < NEW_HOMES_MIN) return null;
  const [segment, homes] = most;
  return {
    who: 'engineer',
    key: `say:newHomes:${segment}`,
    mood: 'explaining',
    text: 'New homes are going up',
    detail: `${formatNumber(homes)} new homes open on ${state.city.segments[segment]?.name ?? 'one street'} in the next few months, and nobody has cable there yet.`,
    buttons: withIdeas(show({ kind: 'focusSegment', segment })),
  };
}

/**
 * What each of them has to say now, worked out one step at a time (each `yield`
 * is a good place to let the map draw a frame); the last value is the lot.
 * Nobody says anything once the game is over.
 */
export function* suggestionSteps(state: GameState): Generator<undefined, Map<CastId, Suggestion>> {
  const said = new Map<CastId, Suggestion>();
  if (state.gameOver) return said;
  for (const plan of advicePlans(state)) {
    const suggestion = fromAdvice(state, plan);
    // The advisor's order: the first for each of them matters most.
    if (suggestion && !said.has(suggestion.who)) said.set(suggestion.who, suggestion);
  }
  yield;
  const belle = ofBelle(state, said.get('care'));
  if (belle) said.set('care', belle);
  yield;
  const gus = ofGus(state, yield* reliabilitySteps(state), said.get('crew'));
  if (gus) said.set('crew', gus);
  yield;
  for (const own of [losing, ofJuno, ofSterling, ofPreston, ofRex]) {
    const suggestion = own(state);
    if (suggestion && !said.has(suggestion.who)) said.set(suggestion.who, suggestion);
  }
  return said;
}

/** suggestionSteps in one go. */
export function suggestionsOf(state: GameState): Map<CastId, Suggestion> {
  const steps = suggestionSteps(state);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// ---------------------------------------------------------------------------
// How things are going
// ---------------------------------------------------------------------------

/** What a character says when there is nothing new: how their part of the business is doing. */
export function statusOf(state: GameState, who: CastId): Suggestion {
  const say = (mood: Mood, text: string, detail: string, ...buttons: SuggestionButton[]): Suggestion => ({ who, key: null, mood, text, detail, buttons });
  const customers = subscriberUnits(state);
  const last = state.finance.reports.at(-1);
  switch (who) {
    case 'engineer':
      return say('friendly', 'Where to build next', 'I know the best streets to build next, and what each home there costs.', BUILD);
    case 'care': {
      const { orders } = state.marketing;
      const spending = state.sales.marketingPerMonth;
      const money = orders.runs
        ? spending === orders.budget
          ? `I spend ${formatMoney(spending)} a month on marketing.`
          : `I spend ${formatMoney(spending)} of the ${formatMoney(orders.budget)} a month for marketing.`
        : `You spend ${formatMoney(spending)} a month on marketing.`;
      const mood = last?.customers;
      const asked = mood ? mood.happy + mood.okay + mood.unhappy : 0;
      if (customers === 0) return say('friendly', 'No customers yet', 'They sign up once a street is lit. Then I tell everyone about it.', go('See marketing', 'marketing'));
      if (!mood || asked === 0) return say('friendly', `${formatNumber(customers)} customers`, money, go('See customers', 'customers'), go('See marketing', 'marketing'));
      const happy = mood.happy / asked;
      return say(happy >= 0.6 ? 'delighted' : happy >= 0.4 ? 'thinking' : 'worried', `${formatPercent(happy)} are happy`, `${mood.unhappy === 0 ? 'Nobody is unhappy.' : `${formatNumber(mood.unhappy)} of ${formatNumber(asked)} customers ${mood.unhappy === 1 ? 'is' : 'are'} unhappy.`} ${money}`, go('See customers', 'customers'), go('See marketing', 'marketing'));
    }
    case 'crew': {
      const orders = openOrders(state);
      const parts = orders.map((order) => pickPart(state, order, null)).filter((part) => part !== null);
      const repairs = trailingRepairs(state.finance.reports);
      const cost = repairs > 0 ? ` Repairs cost ${formatMoney(repairs)} over the last year.` : '';
      const [next] = parts.map((part) => { const { stage, daysLeft } = partStatus(state, part); return { part, stage, days: daysLeft }; }).sort((a, b) => a.days - b.days);
      if (!next) return say('friendly', 'My crews are ready', `No jobs right now. Lay cable or place a cabinet, and we get going.${cost}`, WORKS, BUILD);
      const segment = next.part.kind === 'cabinet' ? null : state.network.spans.find((s) => s.id === next.part.id)?.segment;
      const place = next.part.kind === 'cabinet' ? show({ kind: 'focusCabinet', cabinet: next.part.id }) : segment === null || segment === undefined ? null : show({ kind: 'focusSegment', segment });
      return say('friendly', `${plural(orders.length, 'job')} under way`, `The next one ${next.stage === 'permit' ? 'gets its permit' : 'is done'} ${next.days <= 1 ? 'tomorrow' : `in ${plural(next.days, 'day')}`}.${cost}`, ...(place ? [place] : []), WORKS);
    }
    case 'accountant': {
      const cash = `Cash is ${formatMoney(state.finance.cash)}.`;
      if (!last) return say('friendly', 'The books are open', `${cash} My first report comes at the end of the month.`, go('Open the bank', 'bank'));
      const month = MONTH_NAMES[last.month - 1] ?? '';
      const how = last.net === 0 ? 'came out even' : `ended ${formatMoney(Math.abs(last.net))} ${last.net > 0 ? 'up' : 'down'}`;
      return say(last.net >= 0 ? 'delighted' : 'friendly', `${month}: ${last.net > 0 ? 'up' : last.net < 0 ? 'down' : 'even'}`, `${month} ${how}, everything counted. ${cash}`, { label: 'See the books', does: { kind: 'books' } }, go('See prices', 'pricing'));
    }
    case 'banker': {
      const debt = totalDebt(state);
      if (debt === 0) return say('friendly', 'You owe nothing', customers === 0 ? 'The bank starts to lend once customers pay you.' : 'When there is a street worth building, come and see me.', go('Open the bank', 'bank'), go('See the goal', 'buyout'));
      return say('friendly', `Bank: ${healthWordOf(bankHealth(state))}`, `You owe the bank ${formatMoney(debt)}. I look at how that compares with what you earn, every month.`, go('Open the bank', 'bank'), go('See the goal', 'buyout'));
    }
    case 'investor': {
      const goal = go('See the goal', 'buyout');
      const terms = raiseTerms(state);
      const next = terms.ok ? `I would put in up to ${formatMoney(terms.max)} for another town.` : `I would pay for another town, but not yet. ${terms.reason}.`;
      if (investorShare(state) === 0) return say('friendly', 'It is all your money', `You started on your own savings, so nobody else owns a part. ${next}`, goal);
      const { net, price, earnings } = companyValue(state);
      const towns = state.towns.length + 1;
      const put = towns > 1 ? `I have ${formatMoney(investedMoney(state))} in the whole company and want ${wantsWords(state)}. Your ${towns} towns are worth ${formatMoney(price)} today.` : `I put in ${formatMoney(investedMoney(state))} and want ${wantsWords(state)} when you sell.`;
      if (earnings <= 0) return say('friendly', 'My money is in', `${put} Nothing to pay until ${towns > 1 ? 'you sell' : 'then'}.`, goal);
      const { investor, topUp } = splitSale(state, net);
      const rate = yearlyReturn(state, investor);
      if (topUp > 0 || rate === null) return say('thinking', 'Grow it first', `${put} A sale today would not get me there yet.`, goal);
      return say('delighted', `${formatPercent(rate)} a year so far`, `${put} A sale today would make me ${formatPercent(rate)} a year. ${next}`, goal);
    }
    case 'rival': {
      const passed = getService(state).passings;
      if (passed === 0) return say('delighted', 'They all pay me', `Every home in ${state.city.name} pays me ${formatMoney(cablePrice(state))} a month. Good luck, kid.`, COMPETITION, go('See prices', 'pricing'));
      const homes = homesByProvider(state);
      const share = customers / passed;
      return say(share >= 0.5 ? 'worried' : 'delighted', `${formatNumber(homes.cable)} homes stay with me`, `That is ${formatPercent(homes.cable / Math.max(1, homes.total))} of ${state.city.name}, and they pay me ${formatMoney(cablePrice(state))} a month.`, COMPETITION, go('See prices', 'pricing'));
    }
  }
}
