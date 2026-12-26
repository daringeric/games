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
import { BUYOUT_FLOW_MONTHS, BUNDLE_MONTHS, BUNDLE_PAYOFF_COST, CABLE_DOWN_NEWS_HOMES, INCUMBENT_PROMO_MIN_PASSINGS, INCUMBENT_PROMO_TAKE_RATE, RAISE_LIT_SHARE, TERM_LOAN_YEARS } from '../sim/balance';
import { buyoutChecks, companyValue, marketTrend } from '../sim/buyout';
import { quoteCampaign, quotePayoffs, unsignedUnitsIn, whyNotSwitched } from '../sim/customers';
import { bankHealth, maxSafeTermLoan, totalDebt } from '../sim/debt';
import { areaTakeRates, retriggerTakeRate } from '../sim/incumbent';
import { investedMoney, investorShare, splitSale, yearlyReturn } from '../sim/investor';
import { channelSpec, marketingReport } from '../sim/marketing';
import { operatingCashFlow, trailingRepairs } from '../sim/metrics';
import { getService } from '../sim/network';
import { townName } from '../sim/region';
import { raiseTerms } from '../sim/raising';
import type { RaiseTerms } from '../sim/raising';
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
  addSplitter: { who: 'engineer', mood: 'thinking', text: 'Cabinet’s tight: split light', detail: placeFirst, buttons: (p) => withIdeas(...doIt(p, 'Upgrade it', 'Cabinet upgraded'), show(p.advice.action)) },
  addOltCard: { who: 'engineer', mood: 'thinking', text: 'CO needs a port in a storm', detail: reasonOnly, buttons: (p) => withIdeas(...doIt(p, 'Add a card', 'Card added at the CO'), go('Open the CO', 'olt')) },
  orderCircuit: { who: 'engineer', mood: 'thinking', text: 'Internet is filling up', buttons: () => withIdeas(go('Open the CO', 'olt')) },
  openTown: { who: 'engineer', mood: 'delighted', text: 'Let’s light another town!', detail: reasonOnly, buttons: () => withIdeas(go('See the towns', 'towns')) },
  stormUnderground: { who: 'crew', mood: 'worried', text: 'One street keeps breaking', detail: placeFirst, buttons: (p) => [...doIt(p, 'Bury it', 'Crews will bury that cable'), show(p.advice.action)] },
  support: { who: 'care', mood: 'explaining', text: 'Change our support?', detail: reasonOnly, buttons: (p) => [...doIt(p, 'Do it', 'Support changed'), go('See customers', 'customers')] },
  growCustomers: { who: 'care', job: MARKETING, mood: 'explaining', text: 'A way to more customers', detail: reasonOnly, buttons: (p) => [...doIt(p, 'Do it', 'Marketing changed'), go('See marketing', 'marketing')] },
  cashRunway: { who: 'accountant', mood: 'worried', text: 'Bottom line: cash is low', detail: reasonOnly, buttons: () => [go('Open the bank', 'bank'), { label: 'See the books', does: { kind: 'books' } }] },
  takeRate: { who: 'accountant', mood: 'thinking', text: 'High prices don’t make cents', detail: reasonOnly, buttons: () => [go('See prices', 'pricing')] },
  pricing: { who: 'accountant', mood: 'thinking', text: 'One price doesn’t add up', buttons: () => [go('See prices', 'pricing')] },
  lineup: { who: 'accountant', mood: 'explaining', text: 'Try a penny-wise plan too?', buttons: () => [go('See prices', 'pricing')] },
  redCpp: { who: 'accountant', mood: 'thinking', text: 'Homes cost a pretty penny', detail: reasonOnly, buttons: () => [{ label: 'Cheaper streets', does: { kind: 'ideas' } }, go('Open the bank', 'bank')] },
  paymentShort: { who: 'banker', mood: 'worried', text: 'A payment comes due soon', detail: reasonOnly, buttons: () => [go('Open the bank', 'bank')] },
  covenantCure: { who: 'banker', mood: 'worried', text: 'You’re testing my limits', buttons: () => [go('Open the bank', 'bank')] },
  frozenSweep: { who: 'banker', mood: 'thinking', text: 'Unlocking the vault again', buttons: () => [go('Open the bank', 'bank')] },
};

/** Words for the advice that covers more than one thing. */
function wordsFor(plan: AdvicePlan, voice: Voice): Pick<Suggestion, 'text' | 'mood' | 'buttons'> {
  const { advice, commands } = plan;
  const said = { text: voice.text, mood: voice.mood, buttons: voice.buttons(plan) };
  if (advice.key === 'orderCircuit:spare') return { ...said, text: 'A circuit we can give up' };
  if (advice.id === 'support') {
    const [change] = commands;
    if (change?.type === 'setSupport') return { ...said, text: change.level === 'great' ? 'Great support pays in smiles' : 'Good support pays in smiles' };
  }
  if (advice.key === 'growCustomers:referrals') return { ...said, text: 'Reward word of mouth?', buttons: [...doIt({ ...plan, advice: { ...advice, cost: null } }, 'Turn them on', 'Referral credits are on'), go('See marketing', 'marketing')] };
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
    return {
      who: 'care',
      job: MARKETING,
      key: 'say:fewHomes',
      mood: 'thinking',
      text: orders.runs ? 'Nearly a full house here' : 'Full house. Dial back ads?',
      detail: `We’re spending ${formatMoney(spending)} a month to buzz streets where ${left}. Light new blocks so I have fresh doors to knock on!`,
      buttons: buttons.slice(0, 2),
    };
  }
  const push = orders.pushes === 'ask' ? bestPush(state) : null;
  if (push) {
    return {
      who: 'care',
      job: MARKETING,
      key: pushKey(push.quote.cabinet),
      mood: 'explaining',
      text: 'Time to ring some doorbells!',
      detail: `Let’s knock on doors around ${cornerName(state.city, push.node)}. They’ll love the signal! ${pushWords(state, push)}`,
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
        text: 'Hand me the megaphone?',
        detail: `${channelSpec(waste.channel).name} is ${formatMoney(waste.spend)} a month of dead air. Hand me the budget and I’ll dial it into what’s actually ringing!`,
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
        detail: `All ${formatMoney(orders.budget)} a month is ringing in sign-ups, with about ${plural(homes.left, 'home')} left to win. I’ll only spend more while it pays for itself.`,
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
    text: 'Cable’s out. Ring their bells!',
    detail: `Rex’s cable is out around ${cornerName(state.city, best.node)}, and ${plural(best.homes, 'home')} still ${best.homes === 1 ? 'needs' : 'need'} a lifeline! A push now brings about ${plural(best.signups, 'customer')}.`,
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
    detail: `${plural(tied, 'home')} on our streets ${tied === 1 ? 'is' : 'are'} tied to Rex’s bundle. For ${formatMoney(BUNDLE_PAYOFF_COST)} each we cut their cord so they can switch now!`,
    buttons: [send('Pay off bundles', 'Paying off bundles', { type: 'setPayoffs', on: true }), COMPETITION],
  };
}

/** Closed months in a row that lost money, and the months of cash left at that rate, before Penny speaks up: every new company loses some at first. */
const LOSING_MONTHS = 3;
const LOSING_CASH_MONTHS = 36;

/** What Preston says about paying for another town: an offer, what it still takes, or why it won't come. */
export function backing(state: GameState, terms: RaiseTerms): string {
  const first = (what: string) => `I believe in you and will back your expansion to another town, just ${what} first.`;
  switch (terms.why) {
    case null:
      return `I’d gladly put up to ${formatMoney(terms.max)} behind your next town.`;
    case 'light':
      return first(`finish lighting ${formatPercent(RAISE_LIT_SHARE)} of ${state.towns.length > 0 && terms.town !== null ? townName(state, terms.town) : 'this town'}`);
    case 'customers':
      return first('win some paying customers');
    case 'cashFlow':
      return first(`cover your bills and loan payments for ${BUYOUT_FLOW_MONTHS} months`);
    case 'worth':
      return first('grow what the company is worth');
    case 'openFirst':
      return 'I believe in you. Open the next town with the money you’ve already raised, then we’ll talk about another.';
    case 'limit':
      return 'I may be in too deep. I can’t back any more right now.';
    case 'noTown':
      return 'You’ve opened every town around here, so let’s build toward a great sale.';
    case 'over':
      return '';
  }
}

/** Preston: money for the next town; or a sale today that would leave the player making up for the investor's part. */
function ofPreston(state: GameState): Suggestion | null {
  const terms = raiseTerms(state);
  if (terms.ok && fresh(state, 'say:raise')) {
    return {
      who: 'investor',
      key: 'say:raise',
      mood: 'explaining',
      text: terms.ownsBps > 0 ? 'Ready to double down?' : 'Care for a capital idea?',
      detail: `Skip the bank and hold off on the exit. I’ll put up to ${formatMoney(terms.max)} into the company for a ${terms.ownsBps > 0 ? 'bigger ' : ''}stake, with zero monthly payments. Let’s add another town to the portfolio.`,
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
    text: 'Let’s build a better exit',
    detail: `I’m all for happy returns, just not from your pocket. Selling today falls short, so ${formatMoney(topUp)} of your share would top up mine. Grow the price first.`,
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
    text: 'Monthly books are in the red',
    detail: `By my count, we’re down about ${formatMoney(Math.round(loss / 100) * 100)} a month before building. Cash lasts ${left < 1 ? 'under a month' : `about ${plural(left, 'month')}`}. Filling lit streets gets us back in the black fastest.`,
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
    return { who: 'banker', key: 'say:hotMarket', mood: 'delighted', text: 'A market of great interest', detail: 'Buyers are paying handsomely for fiber companies right now. Take that to the bank while it lasts.', buttons: [go('See the goal', 'buyout')] };
  }
  if (state.buyout.offer === null && missing.length === 1 && last && (last.id !== 'lit' || last.value >= LIT_NEARLY) && fresh(state, `say:oneStep:${last.id}`)) {
    const what =
      last.id === 'lit'
        ? `${formatPercent(last.value)} of the homes are lit, and buyers want ${formatPercent(last.goal)}.`
        : last.id === 'cashFlow'
          ? 'Buyers want to see it make money, loan payments included, three months running.'
          : 'Buyers want to see customers paying.';
    return { who: 'banker', key: `say:oneStep:${last.id}`, mood: 'explaining', text: 'One box left to check', detail: `A buyer is nearly ready to sign the check, save for one detail. ${what}`, buttons: [go('See the goal', 'buyout'), ...(last.id === 'lit' ? [BUILD] : [])] };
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
    text: 'Credit where credit’s due',
    detail: `You’ve earned solid footing. I’ll lend ${formatMoney(safe)} over ${years} years and sleep soundly. Faster than saving every dime.`,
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
      ? [`Locked in: ${years} bundles!`, `TV, landline, internet, and ${plural(BUNDLE_MONTHS / 12, 'year')} of glorious fine print. Wait too long to light a street, and they’re all mine.`]
      : ['Copper just got faster!', `${speedWords(event.plan?.downMbps ?? 0)} down for ${formatMoney(event.plan?.price ?? 0)} a month! Upload speed? Nobody uses that anyway.`]
    : bundles
      ? ['Wait for my fine print, kid', 'TV, phone, internet: all coaxed onto one long contract. Good luck prying homes loose once they sign.']
      : ['Stay tuned for faster coax', 'My crews are tuning up the copper, 9 to 5, give or take a week. Enjoy being the fast one while it lasts.'];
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
    text: 'Hands off my coax, kid!',
    detail: `${formatPercent(takeRate)} around ${cornerName(state.city, node)} ditched me for your glass wire! A few more, and I slash prices there.`,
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
    detail: `${broke > 0 ? `It broke ${broke === 1 ? 'once' : `${formatNumber(broke)} times`} in two years.` : 'Those aerial strands are hanging right in storm alley.'} Boring ${plural(plan.streets.length, 'block')} runs ${formatMoney(plan.cost)} and pays back in ${payback(plan.years)}. Boring work, literally!`,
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
    detail: `Spotted ${formatNumber(homes)} new homes framing up on ${state.city.segments[segment]?.name ?? 'one street'}. Let’s get in the trenches before cable does!`,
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
      return say('friendly', 'Where to build next', 'Map’s rolled out and pencil’s sharp. Let’s pick the brightest streets for your buck.', BUILD);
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
      if (customers === 0) return say('friendly', 'Headset on, standing by!', 'Light a street and the phones will start ringing. I’ll handle the warm welcome!', go('See marketing', 'marketing'));
      if (!mood || asked === 0) return say('friendly', `${formatNumber(customers)} customers`, money, go('See customers', 'customers'), go('See marketing', 'marketing'));
      const happy = mood.happy / asked;
      return say(
        happy >= 0.6 ? 'delighted' : happy >= 0.4 ? 'thinking' : 'worried',
        happy >= 0.6 ? `${formatPercent(happy)} happy: good vibes!` : `${formatPercent(happy)} happy right now`,
        `${mood.unhappy === 0 ? 'All smiles on the line, not a single complaint!' : `${formatNumber(mood.unhappy)} of ${formatNumber(asked)} ${mood.unhappy === 1 ? 'needs' : 'need'} a little TLC.`} ${money}`,
        go('See customers', 'customers'),
        go('See marketing', 'marketing'),
      );
    }
    case 'crew': {
      const orders = openOrders(state);
      const parts = orders.map((order) => pickPart(state, order, null)).filter((part) => part !== null);
      const repairs = trailingRepairs(state.finance.reports);
      const cost = repairs > 0 ? ` Repairs cost ${formatMoney(repairs)} over the last year.` : '';
      const [next] = parts.map((part) => { const { stage, daysLeft } = partStatus(state, part); return { part, stage, days: daysLeft }; }).sort((a, b) => a.days - b.days);
      if (!next) return say('friendly', 'Hard hats on, ready to roll', `Boots laced and shovels sharp. Lay cable or drop a cabinet and we’ll dig right in.${cost}`, WORKS, BUILD);
      const segment = next.part.kind === 'cabinet' ? null : state.network.spans.find((s) => s.id === next.part.id)?.segment;
      const place = next.part.kind === 'cabinet' ? show({ kind: 'focusCabinet', cabinet: next.part.id }) : segment === null || segment === undefined ? null : show({ kind: 'focusSegment', segment });
      return say('friendly', `${plural(orders.length, 'job')} under way`, `Crews are carrying their weight! Next ${next.stage === 'permit' ? 'permit clears' : 'job wraps'} ${next.days <= 1 ? 'tomorrow' : `in ${plural(next.days, 'day')}`}.${cost}`, ...(place ? [place] : []), WORKS);
    }
    case 'accountant': {
      const cash = `Cash is ${formatMoney(state.finance.cash)}.`;
      if (!last) return say('friendly', 'Fresh ledger, all balanced', `${cash} Calculator’s warmed up. My first tally arrives at month end, and every cent will check out.`, go('Open the bank', 'bank'));
      const month = MONTH_NAMES[last.month - 1] ?? '';
      const how = last.net === 0 ? 'balanced to the cent' : `closed ${formatMoney(Math.abs(last.net))} ${last.net > 0 ? 'ahead' : 'down'}`;
      return say(last.net >= 0 ? 'delighted' : 'friendly', `${month}: ${last.net > 0 ? 'in the black' : last.net < 0 ? 'in the red' : 'all even'}`, `By my count, ${month} ${how}. ${cash} Open the books if you want every line.`, { label: 'See the books', does: { kind: 'books' } }, go('See prices', 'pricing'));
    }
    case 'banker': {
      const debt = totalDebt(state);
      if (debt === 0) return say('friendly', 'A spotless ledger', customers === 0 ? 'My vault opens once customers are paying you. Earn their business first, then we’ll talk terms.' : 'Not a dime owed. When a street merits capital, my vault door is open.', go('Open the bank', 'bank'), go('See the goal', 'buyout'));
      return say('friendly', `Bank: ${healthWordOf(bankHealth(state))}`, `Your balance stands at ${formatMoney(debt)}. Every month close I weigh it against your earnings, purely on principle.`, go('Open the bank', 'bank'), go('See the goal', 'buyout'));
    }
    case 'investor': {
      const goal = go('See the goal', 'buyout');
      const terms = raiseTerms(state);
      const next = backing(state, terms);
      if (investorShare(state) === 0) return say('friendly', 'All yours, but keep my card', `Self-funded? I respect the hustle, even if my portfolio misses out. ${next}`, goal);
      const { net, price, earnings } = companyValue(state);
      const towns = state.towns.length + 1;
      const put = towns > 1 ? `I’ve got ${formatMoney(investedMoney(state))} riding on all ${towns} towns (${formatMoney(price)} worth today) and want ${wantsWords(state)}.` : `I put ${formatMoney(investedMoney(state))} into your company and expect ${wantsWords(state)} at the exit.`;
      if (earnings <= 0) return say('friendly', 'I’m bought in. Now build!', `${put} Zero monthly bills, just bring me happy returns.`, goal);
      const { investor, topUp } = splitSale(state, net);
      const rate = yearlyReturn(state, investor);
      if (topUp > 0 || rate === null) return say('thinking', 'Needs more upside first', `${put} A sale today wouldn’t hit my number. Keep building that upside.`, goal);
      const riding = towns > 1 ? `I’ve got ${formatMoney(investedMoney(state))} riding on all ${towns} towns.` : `I put ${formatMoney(investedMoney(state))} into your company.`;
      return say('delighted', `${formatPercent(rate)}/yr: capital work!`, `${riding} Selling today makes me ${formatPercent(rate)} a year. Happy returns! ${next}`, goal);
    }
    case 'rival': {
      const passed = getService(state).passings;
      if (passed === 0) return say('delighted', 'Copper is still king', `Every home in ${state.city.name} pays me ${formatMoney(cablePrice(state))} a month, plus fees. Good luck coaxing them away.`, COMPETITION, go('See prices', 'pricing'));
      const homes = homesByProvider(state);
      const share = customers / passed;
      const pct = formatPercent(homes.cable / Math.max(1, homes.total));
      const price = formatMoney(cablePrice(state));
      const detail = share >= 0.5 ? `Only ${pct} of ${state.city.name} left on my ${price} a month plan. Just a temporary blip!` : `That’s ${pct} of ${state.city.name} paying me ${price} a month. Who needs upload speed?`;
      return say(share >= 0.5 ? 'worried' : 'delighted', `${formatNumber(homes.cable)} homes still on coax`, detail, COMPETITION, go('See prices', 'pricing'));
    }
  }
}
