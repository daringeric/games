// What the Marketing window says for Belle (marketingPanel.ts): what she
// makes of things in a line, what the month's spending is and why it is not
// more, and each thing she did. Pure (belleWords.test.ts).

import { planSpend } from '../sim/autoMarketing';
import type { PushIdea, SpendPlan } from '../sim/autoMarketing';
import { formatDate } from '../sim/calendar';
import { customerAreas, quoteMarketing } from '../sim/customers';
import { channelSpec, costVerdict } from '../sim/marketing';
import { cornerName } from '../sim/streets';
import type { ChannelId, GameState, MarketingDeed, MarketingOrders, MarketingReport, SpendReason } from '../sim/types';
import type { Mood } from './cast';
import { formatMoney, formatNumber, plural } from './format';
import type { PictureId } from './pictures';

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
export const MORE_MONEY = 500;

/** The budget dial's stops, dollars a month. */
export const BUDGET_STOPS: readonly number[] = [0, 100, 200, 300, 400, 500, 750, 1_000, 1_500, 2_000, 3_000, 4_000, 6_000, 8_000, 10_000, 15_000, 20_000, 30_000];

/** Would MORE_MONEY more a month, on today's mix, sign customers at a good price? */
export function moreWouldPay(state: GameState): boolean {
  const now = quoteMarketing(state, state.sales.marketingPerMonth);
  const raised = quoteMarketing(state, state.sales.marketingPerMonth + MORE_MONEY);
  const extra = raised.extraPerMonth - now.extraPerMonth;
  if (!raised.ok || !(extra >= 0.05)) return false;
  const verdict = costVerdict(state, MORE_MONEY / extra);
  return verdict === 'great' || verdict === 'good';
}

const LIGHT_FIRST: MarketerSays = { mood: 'explaining', text: 'Light a street first. Then let’s get phones ringing!', channel: null };
const RAISE: MarketerSays = { mood: 'friendly', text: 'Great reception out there! More money pays off.', channel: null };

/** What Belle makes of a mix the player runs, in a few words: whether there is anyone to win, else the worst channel, whether more money would pay, or the best channel. Pure. */
export function marketerSays(report: MarketingReport, { lit, few, more }: Prospects = { lit: true, few: false, more: false }): MarketerSays {
  if (!lit) return LIGHT_FIRST;
  if (few) return { mood: 'explaining', text: 'Nearly a full house! Light new streets.', channel: null };
  const funded = report.channels.filter((c) => c.spend > 0);
  if (report.total.spend === 0) return { mood: 'friendly', text: 'Dial in a mix and see who picks up!', channel: null };
  const judged = funded.filter((c) => c.verdict !== 'new' && c.average !== null);
  if (judged.length === 0 && more) return RAISE;
  if (judged.length === 0) return { mood: 'thinking', text: 'Give it a couple of months.', channel: null };
  const cost = (c: (typeof judged)[number]) => c.average?.costPerCustomer ?? Infinity;
  const byCost = [...judged].sort((a, b) => cost(a) - cost(b));
  const worst = byCost.at(-1)!;
  if (worst.verdict === 'poor') return { mood: 'worried', text: `${channelSpec(worst.channel).name}: dead air. Cut the line!`, channel: worst.channel };
  if (more) return RAISE;
  const tired = funded.find((c) => c.fatigue >= 0.6);
  if (tired) return { mood: 'thinking', text: `${channelSpec(tired.channel).name}: tuned out. Put it on hold.`, channel: tired.channel };
  const best = byCost[0]!;
  return { mood: 'delighted', text: `${channelSpec(best.channel).name}: ringing off the hook!`, channel: best.channel };
}

/** What Belle says while she runs it: how much she holds back and why. `spending` is today's, `more` whether a bigger budget would pay. Pure. */
export function belleSays(spending: number, orders: Pick<MarketingOrders, 'budget'>, why: SpendReason, more: boolean): MarketerSays {
  const held = Math.max(0, orders.budget - spending);
  const say = (mood: Mood, text: string): MarketerSays => ({ mood, text, channel: null });
  if (why === 'dark') return LIGHT_FIRST;
  if (orders.budget === 0) return say('friendly', 'Give me a budget and I’ll start ringing doorbells!');
  if (why === 'cash') return say('worried', 'Cash is short, so I put extra ads on hold.');
  if (why === 'push') return say('explaining', 'The area push is using the budget.');
  if (held === 0) return more ? RAISE : say('delighted', 'Dialed in! Every dollar should pay for itself.');
  return why === 'few'
    ? say('explaining', `Put ${formatMoney(held)} on hold. Nearly a full house on our streets!`)
    : say('explaining', `Put ${formatMoney(held)} on hold. Extra spend wouldn’t pay for itself.`);
}

/** Under the budget: what is spent now, and where the rest goes. Pure. */
export function spendingWords(spending: number, orders: Pick<MarketingOrders, 'runs' | 'budget'>, why: SpendReason): string {
  const now = `Spending ${formatMoney(spending)} now.`;
  if ((orders.runs ? orders.budget : spending) === 0) return 'No budget: new customers come from neighbors and time alone.';
  if (!orders.runs) return 'All of it is spent, on the mix you set below.';
  switch (why) {
    case 'dark':
      return 'Nothing spent yet. Belle starts when your first street goes live.';
    case 'cash':
      return `${now} She spends more once there is more cash.`;
    case 'push':
      return `${now} The rest of the budget is paying for an area push.`;
    case 'full':
      return 'Spending all of it: every dollar should pay for itself.';
    default:
      return `${now} The rest stays in the bank until it would pay for itself.`;
  }
}

/** Why the spending is what it is today (the player's own mix: all of it). */
export function reasonNow(state: GameState): SpendReason {
  if (!state.marketing.orders.runs) return 'full';
  const plan: SpendPlan = planSpend(state);
  // Between her plans a budget all spent is just that.
  return plan.why !== 'dark' && plan.why !== 'cash' && state.sales.marketingPerMonth >= state.marketing.orders.budget ? 'full' : plan.why;
}

/** What Belle did, as a line in the window's list. */
export interface DeedLine {
  pic: PictureId;
  /** "Mar 1" */
  when: string;
  text: string;
}

const WHY_LESS: Readonly<Record<SpendReason, string>> = {
  pays: 'the rest would not pay off',
  few: 'few homes left to win',
  full: 'that is the budget',
  cash: 'cash is short',
  dark: 'nothing is lit',
  push: 'the area push comes first',
};

const PUSH_WORD = { flop: 'a flop', weak: 'a weak start', solid: 'going well', hit: 'a hit' } as const;

/** One thing she did, in words. Pure. */
export function deedLine(state: GameState, deed: MarketingDeed): DeedLine {
  const when = formatDate(deed.day).replace(/, \d+$/, '');
  switch (deed.kind) {
    case 'spend':
      if (deed.to === 0) return { pic: 'coin', when, text: `Stopped spending: ${WHY_LESS[deed.why]}` };
      if (deed.from === 0) return { pic: 'coin', when, text: `Started spending ${formatMoney(deed.to)} a month: there are homes to win` };
      return { pic: 'coin', when, text: deed.to > deed.from ? `Raised spending to ${formatMoney(deed.to)}: more pays for itself now` : `Cut spending to ${formatMoney(deed.to)}: ${WHY_LESS[deed.why]}` };
    case 'shift':
      return { pic: 'arrow', when, text: `Moved ${formatMoney(deed.amount)} from ${channelSpec(deed.from).name.toLowerCase()} to ${channelSpec(deed.to).name.toLowerCase()}` };
    case 'push': {
      const customers = Math.round(deed.signupsMilli / 1000);
      return { pic: 'megaphone', when, text: `Area push at ${cornerName(state.city, deed.node)}: ${PUSH_WORD[deed.outcome]}, ${customers >= 1 ? `about +${formatNumber(customers)}` : 'hardly any'} ${customers === 1 ? 'customer' : 'customers'}` };
    }
  }
}

/** An area push Belle would start, in a line: "64 homes, lit last month. $1,280 for about 9 customers." Pure. */
export function pushWords(state: GameState, { quote }: PushIdea): string {
  const area = customerAreas(state).find((a) => a.cabinet === quote.cabinet);
  const months = area?.monthsLit ?? null;
  const lit = months === null ? '' : months < 1 ? ', lit this month' : months < 2 ? ', lit last month' : `, lit ${plural(months, 'month')}`;
  const splitters = quote.splitterCost > 0 ? `, plus ${formatMoney(quote.splitterCost)} in splitters` : '';
  return `${plural(area?.passings ?? 0, 'home')}${lit}. ${formatMoney(quote.cost)} for about ${plural(Math.round(quote.extraSignups), 'customer')}${splitters}.`;
}
