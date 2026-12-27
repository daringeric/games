// Pricing: the three tiers (price, offered), the business price multiplier,
// how long a price rise is grandfathered for today's subscribers and the
// intro promo for new signups, with a live preview of what the edited values
// would do: target take rate per building kind, tier mix and business
// prices, what today's subscribers pay and until when (sales.quotePricing:
// who keeps what, their monthly bills now and once the step and the expected
// cancellations it lists have happened, retired tiers' moves), the promo's
// prices, and the incumbent's running promos (where, its price, until when,
// your target take rate there vs elsewhere). Apply sends setPricing (with
// grandfatherMonths), then setPromo if it changed; the sim validates each and
// its reason is shown on a rejection.
//
// Round 4c/4d (ui-customers, spec I.5): the marketing budget moved out, and
// is now in the Marketing panel, where it has a forecast. This panel shows it read-only
// with a "Change marketing" link (PricingLinks.marketing, wired by main.ts)
// and Apply no longer sends setMarketing. Spec C: the "after" figure is
// quotePricing's mrrAfterChurn, after the expected cancellations it lists.
//
// Round 4b (pricing-balance): "Who signs up" (sales.segmentDemand: each
// demand segment's take rate and favourite tier, and a warning when no plan
// suits one), the intro promo's "when it pays" line (sales.quotePromo), and
// for each running incumbent promo the retention offer's figures
// (incumbent.quoteRetention) with a button that sends answerIncumbent.
//
// What it shows: a shelf of plan cards on one price scale with the cable
// company's price as a line across it, so dearer or cheaper is seen, each
// plan's customers as a bar; who buys, as rings and bars; and above Apply
// what the edit would do, as people joining and leaving and money a month.
// Every sentence is still here, for screen readers and behind a "?".
//
// Owner: ui-customers workstream (round 4c/4d; pricing-balance in round 4b, sim-pricing in round 4, ui-economy before).

import { titleIn } from './townMap';
import {
  GRANDFATHER_MONTHS_DEFAULT,
  GRANDFATHER_MONTHS_MAX,
  INCUMBENT_DOWN_MBPS,
  INCUMBENT_PRICE,
  INCUMBENT_PROMO_DISCOUNT,
  INCUMBENT_PROMO_MONTHS,
  INCUMBENT_PROMO_TAKE_RATE,
  INCUMBENT_UP_MBPS,
  PROMO_MAX_MONTHS,
  PROMO_MAX_PERCENT_OFF,
  RETENTION_PERCENT_OFF,
  SMB_MULTIPLIER_MAX,
  SMB_MULTIPLIER_MIN,
  TIER_PRICE_MAX,
  TIER_PRICE_MIN,
} from '../sim/balance';
import { MONTH_ABBR, dateOf, formatDate } from '../sim/calendar';
import { activePromos, incumbentPriceFor, quoteRetention } from '../sim/incumbent';
import { getService } from '../sim/network';
import {
  lockOn,
  monthlyRecurringRevenue,
  promoDiscountShare,
  promoPrice,
  quotePricing,
  quotePromo,
  reservationPrice,
  retireDestination,
  roughMoney,
  segmentDemand,
  stateTakeRate,
  SUGGESTED_PROMO,
  TIER_IDS,
  targetTakeRate,
  tierMix,
  unitPrice,
  unitsByTier,
} from '../sim/sales';
import { cablePlan, cablePrice, marketAt, marketReader } from '../sim/rivals';
import { cornerName } from '../sim/streets';
import type {
  CabinetId,
  DemandSegmentId,
  GameState,
  IntroPromo,
  ParcelKind,
  Pricing,
  PricingQuote,
  RetentionQuote,
  RivalMarket,
  RivalPlan,
  TierId,
  TierSetting,
} from '../sim/types';
import { shareRingEl } from './briefing';
import { CAST, faceEl } from './cast';
import type { Mood } from './cast';
import { explain, openSheet } from './confirm';
import type { Sheet } from './confirm';
import { el, icon, setText } from './dom';
import type { News } from './events';
import { formatMoney, formatNumber, formatPercent, formatSignedMoney, plural } from './format';
import { factEl, pic } from './glance';
import type { Fact } from './glance';
import { ICONS } from './icons';
import type { Toasts } from './overlays';
import type { PictureId } from './pictures';
import type { GameSession } from './session';

/** The intro promo controls as typed: values may be out of range or NaN, and kept while it is switched off. */
export interface PromoDraft {
  enabled: boolean;
  percentOff: number;
  months: number;
}

/** What the player has typed: may be out of range or not a number at all (NaN). */
export interface PricingDraft {
  tiers: TierSetting[];
  smbMultiplier: number;
  /** Month closes a price rise waits before reaching today's subscribers (setPricing grandfatherMonths). */
  grandfatherMonths: number;
  promo: PromoDraft;
}

/** Where the promo controls start when the game has no promo (a UI suggestion, not a sim rule: sales.SUGGESTED_PROMO, which the advisor's answer weighs too). */
export const PROMO_DRAFT_START: Readonly<IntroPromo> = SUGGESTED_PROMO;

export interface PricingPreview {
  /** Every field is in range and at least one tier is offered (the sim would accept it). */
  valid: boolean;
  /** Plain-language problems with the draft, for the inline hint. */
  problems: string[];
  /** Target take rate by building kind for the draft prices (and intro promo); null while the draft is invalid. */
  takeRate: Record<ParcelKind, number> | null;
  /** Share of new signups per tier for the draft prices; null while the draft is invalid. */
  mix: Record<TierId, number> | null;
  /** Monthly price a business pays per tier at the draft multiplier; null while invalid. */
  smbPrices: Record<TierId, number> | null;
  /** Household price on the intro promo per tier; null without a valid promo (or valid tiers). */
  promoPrices: Record<TierId, number> | null;
}

/** "The cable company: 300 Mbps down and 20 up for $75/mo": the dialog's description. */
export function incumbentOffer(plan: RivalPlan = { price: INCUMBENT_PRICE, downMbps: INCUMBENT_DOWN_MBPS, upMbps: INCUMBENT_UP_MBPS }): string {
  return `The cable company: ${formatNumber(plan.downMbps)} Mbps down and ${formatNumber(plan.upMbps)} up for ${formatMoney(plan.price)}/mo`;
}

/** How far under cable's price your cheapest plan has to be to make its boss think, then worry. */
const RIVAL_THINKS = 0.2;
const RIVAL_WORRIES = 0.35;

/** How the cable boss takes the prices on the shelf: laughing when none beats cable's, smug at a small cut, worried by a deep one. */
export function rivalMood(draft: PricingDraft, cable: number = INCUMBENT_PRICE): Mood {
  const prices = draft.tiers.filter((t) => t.offered && inRange(t.price, TIER_PRICE_MIN, TIER_PRICE_MAX)).map((t) => t.price);
  if (prices.length === 0) return 'delighted';
  const cheapest = Math.min(...prices);
  const under = 1 - cheapest / cable;
  if (under <= 0) return 'delighted';
  return under > RIVAL_WORRIES ? 'worried' : under > RIVAL_THINKS + 1e-9 ? 'thinking' : 'friendly';
}

/** The draft matching the game's current pricing and intro promo; grandfathering starts at the default. */
export function draftFrom(pricing: Pricing, promo: IntroPromo | null = null): PricingDraft {
  return {
    tiers: pricing.tiers.map((t) => ({ id: t.id, price: t.price, offered: t.offered })),
    smbMultiplier: pricing.smbMultiplier,
    grandfatherMonths: GRANDFATHER_MONTHS_DEFAULT,
    promo: promo ? { enabled: true, percentOff: promo.percentOff, months: promo.months } : { enabled: false, ...PROMO_DRAFT_START },
  };
}

/** The intro promo a draft asks for (setPromo's argument): null when switched off. */
export function draftPromo(draft: PricingDraft): IntroPromo | null {
  return draft.promo.enabled ? { percentOff: draft.promo.percentOff, months: draft.promo.months } : null;
}

/** Whether two intro promos are the same offer (null = none). */
export function samePromo(a: IntroPromo | null, b: IntroPromo | null): boolean {
  if (a === null || b === null) return a === b;
  return a.percentOff === b.percentOff && a.months === b.months;
}

/** A number typed into an input: NaN for an empty or malformed field. */
export function parseNumberField(value: string): number {
  const text = value.trim();
  return text === '' ? Number.NaN : Number(text);
}

const isWhole = (n: number) => Number.isInteger(n);
const inRange = (n: number, min: number, max: number) => isWhole(n) && n >= min && n <= max;

/** The draft's prices and offered flags on `base` (names and speeds from it); the multiplier when valid. */
function pricingFrom(base: Pricing, draft: PricingDraft, smbOk: boolean): Pricing {
  return {
    tiers: base.tiers.map((tier) => {
      const setting = draft.tiers.find((t) => t.id === tier.id);
      return setting ? { ...tier, price: setting.price, offered: setting.offered } : tier;
    }),
    smbMultiplier: smbOk ? draft.smbMultiplier : base.smbMultiplier,
  };
}

function tierProblemsOf(base: Pricing, draft: PricingDraft): string[] {
  const problems: string[] = [];
  for (const setting of draft.tiers) {
    const name = base.tiers.find((t) => t.id === setting.id)?.name ?? setting.id;
    if (!inRange(setting.price, TIER_PRICE_MIN, TIER_PRICE_MAX)) {
      problems.push(`${name}: price must be a whole number from ${formatMoney(TIER_PRICE_MIN)} to ${formatMoney(TIER_PRICE_MAX)}`);
    }
  }
  if (!draft.tiers.some((t) => t.offered)) problems.push('Offer at least one tier');
  return problems;
}

/** The draft's grandfathering is one setPricing accepts. */
export function grandfatherOk(months: number): boolean {
  return inRange(months, 0, GRANDFATHER_MONTHS_MAX);
}

/** The draft's promo is one setPromo accepts (always, when switched off). */
export function promoOk(promo: PromoDraft): boolean {
  return !promo.enabled || (inRange(promo.percentOff, 1, PROMO_MAX_PERCENT_OFF) && inRange(promo.months, 1, PROMO_MAX_MONTHS));
}

/**
 * Check a draft the way setPricing/setPromo will, and preview its effect:
 * target take rates (with the intro promo valued) and tier mix from sales.ts
 * for the edited prices (names and speeds from `base`) against what the other
 * companies offer (`market`), business and promo prices. (The marketing budget lives in the Marketing panel.)
 */
export function pricingPreview(base: Pricing, draft: PricingDraft, market: number | RivalMarket = INCUMBENT_PRICE): PricingPreview {
  const tierProblems = tierProblemsOf(base, draft);
  const problems = [...tierProblems];
  const smb = draft.smbMultiplier;
  const smbOk = Number.isFinite(smb) && smb >= SMB_MULTIPLIER_MIN && smb <= SMB_MULTIPLIER_MAX;
  if (!smbOk) problems.push(`Business multiplier must be from ${SMB_MULTIPLIER_MIN} to ${SMB_MULTIPLIER_MAX}`);
  if (!grandfatherOk(draft.grandfatherMonths)) problems.push(`Customers can keep their old price for 0 to ${GRANDFATHER_MONTHS_MAX} whole months`);
  const promoValid = promoOk(draft.promo);
  if (!promoValid) {
    if (!inRange(draft.promo.percentOff, 1, PROMO_MAX_PERCENT_OFF)) problems.push(`Intro promo must be a whole percent off from 1% to ${PROMO_MAX_PERCENT_OFF}%`);
    if (!inRange(draft.promo.months, 1, PROMO_MAX_MONTHS)) problems.push(`Intro promo must last a whole number of months from 1 to ${PROMO_MAX_MONTHS}`);
  }
  // Take rates and the mix need valid tiers (the business take rate also follows the multiplier).
  if (tierProblems.length > 0) return { valid: false, problems, takeRate: null, mix: null, smbPrices: null, promoPrices: null };

  const pricing = pricingFrom(base, draft, smbOk);
  const promo = promoValid ? draftPromo(draft) : null;
  const takeRate = {
    home: targetTakeRate(pricing, 'home', market, promo),
    mdu: targetTakeRate(pricing, 'mdu', market, promo),
    smb: targetTakeRate(pricing, 'smb', market, promo),
  };
  let smbPrices: Record<TierId, number> | null = null;
  if (smbOk) {
    smbPrices = {} as Record<TierId, number>;
    for (const tier of pricing.tiers) smbPrices[tier.id] = unitPrice(pricing, tier.id, 'smb');
  }
  let promoPrices: Record<TierId, number> | null = null;
  if (promo) {
    promoPrices = {} as Record<TierId, number>;
    for (const tier of pricing.tiers) promoPrices[tier.id] = promoPrice(tier.price, promo.percentOff);
  }
  return {
    valid: problems.length === 0,
    problems,
    takeRate,
    mix: tierMix(pricing, 'home', market, promo),
    smbPrices,
    promoPrices,
  };
}

/** The read-only marketing line (the budget is set in the Marketing panel). */
export function marketingLine(marketingPerMonth: number): string {
  return marketingPerMonth > 0 ? `${formatMoney(marketingPerMonth)} a month` : 'None';
}

/** What the impact figures say (pricingImpact's quote), in the panel's plain words; dashes while the draft is invalid. */
export interface ImpactFigures {
  /** "$12,400/mo": what today's subscribers pay a month right after the change (grandfathered prices held). */
  now: string;
  /** "$12,900/mo": the same once the step has happened, less what the expected cancellations paid (quotePricing.mrrAfterChurn). */
  after: string;
  /** "~4": the expected cancellations. */
  cancels: string;
  /** The line under the figures: what "after" counts. */
  note: string;
}

/** The three impact figures and the note under them (spec C: the after figure counts the cancellations it lists). Pure. */
export function impactFigures(quote: PricingQuote | null): ImpactFigures {
  if (!quote) return { now: '–', after: '–', cancels: '–', note: '' };
  const n = quote.expectedChurn;
  return {
    now: `${formatMoney(quote.mrrNow)}/mo`,
    after: `${formatMoney(quote.mrrAfterChurn)}/mo`,
    cancels: `~${formatNumber(n)}`,
    note:
      n > 0
        ? `"After the step" is what today's subscribers pay once raised prices reach them and retired tiers move, after the ~${plural(n, 'cancellation')} expected.`
        : `"After the step" is what today's subscribers pay once raised prices reach them and retired tiers move.`,
  };
}

/** The line under the grandfathering control. */
export function grandfatherHint(months: number): string {
  if (!grandfatherOk(months)) return '';
  if (months === 0) return 'Today’s customers pay a price rise from the next bill (0 = from the next bill). Cuts reach everyone at once.';
  return `Today’s customers keep their price for ${plural(months, 'month')}; 0 = from the next bill. Cuts reach everyone at once.`;
}

/** The line under the intro promo controls: the offer at the draft's prices, offered tiers only. */
export function promoHint(base: Pricing, draft: PricingDraft, preview: PricingPreview): string {
  if (!draft.promo.enabled) return 'No intro promo: new subscribers pay the list price.';
  if (!preview.promoPrices) return '';
  const offers = TIER_IDS.filter((id) => draft.tiers.find((t) => t.id === id)?.offered).map(
    (id) => `${base.tiers.find((t) => t.id === id)?.name ?? id} ${formatMoney(preview.promoPrices![id])}`,
  );
  return (
    `New subscribers get ${draft.promo.percentOff}% off for the rest of their first month and ${plural(draft.promo.months, 'more month')}` +
    ` (${offers.join(', ')}), then the list price.`
  );
}

/**
 * The intro promo's "when it pays" line: sales.quotePromo for the offer the
 * controls hold (even while switched off, so the player sees when one would
 * pay; with no valid offer typed, the general advice), its advice sentence
 * and, for an offer with households waiting, its figures over
 * promoQuoteMonths (quote.months). Empty once the game is over. Pure.
 */
export function promoAdviceLine(state: GameState, draft: PricingDraft): string {
  const typed = inRange(draft.promo.percentOff, 1, PROMO_MAX_PERCENT_OFF) && inRange(draft.promo.months, 1, PROMO_MAX_MONTHS);
  const offer: IntroPromo | null = typed ? { percentOff: draft.promo.percentOff, months: draft.promo.months } : null;
  const quote = quotePromo(state, offer);
  if (!quote.ok) return '';
  if (offer === null || quote.waitingUnits <= 0) return quote.advice;
  return (
    `${quote.advice} ${offer.percentOff}% off for ${plural(offer.months, 'month')}, over the next ${quote.months} months: ` +
    `${quote.extraSignups < 1 ? 'less than one more signup' : `about ${plural(quote.extraSignups, 'more signup')}`}, ` +
    `${roughMoney(quote.valueGained)} of margin against ${roughMoney(quote.discountCost)} of discounts.`
  );
}

/** The panel's name for each demand segment (balance.DEMAND_SEGMENTS). */
export const SEGMENT_LABELS: Readonly<Record<DemandSegmentId, string>> = {
  value: 'Price-sensitive households',
  mainstream: 'Mainstream households',
  speed: 'Speed seekers',
};

/** One "Who signs up" row (segmentRows). */
export interface SegmentRow {
  segment: DemandSegmentId;
  label: string;
  share: number;
  /** The segment's target take rate at the draft prices (a household's). */
  takeRate: number;
  /** The tier it mostly takes; null when no plan suits it (it does not sign up). */
  tier: TierId | null;
  /** "No plan at $68 or less", under its name; null when a plan suits it. */
  short: string | null;
  /** "Price-sensitive households (35%): 54% sign up, mostly 500 Mbps", or the warning when no plan suits them. */
  text: string;
  /**
   * When no offered plan is at or under the segment's reservation price:
   * "Price-sensitive households (35%) won't sign up: no plan at or under
   * $68" (no plan suits them at all), or "... only 12% sign up: no plan at
   * or under $68" (the cheapest is a little above it); else null.
   */
  warning: string | null;
}

/**
 * "Who signs up" at the draft prices and intro promo (sales.segmentDemand
 * for households against the incumbent's usual price): per segment its
 * share, take rate and favourite tier, with a warning when the cheapest
 * offered plan (less the promo's discount share, as the model weighs it) is
 * above its reservation (sales.reservationPrice): they do not sign up, or
 * only a few do. Null while the draft's tiers are invalid. Pure.
 */
export function segmentRows(base: Pricing, draft: PricingDraft, market: number | RivalMarket = INCUMBENT_PRICE): SegmentRow[] | null {
  if (tierProblemsOf(base, draft).length > 0) return null;
  const smbOk = Number.isFinite(draft.smbMultiplier) && draft.smbMultiplier >= SMB_MULTIPLIER_MIN && draft.smbMultiplier <= SMB_MULTIPLIER_MAX;
  const pricing = pricingFrom(base, draft, smbOk);
  const promo = promoOk(draft.promo) ? draftPromo(draft) : null;
  const discount = promoDiscountShare(promo);
  let cheapest = Infinity;
  for (const tier of pricing.tiers) if (tier.offered) cheapest = Math.min(cheapest, tier.price - tier.price * discount);
  return segmentDemand(pricing, 'home', market, promo).map((seg) => {
    const label = SEGMENT_LABELS[seg.segment];
    const who = `${label} (${formatPercent(seg.share)})`;
    const tierName = seg.tier === null ? null : (base.tiers.find((t) => t.id === seg.tier)?.name ?? seg.tier);
    const reservation = reservationPrice(seg.segment);
    const noPlan = `no plan at or under ${formatMoney(reservation)}`;
    const warning =
      seg.tier === null ? `${who} won't sign up: ${noPlan}` : cheapest > reservation ? `${who}: only ${formatPercent(seg.takeRate)} sign up, with ${noPlan}` : null;
    return {
      segment: seg.segment,
      label,
      share: seg.share,
      takeRate: seg.takeRate,
      tier: seg.tier,
      text: warning ?? `${who}: ${formatPercent(seg.takeRate)} sign up, mostly ${tierName}`,
      warning,
      short: warning === null ? null : `No plan at ${formatMoney(reservation)} or less`,
    };
  });
}

/** The verb form that agrees with a count: agree(1, 'pays', 'pay') = 'pays'. */
function agree(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** What a setPricing would do to today's subscribers, for the preview (pricingImpact). */
export interface PricingImpact {
  /** sales.quotePricing of the draft; null while it is not a valid setPricing. */
  quote: PricingQuote | null;
  /** Plain-language lines: who keeps what until when, who pays less at once, retired tiers' moves. */
  lines: string[];
}

/**
 * Today's subscribers under the draft (sales.quotePricing plus per-tier
 * lines): a rise on a tier with subscribers ("312 subscribers on 1 Gig keep
 * $70/mo until Aug 1, 2028, then pay $80/mo"), a cut ("... pay $50/mo at
 * once"), a tier no longer offered ("At the month close 40 subscribers on
 * 2 Gig move to 1 Gig"). Pure.
 */
export function pricingImpact(state: GameState, draft: PricingDraft): PricingImpact {
  const quote = quotePricing(state, draft.tiers, draft.smbMultiplier, draft.grandfatherMonths);
  if (!quote.ok) return { quote: null, lines: [] };
  const units = unitsByTier(state);
  const pricing = state.sales.pricing;
  const name = (id: TierId) => pricing.tiers.find((t) => t.id === id)?.name ?? id;
  const lines: string[] = [];
  let total = 0;
  for (const id of TIER_IDS) total += units[id];
  if (total === 0) return { quote, lines: ['No subscribers yet: everyone who signs up pays the new prices.'] };
  for (const id of TIER_IDS) {
    const n = units[id];
    const setting = draft.tiers.find((t) => t.id === id);
    if (n === 0 || !setting) continue;
    const who = `${plural(n, 'subscriber')} on ${name(id)}`;
    if (!setting.offered) {
      const to = retireDestination(draft.tiers, id);
      const toPrice = draft.tiers.find((t) => t.id === to)?.price;
      if (to !== null && toPrice !== undefined) lines.push(`At the month close ${who} ${agree(n, 'moves', 'move')} to ${name(to)} (${formatMoney(toPrice)}/mo).`);
      continue;
    }
    const old = pricing.tiers.find((t) => t.id === id)?.price ?? setting.price;
    if (setting.price > old) {
      // Units already on a lock keep it (their own end); the rest get one ending at locksEndDay.
      let held = 0;
      for (const account of state.sales.accounts) if (account.tierUnits[id] > 0 && lockOn(account, id)) held += account.tierUnits[id];
      const fresh = n - held;
      if (fresh > 0 && quote.locksEndDay !== null) {
        const freshWho = `${plural(fresh, 'subscriber')} on ${name(id)}`;
        lines.push(
          draft.grandfatherMonths === 0
            ? `${freshWho} ${agree(fresh, 'pays', 'pay')} ${formatMoney(setting.price)}/mo from the next bill (${formatDate(quote.locksEndDay)}).`
            : `${freshWho} ${agree(fresh, 'keeps', 'keep')} ${formatMoney(old)}/mo until ${formatDate(quote.locksEndDay)}, ` +
                `then ${agree(fresh, 'pays', 'pay')} ${formatMoney(setting.price)}/mo.`,
        );
      }
      if (held > 0) {
        lines.push(
          `${plural(held, 'subscriber')} on ${name(id)} ${agree(held, 'keeps their', 'keep their')} current offer until it ends, ` +
            `then ${agree(held, 'pays', 'pay')} ${formatMoney(setting.price)}/mo.`,
        );
      }
    } else if (setting.price < old) {
      lines.push(`${who} ${agree(n, 'pays', 'pay')} ${formatMoney(setting.price)}/mo at once.`);
    }
  }
  if (lines.length === 0) lines.push('No change for today\'s subscribers.');
  return { quote, lines };
}

// --- What the panel draws -------------------------------------------------------

/** One plan on the shelf: where its price sits on the shared scale, and the customers on it. */
export interface PlanLook {
  id: TierId;
  /** Its price on the scale (0..1); null while what is typed is no price. */
  at: number | null;
  /** The price today, when the edit moves it. */
  was: number | null;
  /** Against the cable company's price. */
  side: 'cheaper' | 'same' | 'dearer' | null;
  customers: number;
  /** Of all your customers (0..1). */
  share: number;
}

/** The plans on one price scale with the cable company's price on it. */
export interface ShelfLook {
  cable: number;
  plans: PlanLook[];
}

export function shelfLook(state: GameState, draft: PricingDraft): ShelfLook {
  const units = unitsByTier(state);
  const total = TIER_IDS.reduce((n, id) => n + units[id], 0);
  const now = (id: TierId) => state.sales.pricing.tiers.find((t) => t.id === id)?.price ?? null;
  const ok = (price: number | null): price is number => price !== null && inRange(price, TIER_PRICE_MIN, TIER_PRICE_MAX);
  const prices = draft.tiers.flatMap((t) => [t.price, now(t.id)]).filter(ok);
  const cable = cablePrice(state);
  // The scale's right end: twice the cable company's price, or past the dearest plan.
  const end = Math.max(2 * cable, ...prices.map((price) => price * 1.08));
  const at = (price: number) => (price - TIER_PRICE_MIN) / (end - TIER_PRICE_MIN);
  return {
    cable: at(cable),
    plans: draft.tiers.map(({ id, price }) => {
      const before = now(id);
      return {
        id,
        at: ok(price) ? at(price) : null,
        was: ok(before) && before !== price ? at(before) : null,
        side: !ok(price) ? null : price < cable ? 'cheaper' : price > cable ? 'dearer' : 'same',
        customers: units[id],
        share: total > 0 ? units[id] / total : 0,
      };
    }),
  };
}

/** What an edit would do: people who would join in time, today's customers who may leave, and what today's pay a month. */
export interface EffectLook {
  joins: number;
  leaves: number;
  money: number;
}

/**
 * The draft against the game as it is. Joins: the homes, apartments and
 * businesses your live cable passes times the change in the share that would
 * buy (sales.targetTakeRate, against the cable company's price on their
 * street). Leaves and money: sales.quotePricing. Null while the draft is not
 * a valid setPricing. Pure.
 */
export function effectLook(state: GameState, draft: PricingDraft): EffectLook | null {
  const quote = quotePricing(state, draft.tiers, draft.smbMultiplier, draft.grandfatherMonths);
  if (!quote.ok) return null;
  const pricing = pricingFrom(state.sales.pricing, draft, true);
  const promo = promoOk(draft.promo) ? draftPromo(draft) : state.sales.promo;
  const service = getService(state);
  const marketFor = marketReader(state);
  const change = new Map<string, number>();
  let joins = 0;
  for (const id of service.passedParcels) {
    const parcel = state.city.parcels[id];
    if (!parcel) continue;
    const cabinet = service.servingCabinet.get(parcel.segment);
    const key = `${parcel.kind}:${cabinet ?? ''}`;
    let delta = change.get(key);
    if (delta === undefined) {
      delta = targetTakeRate(pricing, parcel.kind, marketFor(incumbentPriceFor(state, cabinet)), promo) - stateTakeRate(state, parcel.kind, cabinet);
      change.set(key, delta);
    }
    joins += parcel.units * delta;
  }
  return { joins: Math.round(joins), leaves: quote.expectedChurn, money: quote.mrrAfterChurn - monthlyRecurringRevenue(state) };
}

/** The effect as three pictures and signed numbers. */
export function effectFacts(effect: EffectLook | null): Fact[] {
  const signed = (n: number) => (n > 0 ? `+${formatNumber(n)}` : formatNumber(n));
  const { joins, leaves, money } = effect ?? { joins: null, leaves: null, money: null };
  return [
    { pic: 'join', value: joins === null ? '–' : signed(joins), cap: 'future sign-ups', label: (joins ?? 0) < 0 ? 'fewer new customers in time' : 'more new customers in time', tone: !joins ? 'plain' : joins > 0 ? 'good' : 'bad' },
    { pic: 'leave', value: leaves === null ? '–' : signed(leaves === 0 ? 0 : -leaves), cap: 'may leave', label: "of today's customers may leave", tone: leaves ? 'bad' : 'plain' },
    { pic: 'cash', value: money === null ? '–' : money === 0 ? formatMoney(0) : formatSignedMoney(money), cap: 'a month, today’s customers', label: "a month from today's customers, once every price has changed", tone: !money ? 'plain' : money > 0 ? 'good' : 'bad' },
  ];
}

const signedRough = (amount: number) => `${amount < 0 ? '-' : '+'}${roughMoney(Math.abs(amount))}`;

/** Whether the typed intro promo pays: a tick or a warning, and what it would make or lose; null with nothing to weigh. */
export function promoVerdict(state: GameState, draft: PricingDraft): Fact | null {
  const { percentOff, months } = draft.promo;
  if (!promoOk({ enabled: true, percentOff, months })) return null;
  const quote = quotePromo(state, { percentOff, months });
  if (!quote.ok || quote.waitingUnits <= 0) return null;
  const net = quote.valueGained - quote.discountCost;
  return { pic: quote.pays ? 'check' : 'warn', value: signedRough(net), cap: `over ${quote.months} months`, label: `over the next ${quote.months} months from this promo`, tone: quote.pays ? 'good' : 'warn' };
}

/** The cable company's promo at one place, as figures: its price, when it ends, who would leave, and what answering is worth. */
export function rivalFacts(row: IncumbentRow): Fact[] {
  const end = dateOf(row.endDay);
  const facts: Fact[] = [
    { pic: 'tag', value: formatMoney(row.price), cap: 'their price', label: 'a month for cable there', tone: 'bad' },
    { pic: 'calendar', value: `${MONTH_ABBR[end.month - 1]} ${end.day}`, cap: 'deal ends', label: 'when it ends' },
  ];
  const q = row.retention;
  if (row.answered || !q.ok) return facts;
  if (q.cancellationsAvoided >= 1) facts.push({ pic: 'leave', value: `-${formatNumber(Math.round(q.cancellationsAvoided))}`, cap: 'may leave', label: 'would leave without an answer', tone: 'bad' });
  facts.push({ pic: q.pays ? 'check' : 'warn', value: signedRough(q.valueSaved - q.totalCost), cap: 'if you answer', label: q.pays ? 'answering pays' : 'answering costs more than it saves', tone: q.pays ? 'good' : 'warn' });
  return facts;
}

/** Who each demand segment is, as a picture ('speed' is the panel's own drawing). */
const SEGMENT_PIC: Readonly<Record<DemandSegmentId, PictureId | 'speed'>> = { value: 'coin', mainstream: 'people', speed: 'speed' };

/** Down and up in Mbps, laid out the same for the cable company and for you. */
function speedsEl(down: number, up: number): HTMLElement {
  const one = (arrow: string, mbps: number, way: string) =>
    el('span', { class: 'speed-way', attrs: { title: `${formatNumber(mbps)} Mbps ${way}` } }, [
      el('i', { text: arrow, attrs: { 'aria-hidden': 'true' } }),
      el('b', { class: 'num', text: mbps >= 1000 ? `${formatNumber(mbps / 1000)}G` : formatNumber(mbps), attrs: { 'aria-hidden': 'true' } }),
      el('small', { text: ` ${way}`, attrs: { 'aria-hidden': 'true' } }),
      el('span', { class: 'visually-hidden', text: ` ${formatNumber(mbps)} Mbps ${way} ` }),
    ]);
  return el('span', { class: 'speeds' }, [one('↓', down, 'down'), one('↑', up, 'up')]);
}

/** One to three bars, taller for a faster plan. Same flat style as pictures.ts. */
function speedPic(level: number, cls = '', label?: string): HTMLElement {
  const bars = [1, 2, 3].map((n) => `<rect x="${(n - 1) * 9 + 3.5}" y="${22 - n * 6}" width="7" height="${n * 6 + 5}" rx="2" fill="${n <= level ? 'var(--tone-underground)' : '#D5DADF'}"/>`);
  return el('span', { class: `pic ${cls}`.trim(), html: `<svg viewBox="0 0 32 32">${bars.join('')}</svg>`, attrs: label ? { role: 'img', 'aria-label': label, title: label } : { 'aria-hidden': 'true' } });
}

/** A number field between a minus and a plus. `less` and `more` name the buttons. */
function stepper(input: HTMLInputElement, step: number, less: string, more: string, before = '', after = ''): HTMLElement {
  const nudge = (by: number, name: string, svg: string) =>
    el(
      'button',
      {
        class: 'btn step-button',
        attrs: { type: 'button', 'aria-label': name, title: name },
        on: {
          click: () => {
            if (input.disabled) return;
            const min = Number(input.min);
            const from = parseNumberField(input.value);
            const to = Number.isFinite(from) ? Math.min(Number(input.max), Math.max(min, from + by)) : min;
            input.value = String(Math.round(to * 100) / 100);
            input.dispatchEvent(new Event('input', { bubbles: true }));
          },
        },
      },
      [icon(svg)],
    );
  const unit = (text: string) => (text ? el('span', { class: 'per', text, attrs: { 'aria-hidden': 'true' } }) : null);
  return el('span', { class: 'stepper' }, [nudge(-step, less, ICONS.minus), el('label', { class: 'step-field' }, [unit(before), input, unit(after)]), nudge(step, more, ICONS.plus)]);
}

/** One incumbent promo running today, for the panel. */
export interface IncumbentRow {
  cabinet: CabinetId;
  /** The cabinet's corner ("Elm St & 3rd Ave"). */
  place: string;
  price: number;
  /** The day it ends (its price goes back to cable's own). */
  endDay: number;
  /** Your households' target take rate on streets that cabinet serves, and where the incumbent runs no promo (draft prices when valid). */
  takeThere: number;
  takeElsewhere: number;
  /** Round 4b: the retention offer that would answer it (incumbent.quoteRetention at the game's prices). */
  retention: RetentionQuote;
  /** Round 4b: already answered with a retention offer (IncumbentPromo.answered). */
  answered: boolean;
}

/** The incumbent's promos running today (incumbent.activePromos), ascending cabinet, at the draft's prices and promo when valid. */
export function incumbentRows(state: GameState, draft: PricingDraft): IncumbentRow[] {
  const running = activePromos(state);
  if (running.length === 0) return [];
  const base = state.sales.pricing;
  const tiersOk = tierProblemsOf(base, draft).length === 0;
  const smbOk = Number.isFinite(draft.smbMultiplier) && draft.smbMultiplier >= SMB_MULTIPLIER_MIN && draft.smbMultiplier <= SMB_MULTIPLIER_MAX;
  const pricing = tiersOk ? pricingFrom(base, draft, smbOk) : base;
  const promo = tiersOk ? (promoOk(draft.promo) ? draftPromo(draft) : state.sales.promo) : state.sales.promo;
  const marketFor = marketReader(state);
  const elsewhere = targetTakeRate(pricing, 'home', marketFor(cablePrice(state)), promo);
  return running.map((p) => {
    const cabinet = state.network.cabinets.find((c) => c.id === p.cabinet);
    return {
      cabinet: p.cabinet,
      place: cabinet ? cornerName(state.city, cabinet.node) : 'a removed cabinet',
      price: p.price,
      endDay: p.endDay,
      takeThere: targetTakeRate(pricing, 'home', marketFor(p.price), promo),
      takeElsewhere: elsewhere,
      retention: quoteRetention(state, p.cabinet),
      answered: p.answered,
    };
  });
}

/**
 * The retention offer under an incumbent promo row: once answered, what its
 * subscribers pay until when; else the offer's figures (cost, cancellations
 * avoided, their worth, whether it pays), or why it is not possible.
 */
export function retentionLine(row: IncumbentRow): string {
  const q = row.retention;
  if (row.answered) return `Answered: its subscribers pay ${RETENTION_PERCENT_OFF}% less until ${formatDate(row.endDay)}, which spares them the promo's extra cancellations.`;
  if (!q.ok) return `No retention offer: ${q.reasons[0] ?? 'not possible there'}.`;
  return (
    `Retention offer: ${q.percentOff}% off for its ${plural(q.units, 'subscriber')} until ${formatDate(row.endDay)} costs about ${roughMoney(q.totalCost)} ` +
    `(${formatMoney(q.monthlyCost)}/mo) and keeps ${q.cancellationsAvoided < 1 ? 'less than one subscriber' : `about ${plural(q.cancellationsAvoided, 'subscriber')}`} ` +
    `who would cancel, worth ${roughMoney(q.valueSaved)}: ` +
    `${q.pays ? 'it pays' : "it doesn't pay"}.`
  );
}

/** The "Answer with a retention offer" button for a row: "Answered" once done; disabled, with the reason, when not possible. */
export function retentionButton(row: IncumbentRow): { label: string; disabled: boolean; reason: string | null } {
  if (row.answered) return { label: 'Answered', disabled: true, reason: null };
  if (!row.retention.ok) return { label: 'Answer with a retention offer', disabled: true, reason: row.retention.reasons[0] ?? 'Not possible there' };
  return { label: 'Answer with a retention offer', disabled: false, reason: null };
}

/** "Around Elm St & 3rd Ave: cable at $55/mo until Dec 1, 2027. Your target take rate there is 38% (elsewhere 49%)." */
export function incumbentLine(row: IncumbentRow): string {
  return (
    `Around ${row.place}: cable at ${formatMoney(row.price)}/mo until ${formatDate(row.endDay)}. ` +
    `Your target take rate there is ${formatPercent(row.takeThere)} (elsewhere ${formatPercent(row.takeElsewhere)}).`
  );
}

const KIND_NAMES: readonly [ParcelKind, string][] = [
  ['home', 'Homes'],
  ['mdu', 'Apartments'],
  ['smb', 'Businesses'],
];

interface PlanCard {
  id: TierId;
  name: string;
  price: HTMLInputElement;
  offered: HTMLInputElement;
  root: HTMLElement;
  track: HTMLElement;
  people: HTMLElement;
  /** The intro promo's price, while there is one. */
  promo: HTMLElement;
  /** Its line behind the shelf's "?". */
  line: HTMLElement;
}

const KIND_PIC: Readonly<Record<ParcelKind, PictureId>> = { home: 'house', mdu: 'tower', smb: 'shop' };

const news = (mood: News['mood'], picture: PictureId, text: string): News => ({ who: 'accountant', mood, pic: picture, text });

/**
 * Round 4c/4d: where the pricing panel links to (main.ts wires it): the
 * Marketing window (spec I.5: Pricing keeps prices,
 * tiers and the promo).
 */
export interface PricingLinks {
  /** Open the Marketing window. */
  marketing?: () => void;
  /** Open the Competition window. */
  competition?: () => void;
}

/** Open the pricing panel over the game; at most one at a time. */
export class PricingPanel {
  private sheet: Sheet | null = null;

  constructor(
    private readonly session: GameSession,
    private readonly toasts: Toasts,
    /** Round 4c/4d (contract): links out of the panel; ui-customers uses them. */
    protected readonly links: PricingLinks = {},
  ) {}

  get isOpen(): boolean {
    return this.sheet?.isOpen ?? false;
  }

  close(): void {
    this.sheet?.close();
  }

  /** One running incumbent promo: the rival's face, where, its price, and one button to answer it (answerIncumbent). */
  private incumbentItem(row: IncumbentRow, refresh: () => void, fail: (message: string, text: string) => void): HTMLElement {
    const state = retentionButton(row);
    const button = el(
      'button',
      {
        class: 'btn retention-answer',
        attrs: { type: 'button', 'data-cabinet': String(row.cabinet), 'aria-label': row.answered ? state.label : `${state.label}: ${RETENTION_PERCENT_OFF}% off`, title: state.reason ?? retentionLine(row) },
      },
      [pic(row.answered ? 'check' : 'shield'), el('span', { text: row.answered ? state.label : `${RETENTION_PERCENT_OFF}% off` })],
    );
    button.disabled = state.disabled;
    button.addEventListener('click', () => {
      const result = this.session.dispatch({ type: 'answerIncumbent', cabinet: row.cabinet });
      if (!result.ok) {
        fail(`No retention offer sent: ${result.reason}`, 'No offer sent');
        return;
      }
      this.toasts.show(`Retention offer sent around ${row.place}: ${RETENTION_PERCENT_OFF}% off until ${formatDate(row.endDay)}`, true, undefined, {
        who: 'care',
        mood: 'delighted',
        pic: 'shield',
        text: 'Deal sent. They’ll stick around!',
      });
      refresh();
    });
    return el('li', { class: 'incumbent-row', attrs: { 'data-cabinet': String(row.cabinet) } }, [
      el('div', { class: 'rival-text' }, [el('b', { class: 'rival-place', text: row.place }), el('div', { class: 'facts' }, rivalFacts(row).map(factEl))]),
      button,
    ]);
  }

  open(): void {
    if (this.sheet?.isOpen) return;
    const state = this.session.state;
    const base = state.sales.pricing;
    const draft = draftFrom(base, state.sales.promo);
    const cable = cablePlan(state);
    const sheet = openSheet({
      title: titleIn(state, 'Pricing'),
      subtitle: incumbentOffer(cable),
      className: 'pricing',
      page: 'pricing',
      onClose: () => {
        if (this.sheet === sheet) this.sheet = null;
      },
    });
    this.sheet = sheet;
    // The line across the shelf shows it; the sentence stays the dialog's description.
    sheet.dialog.querySelector('.sheet-subtitle')?.classList.add('visually-hidden');

    const numberInput = (value: number, attrs: Record<string, string>) =>
      el('input', { class: 'field num', attrs: { type: 'number', inputmode: 'decimal', value: String(value), ...attrs } });

    // The shelf: every plan on one price scale.
    const cards: PlanCard[] = base.tiers.map((tier, index) => {
      const setting = draft.tiers.find((t) => t.id === tier.id) as TierSetting;
      const price = numberInput(setting.price, {
        min: String(TIER_PRICE_MIN),
        max: String(TIER_PRICE_MAX),
        step: '1',
        inputmode: 'numeric',
        'aria-label': `${tier.name} price per month`,
        'data-tier': tier.id,
      });
      const offered = el('input', { attrs: { type: 'checkbox', 'aria-label': `Offer ${tier.name}`, title: `Offer ${tier.name}`, 'data-tier': tier.id } });
      offered.checked = setting.offered;
      const track = el('div', { class: 'price-track', attrs: { 'aria-hidden': 'true' } });
      const people = el('div', { class: 'plan-people' });
      const promo = el('span', { class: 'flag plan-promo' });
      const root = el('li', { class: 'plan', attrs: { 'data-tier': tier.id } }, [
        el('div', { class: 'plan-head' }, [
          el('label', { class: 'plan-offer' }, [offered]),
          speedPic(index + 1, 'plan-speed', `${formatNumber(tier.downMbps)}/${formatNumber(tier.upMbps)} Mbps`),
          el('span', { class: 'plan-title' }, [el('b', { class: 'plan-name', text: tier.name }), speedsEl(tier.downMbps, tier.upMbps)]),
          stepper(price, 5, `Lower the ${tier.name} price`, `Raise the ${tier.name} price`, '$'),
        ]),
        track,
        el('div', { class: 'plan-foot' }, [people, promo]),
      ]);
      return { id: tier.id, name: tier.name, price, offered, root, track, people, promo, line: el('li') };
    });
    const about = explain('the plans', [
      el('p', { text: `The line across the prices is the cable company’s: ${formatNumber(cable.downMbps)} Mbps for ${formatMoney(cable.price)}/mo.` }),
      el('ul', {}, cards.map((c) => c.line)),
    ]);
    const shelf = el('section', { class: 'plan-shelf', attrs: { 'aria-label': 'Plans' } }, [
      el('header', { class: 'part-head' }, [el('h3', { text: 'Your plans' }), about.button]),
      about.block,
      el('p', { class: 'plans-key' }, [el('i', { attrs: { 'aria-hidden': 'true' } }), 'marks the cable company’s price. Left of it, you cost less.']),
      el('ul', { class: 'plans' }, cards.map((c) => c.root)),
    ]);

    const smbInput = numberInput(draft.smbMultiplier, {
      min: String(SMB_MULTIPLIER_MIN),
      max: String(SMB_MULTIPLIER_MAX),
      step: '0.05',
      'aria-label': 'Business price multiplier',
      id: 'pricing-smb',
    });
    const grandfatherInput = numberInput(draft.grandfatherMonths, {
      min: '0',
      max: String(GRANDFATHER_MONTHS_MAX),
      step: '1',
      inputmode: 'numeric',
      'aria-label': 'Months today’s customers keep their old price',
      id: 'pricing-grandfather',
    });
    const grandfatherLine = el('p', { class: 'grandfather-hint' });
    const promoToggle = el('input', { attrs: { type: 'checkbox', 'aria-label': 'Intro promo for new subscribers', id: 'pricing-promo' } });
    promoToggle.checked = draft.promo.enabled;
    const promoPercent = numberInput(draft.promo.percentOff, {
      min: '1',
      max: String(PROMO_MAX_PERCENT_OFF),
      step: '1',
      inputmode: 'numeric',
      'aria-label': 'Intro promo percent off',
    });
    const promoMonths = numberInput(draft.promo.months, {
      min: '1',
      max: String(PROMO_MAX_MONTHS),
      step: '1',
      inputmode: 'numeric',
      'aria-label': 'Intro promo months',
    });
    const promoLine = el('p', { class: 'promo-hint' });
    const promoAdvice = el('p', { class: 'promo-advice', attrs: { 'aria-live': 'polite' } });
    const verdict = el('span', { class: 'promo-verdict' });
    // Marketing: read-only here; the Marketing panel sets it, with a forecast.
    const marketingValue = el('b', { class: 'num pricing-marketing-value', text: marketingLine(state.sales.marketingPerMonth), attrs: { 'data-testid': 'pricing-marketing' } });
    const marketingLink = el('button', {
      class: 'btn pricing-marketing-link',
      text: 'Change',
      attrs: { type: 'button', 'aria-label': 'Change marketing in the Marketing window', title: 'Change marketing in the Marketing window' },
    });
    marketingLink.addEventListener('click', () => {
      sheet.close();
      this.links.marketing?.();
    });
    marketingLink.hidden = this.links.marketing === undefined;

    const terms = explain('the extras', [
      el('p', { text: 'Businesses pay this many times the home price.' }),
      grandfatherLine,
      promoLine,
      promoAdvice,
      el('p', { class: 'pricing-marketing-hint', text: 'Set your marketing mix in Marketing, with a forecast of what it brings.' }),
    ]);
    const row = (picture: PictureId, label: Node | null, control: Node | null, cls = '') => el('div', { class: `term ${cls}`.trim() }, [pic(picture), label, control]);
    const promoFields = el('span', { class: 'promo-fields' }, [
      el('label', { class: 'step-field' }, [promoPercent, el('span', { class: 'per', text: '% off', attrs: { 'aria-hidden': 'true' } })]),
      el('label', { class: 'step-field' }, [promoMonths, el('span', { class: 'per', text: 'mo', attrs: { 'aria-hidden': 'true' } })]),
      verdict,
    ]);
    const termList = el('section', { class: 'terms', attrs: { 'aria-label': 'Extras' } }, [
      el('header', { class: 'part-head' }, [el('h3', { text: 'Extras' }), terms.button]),
      row(
        'shop',
        el('span', { class: 'term-label', text: 'Businesses pay' }),
        stepper(smbInput, 0.1, 'Lower the business multiplier', 'Raise the business multiplier', '×'),
      ),
      row(
        'clock',
        el('span', { class: 'term-label', text: 'Customers keep old price', attrs: { title: 'How long today’s customers keep their price after a rise' } }),
        stepper(grandfatherInput, 1, 'Wait a month less', 'Wait a month more', '', 'mo'),
      ),
      row(
        'tag',
        el('label', { class: 'term-label promo-toggle' }, [promoToggle, el('span', { text: 'Intro promo' })]),
        promoFields,
        'promo-row',
      ),
      row('megaphone', el('span', { class: 'term-label', text: 'Marketing' }), el('span', { class: 'pricing-marketing-set' }, [marketingValue, marketingLink]), 'pricing-marketing-row'),
      terms.block,
    ]);

    // Who buys: a ring per kind of building, a bar per kind of household.
    const takeRates = el('dl', { class: 'take-rates' });
    const segmentBars = el('div', { class: 'segment-bars', attrs: { 'aria-hidden': 'true' } });
    const segmentList = el('ul', { class: 'segment-list' });
    const who = explain('who buys', [el('p', { text: 'The rings are the share of homes, apartments and businesses you pass that would buy at these prices.' }), segmentList]);
    const segments = el('section', { class: 'who-signs-up', attrs: { 'aria-label': 'Who signs up' } }, [
      el('header', { class: 'part-head' }, [el('h3', { text: 'Who buys' }), who.button]),
      takeRates,
      segmentBars,
      who.block,
    ]);

    // What the edit would do, always in view above Apply.
    const effectFigures = el('div', { class: 'facts effect-facts', attrs: { 'aria-live': 'polite' } });
    const impactLines = el('ul', { class: 'impact-lines' });
    const mrrNow = el('span', { class: 'num', attrs: { 'data-testid': 'pricing-mrr-now' } });
    const mrrAfter = el('span', { class: 'num', attrs: { 'data-testid': 'pricing-mrr-after' } });
    const cancels = el('span', { class: 'num', attrs: { 'data-testid': 'pricing-cancels' } });
    const impactNote = el('p', { class: 'impact-note' });
    const figure = (label: string, value: HTMLElement, title: string) =>
      el('div', { class: 'impact-figure', attrs: { title } }, [el('dt', { text: label }), el('dd', {}, [value])]);
    const effectAbout = explain('what this does', [
      impactLines,
      el('dl', { class: 'impact-figures' }, [
        figure('Bills now', mrrNow, 'What today\'s subscribers pay a month right after the change, while old prices are kept'),
        figure('After the step', mrrAfter, 'The same once the old prices end and retired tiers have moved, after the expected cancellations'),
        figure('May cancel', cancels, 'Expected cancellations when prices step up and retired tiers move'),
      ]),
      impactNote,
    ]);
    const impact = el('section', { class: 'pricing-impact', attrs: { 'aria-label': "Today's subscribers" } }, [effectAbout.block, effectFigures, effectAbout.button]);

    // Who you are up against leads: the offer every home compares yours with, then any local promo to answer.
    const rivalFace = el('div', { class: 'rival-boss' });
    let mood: Mood | null = null;
    const offerAbout = explain('the cable company', [
      el('p', { text: `${CAST.rival.name} runs the cable company, where your customers come from. Every home compares your plans with his: ${formatNumber(cable.downMbps)} Mbps down, only ${formatNumber(cable.upMbps)} Mbps up (he calls upload speed “optional”).` }),
      el('p', { text: `Where ${formatPercent(INCUMBENT_PROMO_TAKE_RATE)} of an area picks you, the price there can drop to ${formatMoney(INCUMBENT_PRICE - INCUMBENT_PROMO_DISCOUNT)} for ${INCUMBENT_PROMO_MONTHS} months to win people back.` }),
    ]);
    const offer = el('div', { class: 'rival-offer' }, [
      rivalFace,
      el('div', { class: 'rival-sells' }, [
        el('h3', { text: 'Cable company' }),
        el('b', { class: 'rival-plan', text: `${formatNumber(cable.downMbps)} Mbps` }),
        speedsEl(cable.downMbps, cable.upMbps),
      ]),
      el('p', { class: 'rival-price' }, [el('b', { class: 'num', text: formatMoney(cable.price) }), el('span', { text: '/mo' })]),
      offerAbout.button,
    ]);
    const incumbentList = el('ul', { class: 'incumbent-list' });
    const incumbentLines = el('ul', { class: 'incumbent-lines' });
    const rivalAbout = explain('the cable company’s promos', [incumbentLines]);
    const incumbent = el('section', { class: 'incumbent-promos', attrs: { 'aria-label': 'Incumbent promos' } }, [el('h3', { class: 'incumbent-head', text: 'Local cable promos' }), incumbentList, rivalAbout.block, rivalAbout.button]);

    const others = el('button', { class: 'btn rival-others', text: 'See all the competition', attrs: { type: 'button' }, on: { click: () => { sheet.close(); this.links.competition?.(); } } });
    others.hidden = this.links.competition === undefined;
    const rival = el('section', { class: 'rival-card', attrs: { 'aria-label': 'The cable company' } }, [offer, offerAbout.block, incumbent, others]);

    const problems = el('p', { class: 'sheet-hint' });
    const error = el('p', { class: 'sheet-error', attrs: { role: 'alert' } });
    error.hidden = true;

    sheet.body.append(rival, shelf, problems, error, segments, termList);
    sheet.actions.before(impact);

    const read = (): PricingDraft => ({
      tiers: cards.map((r) => ({ id: r.id, price: parseNumberField(r.price.value), offered: r.offered.checked })),
      smbMultiplier: parseNumberField(smbInput.value),
      grandfatherMonths: parseNumberField(grandfatherInput.value),
      promo: { enabled: promoToggle.checked, percentOff: parseNumberField(promoPercent.value), months: parseNumberField(promoMonths.value) },
    });
    const refresh = () => {
      const now = read();
      const game = this.session.state;
      const market = marketAt(game);
      const p = pricingPreview(base, now, market);
      const look = shelfLook(game, now);
      const place = (at: number) => `left:${(at * 100).toFixed(1)}%`;
      for (const part of [shelf, rival]) part.style.setProperty('--cable', String(look.cable));
      const feels = rivalMood(now, market.price);
      if (feels !== mood) {
        mood = feels;
        rivalFace.replaceChildren(faceEl('rival', feels));
      }
      cards.forEach((card, index) => {
        const setting = now.tiers.find((t) => t.id === card.id) as TierSetting;
        const plan = look.plans[index]!;
        card.price.setAttribute('aria-invalid', String(plan.at === null));
        card.root.classList.toggle('is-off', !setting.offered);
        card.track.className = `price-track${plan.side ? ` is-${plan.side}` : ''}`;
        card.track.replaceChildren(
          el('i', { class: 'track-cable' }),
          ...(plan.was === null ? [] : [el('i', { class: 'track-was', attrs: { style: place(plan.was) } })]),
          ...(plan.at === null ? [] : [el('i', { class: 'track-price', attrs: { style: place(plan.at) } })]),
        );
        card.people.replaceChildren(
          pic('people'),
          el('div', { class: 'meter-track' }, [el('i', { class: 'used', attrs: { style: `left:0;width:${(plan.share * 100).toFixed(1)}%` } })]),
          el('span', { class: 'plan-count' }, [el('b', { class: 'num', text: formatNumber(plan.customers) }), ' ', el('small', { class: 'cap', text: plan.customers === 1 ? 'customer' : 'customers' })]),
          el('span', { class: 'visually-hidden', text: ` on ${card.name}` }),
        );
        card.promo.hidden = !p.promoPrices || !setting.offered;
        if (p.promoPrices) card.promo.replaceChildren(pic('tag'), el('b', { class: 'num', text: formatMoney(p.promoPrices[card.id]) }), el('small', { class: 'cap', text: 'intro price' }));
        const tier = base.tiers.find((t) => t.id === card.id)!;
        setText(
          card.line,
          `${card.name} (${formatNumber(tier.downMbps)}/${formatNumber(tier.upMbps)} Mbps)` +
            `${p.smbPrices ? `: businesses pay ${formatMoney(p.smbPrices[card.id])}/mo` : ''}` +
            `${p.mix && setting.offered ? `; ${formatPercent(p.mix[card.id])} of new customers pick it` : ''}.`,
        );
      });
      smbInput.setAttribute('aria-invalid', String(!Number.isFinite(now.smbMultiplier) || now.smbMultiplier < SMB_MULTIPLIER_MIN || now.smbMultiplier > SMB_MULTIPLIER_MAX));
      grandfatherInput.setAttribute('aria-invalid', String(!grandfatherOk(now.grandfatherMonths)));
      promoPercent.disabled = !now.promo.enabled;
      promoMonths.disabled = !now.promo.enabled;
      promoPercent.setAttribute('aria-invalid', String(now.promo.enabled && !inRange(now.promo.percentOff, 1, PROMO_MAX_PERCENT_OFF)));
      promoMonths.setAttribute('aria-invalid', String(now.promo.enabled && !inRange(now.promo.months, 1, PROMO_MAX_MONTHS)));
      takeRates.replaceChildren(
        ...KIND_NAMES.map(([kind, label]) =>
          el('div', { class: 'take-rate', attrs: { title: label } }, [
            el('dt', { class: 'visually-hidden', text: label }),
            el('dd', {}, [p.takeRate ? shareRingEl(p.takeRate[kind], KIND_PIC[kind], label.toLowerCase()) : el('span', { class: 'num', text: '–' })]),
          ]),
        ),
      );
      setText(grandfatherLine, grandfatherHint(now.grandfatherMonths));
      setText(promoLine, promoHint(base, now, p));
      setText(promoAdvice, promoAdviceLine(game, now));
      promoAdvice.hidden = promoAdvice.textContent === '';
      const worth = promoVerdict(game, now);
      verdict.replaceChildren(...(worth ? [factEl(worth)] : []));
      promoFields.hidden = !now.promo.enabled;
      const buyers = segmentRows(base, now, market);
      segments.hidden = buyers === null;
      segmentBars.replaceChildren(
        ...(buyers ?? []).map((row) => {
          const picture = SEGMENT_PIC[row.segment];
          return el('div', { class: `segment-bar${row.warning ? ' is-out' : ''}`, attrs: { title: row.text } }, [
            picture === 'speed' ? speedPic(3) : pic(picture),
            el('span', { class: 'segment-name' }, [row.label, row.short ? el('small', { text: row.short }) : null]),
            el('div', { class: 'meter-track' }, [el('i', { class: 'used', attrs: { style: `left:0;width:${(row.takeRate * 100).toFixed(1)}%` } })]),
            row.warning ? pic('warn', 'pic-small') : el('span'),
            el('b', { class: 'num', text: formatPercent(row.takeRate) }),
          ]);
        }),
      );
      segmentList.replaceChildren(
        ...(buyers ?? []).map((row) =>
          el('li', { class: row.warning ? 'segment-row segment-out' : 'segment-row', text: row.text, attrs: { 'data-segment': row.segment } }),
        ),
      );

      effectFigures.replaceChildren(...effectFacts(effectLook(game, now)).map(factEl));
      const effect = pricingImpact(game, now);
      impactLines.replaceChildren(...effect.lines.map((line) => el('li', { text: line })));
      const figures = impactFigures(effect.quote);
      setText(mrrNow, figures.now);
      setText(mrrAfter, figures.after);
      setText(cancels, figures.cancels);
      setText(impactNote, figures.note);
      impactNote.hidden = figures.note === '';
      setText(marketingValue, marketingLine(game.sales.marketingPerMonth));

      const rivals = incumbentRows(game, now);
      incumbent.hidden = rivals.length === 0;
      // fail is declared below; the closure reads it only on a click.
      incumbentList.replaceChildren(...rivals.map((row) => this.incumbentItem(row, refresh, (message, text) => fail(message, text))));
      incumbentLines.replaceChildren(
        ...rivals.map((row) =>
          el('li', {}, [el('span', { class: 'incumbent-line', text: `${incumbentLine(row)} ` }), el('span', { class: row.answered ? 'retention-line answered' : 'retention-line', text: retentionLine(row) })]),
        ),
      );

      setText(problems, p.problems.join('. '));
      problems.hidden = p.problems.length === 0;
    };
    const edited = () => {
      error.hidden = true;
      refresh();
      // Leaving for Marketing closes this window: not while there are changes it would drop.
      const unsaved = JSON.stringify(read()) !== opened;
      marketingLink.disabled = unsaved;
      setText(marketingLink, unsaved ? 'Apply first' : 'Change');
      const about = unsaved ? 'Apply or cancel these prices first, then change marketing' : 'Change marketing in the Marketing window';
      marketingLink.setAttribute('aria-label', about);
      marketingLink.title = about;
    };
    sheet.body.addEventListener('input', edited);
    sheet.body.addEventListener('change', edited);
    refresh();
    const opened = JSON.stringify(read());

    const apply = el('button', { class: 'btn sheet-primary', text: 'Apply', attrs: { type: 'button' } });
    const cancel = el('button', { class: 'btn sheet-secondary', text: 'Cancel', attrs: { type: 'button' } });
    cancel.addEventListener('click', () => sheet.close());
    const fail = (message: string, text: string) => {
      setText(error, message);
      error.hidden = false;
      error.scrollIntoView({ block: 'nearest' });
      this.toasts.show(message, false, undefined, news('worried', 'tag', text));
    };
    apply.addEventListener('click', () => {
      const now = read();
      const priced = this.session.dispatch({
        type: 'setPricing',
        tiers: now.tiers,
        smbMultiplier: now.smbMultiplier,
        grandfatherMonths: now.grandfatherMonths,
      });
      if (!priced.ok) {
        fail(`Pricing not changed: ${priced.reason}`, 'Those prices don’t add up');
        return;
      }
      const promo = draftPromo(now);
      const promoChanged = !samePromo(promo, this.session.state.sales.promo);
      if (promoChanged) {
        const promoted = this.session.dispatch({ type: 'setPromo', promo });
        if (!promoted.ok) {
          fail(`Prices updated, but the intro promo was not: ${promoted.reason}`, 'Promo not changed');
          return;
        }
      }
      sheet.close();
      const promoNote = !promoChanged ? '' : promo ? `; intro promo ${promo.percentOff}% off for ${plural(promo.months, 'month')}` : '; intro promo off';
      const said = !promoChanged ? 'New prices check out!' : promo ? `${promo.percentOff}% off: makes cents!` : 'Promo off the books';
      this.toasts.show(`Pricing updated${promoNote}`, true, undefined, news('delighted', 'tag', said));
    });
    // Enter in a field applies, as in a form.
    sheet.body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.type === 'number') {
        e.preventDefault();
        apply.click();
      }
    });
    sheet.actions.append(cancel, apply);
    // On a phone a focused field would open the keyboard over the plans.
    if (window.matchMedia('(pointer: fine)').matches) cards[0]?.price.focus();
  }
}
