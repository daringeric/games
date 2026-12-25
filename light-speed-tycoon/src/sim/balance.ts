// Tunable game-balance values. Rough starting points; see docs/light-speed-tycoon/DESIGN.md.
// Money in whole dollars, distance in feet, time in days.
//
// Round 2: tuned by headless bots (src/sim/tuning/): targets.test.ts holds the
// targets (start cash vs. town build-out, cost per passing by area, smart play
// cash-flow positive in months 12-18, careless overbuild goes bankrupt, idle
// survives) across several seeds; TUNE_REPORT=1 npx vitest run
// src/sim/tuning/report.test.ts prints the per-seed numbers. Tests reference
// these constants symbolically, never as literal dollar amounts.
// Round 3: the Financing section, tuned the same way (a careful borrower passes
// half the town or more by month 60 without a covenant breach, at ~7%; a
// rural-heavy borrower pays the red CPP spread; borrowing every dollar offered
// ends in a default).
// Round 4: storms, pole rent, the underground bore, prices, the take-rate and
// churn weights moved (targets4.test.ts: a careful operator buries 20-35% of
// its plant, an all-aerial copy is clearly more exposed to storms, default
// prices are the best constant price, hikes lose subscribers, a frozen-line
// hoarder repays through the call or defaults); see DESIGN.md, "Round 4 tuning".
// Round 4b: difficulty levels (only the starting cash differs) and the
// incumbent's promo, the retention offer and the storm-exposure bands
// (targets4b.test.ts: dropping the cheap tiers loses, promos do not cycle,
// the best answer to one beats ignoring it, the intro promo pays in a fresh
// area, storms favour exposed streets); see DESIGN.md, "Round 4b".
// Round 4c/4d (contract): scaled overhead, support levels, the customers
// model (switching by deal value, awareness, word of mouth, happiness) and
// the growth levers (neighborhood campaigns, referral credits). The values
// at the end of this file are the architect's first guesses; the round-4cd
// tuner owns them (tuning/targets4cd.test.ts).

import type {
  BuyoutMood, ChannelId, CircuitOfferId, CppBand, DemandSegmentId, DifficultyId, MarketingMix, MarketingOutcome, ParcelKind, SupportLevel, TermYears, TierId, Zone } from './types';


export const START_YEAR = 2027;
/**
 * Start cash covers only ~25-33% of the town's build-out (tuning target).
 * Round 4b: the Seed round difficulty's starting investment (every round-2..4
 * tuning target is measured at it); DIFFICULTY_LEVELS holds the others.
 */
export const START_CASH = 750_000;

/** Round 4b: one difficulty level (owner decision 2026-10-21: levels differ ONLY in starting cash, and since then in whose money it is). */
export interface DifficultyLevel {
  id: DifficultyId;
  /** Start-screen card title, e.g. "Seed round". */
  name: string;
  /** finance.cash on day 0, whole dollars. */
  startCash: number;
  /** What the investor who put it up owns, hundredths of a percent; 0: the player's own savings (investor.ts). */
  investorBps: number;
  /** One line on the card: how it plays. */
  feel: string;
}

/**
 * Round 4b: the four difficulty levels, easiest first (the start screen's
 * card order). Seed round is START_CASH, the tuned default game; the others
 * change nothing but the starting investment and the investor's part: the
 * easier the start, the less of the sale the player keeps.
 */
export const DIFFICULTY_LEVELS: readonly DifficultyLevel[] = [
  { id: 'angel', name: 'Angel-backed', startCash: 1_500_000, investorBps: 6_000, feel: 'Relaxed: cable a big chunk of town on day one.' },
  { id: 'seed', name: 'Seed round', startCash: START_CASH, investorBps: 5_000, feel: 'The standard game: build smart, then borrow to grow.' },
  { id: 'bootstrapped', name: 'Bootstrapped', startCash: 400_000, investorBps: 0, feel: 'Tight: one neighborhood, then sales and loans.' },
  { id: 'shoestring', name: 'Shoestring', startCash: 200_000, investorBps: 0, feel: 'Expert: one good street, and every dollar counts.' },
];
/** Round 4b: the level a new game starts at unless the player picks another, and every save from before difficulty existed. */
export const DEFAULT_DIFFICULTY: DifficultyId = 'seed';

/** Feet per map cell. A typical residential lot frontage. */
export const TILE_FT = 60;

// ---------------------------------------------------------------------------
// Construction cost
// ---------------------------------------------------------------------------

/** Aerial strand + lash, dollars per ft (excludes make-ready). */
export const AERIAL_COST_PER_FT = 11;
/**
 * Underground directional bore + conduit, dollars per ft (soil). Round 4: 28
 * -> 26, the lowest that keeps dense underground runs near CPP_TARGET (the
 * $850-1,150 probe band), so burying a short block can pay for itself.
 */
export const UNDERGROUND_COST_PER_FT = 26;
/** Extra dollars per ft for underground on rock, shown as its own quote line (rock bore ~ $50/ft all-in). */
export const UNDERGROUND_ROCK_SURCHARGE_PER_FT = 22;
/** Aerial make-ready: utility work per pole on each new aerial segment (polesOnSegment), non-refundable. */
export const MAKE_READY_COST_PER_POLE = 450;
/** Engineering and design, per cable order (one layCable command), any method. Non-refundable. */
export const ENGINEERING_FEE = 1_500;
/** Right-of-way application per underground order: city excavation permit. Non-refundable. */
export const PERMIT_FEE_UNDERGROUND = 1_000;
/** Right-of-way application per aerial order: pole attachment application. Non-refundable. */
export const PERMIT_FEE_AERIAL = 500;

// Construction speed (feet per day for a single span; crews come later).
export const AERIAL_FT_PER_DAY = 800;
export const UNDERGROUND_FT_PER_DAY = 300;

/**
 * Aerial routing prefers poled (or already cabled) streets, but never a detour
 * longer than this multiple of the plain shortest route; beyond it the shortest
 * route is used and its quote names the street without poles.
 */
export const AERIAL_DETOUR_MAX_RATIO = 1.5;

// ---------------------------------------------------------------------------
// Right-of-way timing
// ---------------------------------------------------------------------------

// Aerial needs pole attachment + make-ready, underground needs a city permit.
export const MAKE_READY_DAYS_MIN = 30;
export const MAKE_READY_DAYS_MAX = 90;
/** Chance a make-ready job hits a long delay (pole replacement, utility backlog). */
export const MAKE_READY_LONG_CHANCE = 0.15;
export const MAKE_READY_LONG_DAYS_MIN = 120;
export const MAKE_READY_LONG_DAYS_MAX = 210;
export const PERMIT_DAYS_MIN = 14;
export const PERMIT_DAYS_MAX = 45;
/**
 * How long a segment's permitting draw is remembered (MakeReadyMemo): an order
 * for the same segment and method within this many days of the draw reuses it,
 * so cancel-and-reorder cannot re-roll a long make-ready.
 */
export const MAKE_READY_MEMORY_DAYS = 365;

// Refunds: cancelling a span still in permitting refunds this fraction of its
// refundable part (construction + rock; fees and make-ready never come back).
// 1: the non-refundable fees already act as a cancellation fee.
export const PERMITTING_CANCEL_REFUND = 1;

// ---------------------------------------------------------------------------
// Poles
// ---------------------------------------------------------------------------

export const POLE_SPACING_FT = 150;
/**
 * Pole attachment rent, per pole on live aerial cable, posted at each close.
 * Round 4: 2 -> 7 (pole attachment, inspection and the utility's annual
 * fees): aerial plant is cheaper up front and dearer to keep, so the careful
 * operator buries the short blocks, where one pole's rent covers little
 * cable. About 4-5% of a careful operator's revenue (5-6% for an all-aerial one).
 */
export const POLE_RENT_PER_POLE_PER_MONTH = 7;

// ---------------------------------------------------------------------------
// Cabinets (fiber distribution hubs), splitters and coverage
// ---------------------------------------------------------------------------

/** Cabinet shell, pad and install. */
export const CABINET_COST = 28_000;
/** One 1:SPLIT_RATIO splitter, installed. */
export const SPLITTER_COST = 1_800;
export const CABINET_START_SPLITTERS = 1;
export const SPLIT_RATIO = 32;
/** Splitter slots per cabinet (8 x 32 = 256 subscriber ports). */
export const MAX_SPLITTERS_PER_CABINET = 8;
export const CABINET_PERMIT_DAYS = 10;
export const CABINET_CONSTRUCT_DAYS = 5;
/** Cancelling a cabinet while permitting refunds this fraction of Cabinet.cost; none once construction starts. */
export const CABINET_CANCEL_REFUND = 1;
/**
 * A cabinet passes homes on connected cable whose nearer endpoint is strictly
 * less than this far from the cabinet's node, measured along that cable.
 * Tuned so placement is a decision: the best downtown corner reaches about 500
 * units (~30% of the town), a typical corner ~150-200, and covering the whole
 * town takes ~17-22 cabinets (at 1,500 ft one corner reached ~1,200 units and
 * two or three cabinets covered most of the town).
 */
export const CABINET_REACH_FT = 800;

// ---------------------------------------------------------------------------
// OLT at the CO
// ---------------------------------------------------------------------------

/**
 * Every cabinet's splitters take PON ports. One 16-port card (the owner's model:
 * 16 cabinets before a CO upgrade) covers the opening build; covering the whole
 * town takes 17-22 cabinets at CABINET_REACH_FT, so town-wide expansion needs a card.
 */
export const OLT_PORTS_PER_CARD = 16;
export const OLT_START_CARDS = 1;
/** Line-card slots in the one chassis (a second chassis comes later). */
export const OLT_MAX_CARDS = 8;
export const OLT_CARD_COST = 12_000;
export const OLT_START_PON_PORTS = OLT_START_CARDS * OLT_PORTS_PER_CARD;

// ---------------------------------------------------------------------------
// Cost per passing (scorecard)
// ---------------------------------------------------------------------------

/** Target lifetime OSP capex per unit passed. Green at or below. */
export const CPP_TARGET = 1_000;
/** Amber up to CPP_TARGET x this; red above. */
export const CPP_AMBER_MULTIPLIER = 1.5;

// ---------------------------------------------------------------------------
// Pricing and the incumbent
// ---------------------------------------------------------------------------

export interface TierDefault {
  id: TierId;
  name: string;
  downMbps: number;
  upMbps: number;
  price: number;
  /** Relative appeal before price (tier-mix weight multiplier). */
  popularity: number;
}

/**
 * The fixed tier lineup and its starting prices, in display order. The
 * prices are also the market reference churn and the advisor compare with.
 * Round 4: 55/70/95 -> 60/75/95, with the take-rate and churn weights below,
 * so the defaults are what the market bears: a careful operator playing five
 * years at constant multiples of these prices does best at x1 (the sweep in
 * tuning/harness.ts; it was x1.3 before).
 */
export const TIER_DEFAULTS: readonly TierDefault[] = [
  { id: 'fiber500', name: '500 Mbps', downMbps: 500, upMbps: 500, price: 60, popularity: 1 },
  { id: 'fiber1g', name: '1 Gig', downMbps: 1_000, upMbps: 1_000, price: 75, popularity: 0.8 },
  { id: 'fiber2g', name: '2 Gig', downMbps: 2_000, upMbps: 2_000, price: 95, popularity: 0.35 },
];
export const TIER_PRICE_MIN = 20;
export const TIER_PRICE_MAX = 300;
export const SMB_MULTIPLIER_DEFAULT = 1.5;
export const SMB_MULTIPLIER_MIN = 1;
export const SMB_MULTIPLIER_MAX = 4;

/** The incumbent cable company's typical offer that every tier is compared with. */
export const INCUMBENT_PRICE = 75;
export const INCUMBENT_DOWN_MBPS = 300;
export const INCUMBENT_UP_MBPS = 20;

// ---------------------------------------------------------------------------
// Take-rate model (sales.ts). Arithmetic only, no Math.pow/log/exp, so every
// JS engine replays the same game.
//
//   value(t)  = TAKE_SPEED_WEIGHT  x min(down_t / INCUMBENT_DOWN_MBPS, TAKE_SPEED_RATIO_CAP)
//             + TAKE_UPLOAD_WEIGHT x min(up_t / INCUMBENT_UP_MBPS, TAKE_UPLOAD_RATIO_CAP)
//             - TAKE_PRICE_WEIGHT  x price_t / INCUMBENT_PRICE
//   incumbent = TAKE_SPEED_WEIGHT + TAKE_UPLOAD_WEIGHT - TAKE_PRICE_WEIGHT
//   advantage = max over offered tiers of value(t) - incumbent
//   target    = clamp(TAKE_RATE_BASE + TAKE_RATE_PER_ADVANTAGE x advantage, TAKE_RATE_MIN, TAKE_RATE_MAX)
//               x TAKE_RATE_KIND_FACTOR[kind]
// Businesses value a tier at the price they pay against the incumbent's
// business price (INCUMBENT_PRICE x SMB_MULTIPLIER_DEFAULT): their price term
// is multiplied by smbMultiplier / SMB_MULTIPLIER_DEFAULT (1 at the default).
// At the default prices the best tier (1 Gig) is worth 0.65 over the cable
// offer: a 55% target for homes (round 4: base 0.31 -> 0.356, per advantage
// 0.25 -> 0.3; was 49%). Every 10% on all prices costs ~3 points of target
// take; churn (below) does the rest of keeping the defaults the best price.
// TAKE_RATE_MAX 0.6 -> 0.7 leaves a faster tier at the slower tier's price
// above a slower one (only a price far below the defaults reaches it).
// ---------------------------------------------------------------------------

export const TAKE_SPEED_WEIGHT = 0.2;
export const TAKE_SPEED_RATIO_CAP = 4;
export const TAKE_UPLOAD_WEIGHT = 0.02;
export const TAKE_UPLOAD_RATIO_CAP = 10;
export const TAKE_PRICE_WEIGHT = 1;
export const TAKE_RATE_BASE = 0.356;
export const TAKE_RATE_PER_ADVANTAGE = 0.3;
export const TAKE_RATE_MIN = 0.03;
export const TAKE_RATE_MAX = 0.7;
/** Target take rate multiplier by building kind. */
export const TAKE_RATE_KIND_FACTOR: Readonly<Record<ParcelKind, number>> = { home: 1, mdu: 0.8, smb: 0.6 };

// Round 4c/4d: the signup ramp (round 4b's SIGNUP_RAMP_PER_DAY x (1 +
// marketing boost)) is retired: how fast a lit street's households switch is
// customers.ts's (SWITCH_* and AWARENESS_* below).

// ---------------------------------------------------------------------------
// Marketing
// ---------------------------------------------------------------------------

/**
 * Round 4c/4d tuning: 1,000 -> 500. Marketing now raises awareness with
 * diminishing returns per passing, and a new company's first area is small:
 * at $1,000 a Shoestring network's first months of marketing cost more than
 * the awareness was worth, and the advisor found no first build that paid
 * its way on one tuning town. Lit streets still learn of you from time and
 * word of mouth (AWARENESS_BASE_PER_DAY, AWARENESS_WOM_PER_DAY).
 */
export const MARKETING_DEFAULT_PER_MONTH = 500;
export const MARKETING_MAX_PER_MONTH = 100_000;
// Round 4c/4d: marketing raises awareness, with diminishing returns
// (AWARENESS_MARKETING_MAX_PER_DAY, AWARENESS_MARKETING_HALF_SAT_PER_PASSING
// below), in place of round 4b's boost to the signup ramp. The marketing mix
// (MARKETING_CHANNELS, at the end of the customers section) splits the budget
// over channels, and also speeds up switching where people know you already.

// ---------------------------------------------------------------------------
// Churn (at each month close, per subscribed unit)
// Round 4c/4d: a unit's regular churn is its happiness churn
// (customers.churnFromScore: CHURN_MONTHLY_BASE x clamp(1 - score, ...), up
// to CHURN_MONTHLY_MAX). Round 4's CHURN_PRICE_SENSITIVITY (10: 10% over the
// market's price doubles churn) lives on as the score's
// HAPPINESS_PER_PRICE_OVER_MARKET below, so a player who prices above the
// defaults still loses subscribers month after month, on top of the one-off
// step when a price lock ends.
// ---------------------------------------------------------------------------

export const CHURN_MONTHLY_BASE = 0.011;
export const CHURN_MONTHLY_MAX = 0.2;

// ---------------------------------------------------------------------------
// Connections (connect capex, paid the day a unit connects)
// ---------------------------------------------------------------------------

/** Drop + ONT + install for a single-family home. */
export const INSTALL_COST_HOME = 700;
/** Drop + ONT + install for a small business. */
export const INSTALL_COST_SMB = 1_100;
/** One-time fiber-to-demarc + building router, paid with an MDU's first subscribing unit. */
export const MDU_ROUTER_COST = 5_000;
/** Per subscribing MDU apartment (in-building wiring + ONT/port). */
export const INSTALL_COST_MDU_UNIT = 250;
/**
 * Splitter ports one apartment building (MDU) account occupies, however many of
 * its units subscribe: fiber runs to the building demarc and the building router
 * distributes to the units (round-2 product decision: one port per building).
 */
export const MDU_PORTS_PER_BUILDING = 1;

// ---------------------------------------------------------------------------
// Operating costs
// ---------------------------------------------------------------------------

// Round 4c/4d: round 4b's flat OVERHEAD_PER_MONTH ($9,000) and
// SUPPORT_COST_PER_SUB_PER_MONTH are replaced by the scaled overhead (a base,
// per customer with the support level, per unit of plant: "Scaled overhead"
// below, applied by overhead.ts).

// ---------------------------------------------------------------------------
// Insolvency and notices
// ---------------------------------------------------------------------------

/**
 * The game ends at the month close that makes this many consecutive closes end
 * with cash < 0. Every earlier negative close posts an 'insolvencyWarning'.
 */
export const INSOLVENCY_GRACE_MONTHS = 3;
/** Notices kept in GameState.notices (oldest dropped first). */
export const NOTICE_LOG_MAX = 50;

// ---------------------------------------------------------------------------
// Financing (round 3: debt.ts). Tuned by the headless bots (tuning/): the
// architect's starting values held every target, so none moved (see DESIGN.md,
// "Financing"). What they produce on the tuning seeds: a careful borrower
// (SMART) carries leverage ~3x and coverage ~1.5x at ~7.0% (7-year loans
// priced at 3-4x leverage), passes 54-64% of the town by month 60 (27-34%
// without loans) and never breaches; borrowing every dollar offered (3.5x ARR,
// ~10x leverage on the cash-flow floor) goes warning, penalty, frozen and
// defaults around month 10; a red-CPP rural borrower pays ~9.4-10%.
//
// Rates are whole basis points (100 bps = 1% a year). Money is whole dollars.
// Borrowing capacity is a multiple of ARR, the annualized revenue of the
// trailing ARR_TRAILING_MONTHS closed months. The rate of new debt is
//   BASE_RATE_BPS + leverage spread (LEVERAGE_SPREAD_BANDS) + CPP spread
//   (CPP_SPREAD_BPS by the band of lifetime cost per passing) + product
//   adjustment (CREDIT_LINE_EXTRA_BPS / TERM_EXTRA_BPS),
// and every balance pays PENALTY_STEP_UP_BPS more while the covenant stage is
// 'penalty' or 'frozen'. Covenants (max leverage, min debt-service coverage)
// are tested at each month close against the underwriting cash flow:
//   max(annual operating cash flow, ARR x UNDERWRITING_MIN_MARGIN).
// ---------------------------------------------------------------------------

/** Closed months whose revenue and operating cash flow are annualized (x 12 / this). Must divide 12. */
export const ARR_TRAILING_MONTHS = 3;
/** Credit limits and term capacity are rounded down to a multiple of this many dollars. */
export const LOAN_ROUNDING = 1_000;

/** Base annual rate of all debt. */
export const BASE_RATE_BPS = 500;
/** The revolving credit line's product adjustment over a term loan's base pricing. */
export const CREDIT_LINE_EXTRA_BPS = 100;
/** Term-loan terms on offer, in years (the TermYears type lists the same values). */
export const TERM_LOAN_YEARS: readonly TermYears[] = [5, 7];
/** Term-loan product adjustment by term: a longer loan costs a little more. */
export const TERM_EXTRA_BPS: Readonly<Record<TermYears, number>> = { 5: 0, 7: 50 };

/**
 * Leverage spread: the first band whose maxLeverage is >= the leverage
 * (debt / underwriting cash flow) gives spreadBps; above the last band, or
 * when leverage is unmeasurable (debt with no cash flow), LEVERAGE_SPREAD_MAX_BPS.
 * Ascending maxLeverage. Term loans are priced on pro forma leverage (with the
 * new loan); the credit line on leverage at the close that re-priced it.
 */
export const LEVERAGE_SPREAD_BANDS: readonly { maxLeverage: number; spreadBps: number }[] = [
  { maxLeverage: 2, spreadBps: 0 },
  { maxLeverage: 3, spreadBps: 75 },
  { maxLeverage: 4, spreadBps: 150 },
  { maxLeverage: 5, spreadBps: 250 },
];
export const LEVERAGE_SPREAD_MAX_BPS = 400;

/** Spread by the band of lifetime cost per passing (metrics.cppBand); none while nothing is passed. Efficient builds get cheaper money. */
export const CPP_SPREAD_BPS: Readonly<Record<CppBand, number>> = { green: 0, amber: 100, red: 250 };

/** Surcharge on every balance while the covenant stage is 'penalty' or 'frozen'. */
export const PENALTY_STEP_UP_BPS = 300;

/** Credit-line limit = ARR x this (rounded down to LOAN_ROUNDING). */
export const CREDIT_LIMIT_ARR_MULTIPLE = 0.5;
/** Term-loan capacity = ARR x this, less the term loans already owed (rounded down to LOAN_ROUNDING). */
export const TERM_CAPACITY_ARR_MULTIPLE = 3;
/** Smallest term loan. */
export const TERM_LOAN_MIN = 10_000;

/**
 * Share of ARR the lender counts as cash flow when annual operating cash flow
 * is lower (a young network is underwritten on its recurring revenue). Keeps
 * leverage and coverage finite and meaningful while operating cash flow is
 * <= 0 or small; with no revenue and no positive cash flow, debt is unmeasurable (a breach).
 */
export const UNDERWRITING_MIN_MARGIN = 0.35;

/** Covenant: total debt / underwriting cash flow at most this at every close. */
export const COVENANT_MAX_LEVERAGE = 5;
/** Covenant: underwriting cash flow / annual debt service at least this at every close (when anything is scheduled). */
export const COVENANT_MIN_COVERAGE = 1.2;
/** Compliant closes in a row that step the covenant stage down one level. */
export const COVENANT_CURE_CLOSES = 2;

/** Late fee for a missed payment: max(LATE_FEE_MIN, round(missed debt service x LATE_FEE_SHARE)). */
export const LATE_FEE_MIN = 1_000;
export const LATE_FEE_SHARE = 0.05;
/**
 * A 'paymentDue' notice is posted this many days before a close when the cash
 * that close will have at its debt step (finance.estimateCashAtClose: today's
 * cash plus the month's billing, less its running costs and installs) is
 * below the debt service it will charge.
 */
export const PAYMENT_REMINDER_DAYS = 5;

/** Bank panel: fixed credit-line draw presets in whole dollars (the panel adds "Half" and "All" of what is available). */
export const DRAW_PRESETS: readonly number[] = [10_000, 25_000];

// ---------------------------------------------------------------------------
// Round 4. Every rule these feed is documented in the module that applies it.
// Tuned by the headless bots (tuning/targets4.test.ts, DESIGN.md "Round 4
// tuning"): the integrator's ARR_SPIKE_CAP, INCUMBENT_PROMO_TAKE_RATE and storm
// radius held; storms come a little more often, damage aerial spans a little
// more, and a repair costs mostly the crew's call-out (so short aerial blocks
// are the dearest to keep per foot); an outage costs more subscribers. With
// pole rent (above) that makes underground pay on the short blocks and aerial
// on the long ones. Repairs cost a careful operator ~2.5% of revenue (100 seeds;
// an all-aerial one ~3.1%).
// ---------------------------------------------------------------------------

// Loan polish (debt.ts) ------------------------------------------------------

/**
 * Smoothed ARR (debt.trailingArr): the trailing months' mean revenue counts
 * for at most this multiple of the lowest of those months, so a one-month
 * price spike cannot inflate borrowing capacity (honest growth of a few
 * percent a month is untouched).
 */
export const ARR_SPIKE_CAP = 1.5; // first guess 1.1 also capped honest ramp-up growth
/** While frozen, each close sweeps this share of the month's positive operating cash flow to repay debt. */
export const FROZEN_SWEEP_SHARE = 0.5;
/** ...but never takes cash below this reserve. */
export const FROZEN_SWEEP_RESERVE = 25_000;
/** Consecutive frozen closes after which the bank calls the loans (acceleration). */
export const FROZEN_ACCELERATION_CLOSES = 6;
/** Closes over which everything owed falls due once the loans are called. */
export const ACCELERATION_CLOSES = 3;
/** A frozen close with this many or fewer closes left before the call posts an 'accelerationWarning'. */
export const ACCELERATION_WARNING_CLOSES = 2;
/** Funding hints and cure advice keep this many months of fixed costs (overhead + marketing) in cash, beyond the next debt service. */
export const FUNDING_CUSHION_MONTHS = 1;

// Pricing realism (sales.ts, incumbent.ts) ------------------------------------

/** Month closes a price rise waits before it reaches today's subscribers, when setPricing does not say. */
export const GRANDFATHER_MONTHS_DEFAULT = 6;
/** Most month closes setPricing may grandfather a rise for. */
export const GRANDFATHER_MONTHS_MAX = 24;
/**
 * One-off churn when a unit's price steps up at a close (a lock ending):
 * p = min(PRICE_STEP_CHURN_MAX, PRICE_STEP_CHURN_PER_RISE x rise / old price x share),
 * share by the lock's reason: 1 for 'notice' (a rise passed on at the next
 * bill, grandfatherMonths 0), GRANDFATHER_STEP_SHARE for 'grandfather',
 * PROMO_STEP_SHARE for 'promo' (an intro promo ending).
 * Round 4c/4d tuning: PRICE_STEP_CHURN_PER_RISE 0.4 -> 0.8 (a 15% rise passed
 * on at the next bill now loses 12% of those customers at once) and
 * GRANDFATHER_STEP_SHARE 0.5 -> 0.75, with PROMO_STEP_SHARE 0.5 -> 0.25 and
 * RETENTION_STEP_SHARE 1 -> 0.5 so an intro promo's or a retention offer's
 * end churns exactly as before. Happiness (customers.ts) now makes a price
 * hiker's customers leave month by month for paying over the market, so its
 * network was gone before many of them met a price step; the steps
 * themselves had become the gentlest part of a hike (targets4 PRICE_HIKER).
 */
export const PRICE_STEP_CHURN_PER_RISE = 0.8;
export const PRICE_STEP_CHURN_MAX = 0.5;
export const GRANDFATHER_STEP_SHARE = 0.75;
export const PROMO_STEP_SHARE = 0.25;
/**
 * A tier no longer offered: at the next close each of its units moves to the
 * offered tier nearest in price (ties: the cheaper) or cancels, with
 * p = min(TIER_RETIRE_CHURN_MAX, TIER_RETIRE_CHURN_BASE + TIER_RETIRE_CHURN_PER_RISE x max(0, new / old - 1)).
 */
export const TIER_RETIRE_CHURN_BASE = 0.05;
export const TIER_RETIRE_CHURN_PER_RISE = 0.6;
export const TIER_RETIRE_CHURN_MAX = 0.6;
/** Intro promo limits (setPromo). */
export const PROMO_MAX_PERCENT_OFF = 50;
export const PROMO_MAX_MONTHS = 12;
/**
 * The take-rate model values an intro promo as its discount spread over this
 * many months of service (percentOff x min(months, horizon) / horizon off the
 * price a new signup weighs).
 */
export const PROMO_HORIZON_MONTHS = 24;
/**
 * The incumbent answers when your take rate in a cabinet area reaches this ...
 * Round 4b: 0.45 -> 0.5, above where a careful operator's areas settle (the
 * median area of SMART's at month 60 sits at ~43%), so a promo answers an
 * area that is doing unusually well (an apartment block, a dense corner, or
 * prices pushed down) rather than every mature one; with the per-area memory
 * (INCUMBENT_PROMO_RETRIGGER_POINTS) no area meets more than two in five years.
 * (Round 4's first guess 0.35 sat under the default target take rate: promos
 * ran nearly everywhere.)
 */
export const INCUMBENT_PROMO_TAKE_RATE = 0.5;
/** ... on at least this many passings there. */
export const INCUMBENT_PROMO_MIN_PASSINGS = 100;
/** Dollars a month the incumbent's promo price is below INCUMBENT_PRICE. */
export const INCUMBENT_PROMO_DISCOUNT = 20;
/** Month closes an incumbent promo runs, and the quiet months after it before another can start there. */
export const INCUMBENT_PROMO_MONTHS = 6;
export const INCUMBENT_PROMO_QUIET_MONTHS = 6;
/**
 * Monthly churn probability added for subscribers in an area while the
 * incumbent's promo runs there. Round 4b: 0.01 -> 0.03: ignoring a promo now
 * costs about a sixth of the area's subscribers over its six months, so
 * answering it matters (at 1% no answer beat ignoring it by more than the
 * game's own noise). Round 4c/4d tuning: 0.03 -> 0.05 (spec C: answering
 * must matter in the areas a promo targets). With happiness the promo's pull
 * is the price-vs-cable factor (HAPPINESS_PER_PRICE_OVER_CABLE follows this
 * value), and at 3% the best answer beat ignoring it on only two of five
 * tuning towns; at 5% ignoring it costs about a quarter of the area's
 * customers over its six months.
 */
export const INCUMBENT_PROMO_CHURN = 0.05;
/**
 * The most a unit's total churn probability at a close may be (regular +
 * price step + outage + incumbent), so a bad month never empties a network
 * on one close. Each component's share of a capped total shrinks in
 * proportion (sales.totalChurn).
 */
export const CHURN_TOTAL_MAX = 0.8;

// Storms, dig-ins and conversions (weather.ts, network.ts) --------------------

/** No storms or dig-ins before this day (the first year is for building). */
export const STORM_START_DAY = 365;
/** Chance a storm hits on any day from STORM_START_DAY (round 4: 1/60 -> 1/50, about 7 a year; round 4c/4d: 1/50 -> 1/55 with the canopy term, below, putting the damage where the trees are). */
export const STORM_CHANCE_PER_DAY = 1 / 55;
/** Radius of the area a storm hits, map cells. */
export const STORM_RADIUS_MIN = 5; // first guess 8
export const STORM_RADIUS_MAX = 15; // first guess 30: a storm covered up to half a 96x64 town, ~9% of revenue in repairs for all-aerial play
/** Storm severity 1..this (uniform), scaling the damage chances. */
export const STORM_SEVERITY_MAX = 3;
/**
 * Chance per unit of severity that a storm damages a live span in its area: aerial (round 4: 0.06 -> 0.07; ~0.06 outages a span-year).
 * Round 4c/4d tuning: 0.07 -> 0.04, as STORM_EXPOSURE_CANOPY concentrates the damage on tree-lined streets: open aerial
 * streets now see fewer outages, tree-lined ones several times more, and repairs stay a few percent of revenue ...
 */
export const STORM_AERIAL_DAMAGE_CHANCE = 0.04;
/** ... and underground (washouts; rare). */
export const STORM_UNDERGROUND_DAMAGE_CHANCE = 0.002;
/** Dig-ins a year per mile (5,280 ft) of live underground cable. */
export const DIG_INS_PER_MILE_PER_YEAR = 0.15;
/** Days a damaged span is out of service (uniform): aerial ... */
export const OUTAGE_DAYS_AERIAL_MIN = 2;
export const OUTAGE_DAYS_AERIAL_MAX = 6;
/** ... and underground (digging to the break takes longer). */
export const OUTAGE_DAYS_UNDERGROUND_MIN = 4;
export const OUTAGE_DAYS_UNDERGROUND_MAX = 12;
/**
 * Repair cost of a damaged span: base + per ft of the span, by method. Round
 * 4: aerial per ft 3 -> 1, so an aerial repair is mostly the crew's call-out
 * (a short block costs nearly as much to fix as a long one).
 */
export const REPAIR_BASE_AERIAL = 1_200;
export const REPAIR_PER_FT_AERIAL = 1;
/** Round 4c/4d tuning: 4,000 -> 3,000, so a dig-in on buried plant does not cost as much as the storms burying saves (spec D: burying exposed streets pays back). */
export const REPAIR_BASE_UNDERGROUND = 3_000;
export const REPAIR_PER_FT_UNDERGROUND = 1;
/**
 * Extra churn for a subscribed unit one outage cut off d days (its own days
 * without service, charged at the closes they fall before; an outage over a
 * close pays the base once, weather.outageChurnFor):
 * min(OUTAGE_CHURN_MAX, OUTAGE_CHURN_BASE + OUTAGE_CHURN_PER_DAY x d), 0 when d is 0.
 * Round 4: 0.01 + 0.004/day (max 0.1) -> 0.05 + 0.01/day (max 0.25): about
 * one in eleven subscribers cut off for an average aerial outage leaves.
 */
export const OUTAGE_CHURN_BASE = 0.05;
export const OUTAGE_CHURN_PER_DAY = 0.01;
export const OUTAGE_CHURN_MAX = 0.25;
/** Storms are kept in Weather.storms this long (the advisor's storm-prone test looks back as far). */
export const STORM_LOG_DAYS = 730;
/** The map shows a storm's area this many days after it hit. */
export const STORM_SHOW_DAYS = 10;

// Advisor (advisor.ts) ----------------------------------------------------------

/** stormUnderground: repairs on an aerial span of at least this share of rebuilding it underground make it storm-prone (as do STORM_HITS_MIN hits). */
export const STORM_REPAIRS_CONVERT_SHARE = 0.5;
/** stormUnderground: a rebuild is suggested when what it saves a year (repairs avoided + pole rent) pays for it within this many years. */
export const CONVERT_PAYBACK_YEARS = 10;
/** takeRate: marketing below this many dollars per passing a month counts as under-marketed (the signup model's "about $2 per passing"). */
export const MARKETING_PER_PASSING_GOOD = 2;
/** expand: months of fixed costs (overhead + marketing) kept in reserve on top of the funding cushion. */
export const EXPAND_RESERVE_MONTHS = 3;

// ---------------------------------------------------------------------------
// Round 4b (start screen and difficulty: above, with START_CASH; the rest
// fixes round 4's design gaps). The architect's and integrator's values, as
// the round-4b tuning moved them (tuning/targets4b.test.ts, DESIGN.md "Round
// 4b"): the incumbent's trigger, promo churn and retention offer, and the
// storm exposure's industrial zone, center weight and bands moved; the rest
// held. Rules that are not balance (lengths, caps) live in their modules.
// ---------------------------------------------------------------------------

// Advisor (advisor.ts) ----------------------------------------------------------

/** snoozeAdvice: month closes a dismissed suggestion stays hidden (it shows again at the close this many closes on). */
export const ADVICE_SNOOZE_MONTHS = 3;
/** ... and for an urgent one (it comes back at the next close unless dealt with). */
export const ADVICE_SNOOZE_URGENT_MONTHS = 1;
/**
 * expand: a financed build must leave the covenants this far inside their
 * limits pro forma (leverage at most COVENANT_MAX_LEVERAGE x (1 - this),
 * coverage at least COVENANT_MIN_COVERAGE x (1 + this); debt.covenantsWithin),
 * so following the advice never brings the advisor's own covenant-risk warning.
 * Round 4c/4d tuning: 0.15 -> 0.25 (also SUGGESTED_BORROWING_HEADROOM). With
 * the scaled overhead a thin network's cash flow falls as new plant comes
 * on (its per-cabinet and per-mile costs) before the new area pays, and a
 * second financed build two months after the first was priced on a trailing
 * year that did not show the first's costs yet: at 15% an advisor-follower at
 * Bootstrapped breached its coverage covenant and defaulted (spec B: never
 * bust from the advice).
 * Competition: 0.25 -> 0.35. With wireless and cable bundles in town a new
 * area fills slower, so a storm soon after a financed build cut deeper into
 * the margin: at 25% a follower at Bootstrapped came to the covenant warning.
 */
export const EXPAND_COVENANT_HEADROOM = 0.35;
/** expand: months of the new area's expected installs (connect capex) kept in reserve on top of EXPAND_RESERVE_MONTHS of running costs. */
export const EXPAND_INSTALL_MONTHS = 6;
/** Bank: the term-loan builder starts at the largest loan this far inside the covenant limits (debt.maxSafeTermLoan headroom), not exactly on them. */
export const BANK_PREFILL_HEADROOM = 0.15;

// Pricing: demand segments (sales.ts) -----------------------------------------------

/** One slice of households by price sensitivity (see DEMAND_SEGMENTS). */
export interface DemandSegment {
  id: DemandSegmentId;
  /** Share of households; the shares sum to 1. */
  share: number;
  /** Speed beyond this many Mbps adds nothing for them (their speed term uses min(down, this)). */
  maxUsefulMbps: number;
  /** Multiplies TAKE_PRICE_WEIGHT for them (price sensitivity), for your tiers and the incumbent alike. */
  priceWeight: number;
  /**
   * Most they will pay, as a multiple of the incumbent's price where they
   * live (incumbent.incumbentPriceFor): a tier above it does not suit them
   * (within DEMAND_RESERVATION_SOFTNESS above it, less and less), and with no
   * tier that suits them they do not sign up.
   */
  maxPriceRatio: number;
}

/**
 * Round 4b: households in three price-sensitivity segments, so dropping the
 * cheap tiers is not dominant (round 4's single model let a 2 Gig-only
 * lineup keep ~93% of the default target take rate at a far higher ARPU).
 * The target take rate of a building kind becomes
 *   sum over segments of share x clamp(TAKE_RATE_BASE + TAKE_RATE_PER_ADVANTAGE
 *     x best advantage among the offered tiers that suit the segment,
 *     TAKE_RATE_MIN, TAKE_RATE_MAX) (0 for a segment no tier suits)
 *   x TAKE_RATE_KIND_FACTOR[kind],
 * each segment valuing tiers with its own maxUsefulMbps and priceWeight
 * against the incumbent scored the same way; the tier mix sums the segments'
 * mixes weighted by share x their take. Interim values keep the default
 * lineup where round 4 had it, ~56% of homes at ~$69 (round 4: 55% at ~$72:
 * within ~1.5% of its revenue per household, which every round-2..4 target was
 * tuned on), while value seekers drop out of a lineup without a tier near the
 * incumbent's price: a 2 Gig-only lineup signs up ~31% (a fifth less revenue
 * per household than the default lineup) and 1 Gig + 2 Gig ~44%.
 * (Integrator, round 4b: the architect's first values, value 35% /
 * mainstream 45% / speed 20% with price weights 1.5 / 1 / 0.6, kept the take
 * rate but moved signups to 500 Mbps, cutting revenue per household ~6% and
 * SMART's share of the town at month 60 by ~10 points.)
 */
export const DEMAND_SEGMENTS: readonly DemandSegment[] = [
  { id: 'value', share: 0.25, maxUsefulMbps: 500, priceWeight: 2.5, maxPriceRatio: 0.9 },
  { id: 'mainstream', share: 0.45, maxUsefulMbps: 1_000, priceWeight: 0.6, maxPriceRatio: 1.2 },
  { id: 'speed', share: 0.3, maxUsefulMbps: 2_000, priceWeight: 0.55, maxPriceRatio: 2 },
];
/**
 * A tier priced above a segment's reservation (maxPriceRatio x the
 * incumbent's price) by a share s of it still suits that segment with
 * weight max(0, 1 - s / this): no cliff when every price rises a little.
 */
export const DEMAND_RESERVATION_SOFTNESS = 0.15;

// Pricing: the incumbent and the levers that answer it (incumbent.ts, sales.ts)

/**
 * The incumbent promo trigger (INCUMBENT_PROMO_TAKE_RATE, round 4) must sit
 * above the steady-state take rate a careful operator reaches; and once a
 * promo has run in an area, the next one there needs the area's take rate
 * this many points (a fraction) above the one that started the last
 * (IncumbentPromo.triggerTakePct), so a mature area never cycles forever.
 * Round 4c/4d tuning: 0.05 -> 0.07. Happy customers' word of mouth keeps an
 * area growing past where round 4b's settled, so a mature area needs a
 * larger step before the next promo (the target: at most two per area in
 * five years). Round 4c/4d tuning: 0.07 -> 0.1 with INCUMBENT_PROMO_CHURN
 * 0.05: a promo now knocks an area's take further down, and an aggressive
 * operator's area climbed back past the old step to a third promo.
 */
export const INCUMBENT_PROMO_RETRIGGER_POINTS = 0.1;
/**
 * answerIncumbent: whole percent off the list price for the area's
 * subscribers until the promo ends. Round 4b tuning: 15 -> 12, with
 * INCUMBENT_PROMO_CHURN 0.03, so the offer pays over a promo's months (it
 * keeps about half the cancellations a promo causes, for less than they are
 * worth) but not in its last month (RETENTION_STEP_SHARE).
 */
export const RETENTION_PERCENT_OFF = 12;
/**
 * Churn share of the price step when a retention lock ends (as
 * GRANDFATHER_STEP_SHARE / PROMO_STEP_SHARE). Round 4b tuning: 0.25 -> 1 (the
 * discount ends like a rise passed on at the next bill), so a retention offer
 * made with a close or two left costs more at its end than it saves.
 * Round 4c/4d tuning: 1 -> 0.5 with PRICE_STEP_CHURN_PER_RISE 0.4 -> 0.8:
 * the same churn at the offer's end as before.
 */
export const RETENTION_STEP_SHARE = 0.5;
/**
 * While an intro promo is set, the signup ramp is multiplied by
 * 1 + PROMO_SIGNUP_BOOST x percentOff / 100 (households switch sooner for a
 * deal): worth most where many homes have not signed up yet (a freshly lit
 * area, or one the incumbent is contesting). Round 4b tuning: kept at 2,
 * where SMART's 20% off for 3 months pays in a freshly lit area (quoted and
 * realized). It pays in a mature town too: the boost speeds every street's
 * gap alike, and churn keeps a mature town's gap about as large per signup as
 * a fresh one's; no value of it, PROMO_HORIZON_MONTHS or PROMO_QUOTE_MONTHS
 * separates the two (DESIGN.md, "What round 4b could not reach"). Round 4c
 * made the boost act on young streets only (PROMO_BOOST_YOUNG_MONTHS), which
 * separates them. Round 4c/4d tuning: 2 -> 2.5, so the promo still pays
 * against the slower switching (SWITCH_BASE_PER_DAY) in a freshly lit area,
 * quoted and realized.
 */
export const PROMO_SIGNUP_BOOST = 2.5;
/** sales.quotePromo: months its estimate looks ahead. */
export const PROMO_QUOTE_MONTHS = 12;

// Storm exposure (weather.ts) ---------------------------------------------------

/**
 * Round 4b: storms favour exposed streets. A street's exposure
 * (weather.segmentExposure, a multiplier with mean ~1 over a generated
 * town) is STORM_EXPOSURE_ZONE[its zone] x (1 + STORM_EXPOSURE_WOODED x how
 * wooded it is, 0..1: the grove field the map's trees are drawn from) x
 * (1 + STORM_EXPOSURE_EDGE near the map's edge, fading to 0 at
 * STORM_EXPOSURE_EDGE_CELLS cells in), deterministic from the city. It scales
 * the storm damage chance on the street, and where storms center
 * (STORM_CENTER_EXPOSURE_WEIGHT). Residential streets, most of every town and
 * of a careful operator's plant, rate 1 so a typical one keeps round 4's
 * aerial storm risk (integrator, round 4b: at the architect's 0.9 they fell to
 * ~0.8x of it, since storms center toward the exposed edges, and burying
 * stopped paying on the short residential blocks). Round 4b tuning:
 * industrial 0.9 -> 0.7 (yards and low sheds, few trees near the lines), so
 * downtown and the industrial blocks make the 'sheltered' band at least a
 * tenth of every tuning town (the overlay's three bands each mean something).
 */
export const STORM_EXPOSURE_ZONE: Readonly<Record<Zone, number>> = { downtown: 0.6, residential: 1, industrial: 0.7, rural: 1.5 };
/** (Integrator, round 4b: 0.6, was the architect's 0.8, so residential at 1 keeps the town's mean exposure about 1.) */
export const STORM_EXPOSURE_WOODED = 0.6;
export const STORM_EXPOSURE_EDGE = 0.5;
export const STORM_EXPOSURE_EDGE_CELLS = 10;
/**
 * Storm centers are drawn with weight 1 + this x (exposure there - 1) (0:
 * uniform, as round 4). Round 4b tuning: 1 -> 1.25, so storms lean a little
 * more toward the exposed edges and groves than toward the town (exposed
 * streets take 3-4x a sheltered street's damage per span-year), which keeps
 * an all-aerial copy of SMART clearly more exposed than its mix.
 */
export const STORM_CENTER_EXPOSURE_WEIGHT = 1.25;
/** Cells around a lattice point whose streets set how exposed it is for drawing storm centers (weather.pointExposure). */
export const STORM_CENTER_REACH_CELLS = 6;
/** Feet of street at the town's mean exposure every lattice point counts besides its own streets (open country rates as an average street). */
export const STORM_CENTER_OPEN_FT = 360;
/**
 * Exposure bands for the overlay, quote cards and the advisor: 'moderate'
 * from this exposure (a plain residential street, exactly the residential
 * zone's 1) ... Round 4b tuning: 0.85 -> 1 and 1.3 -> 1.2, so each band holds
 * 10-70% of a tuning town's street feet (sheltered 10-17%, moderate 62-69%,
 * exposed 16-24%; at 0.85 / 1.3 the sheltered band was 7-12% and the
 * moderate one 70-78%). Labels only: no rule reads the bands but the
 * overlay, the quote and span cards and the advisor's storm suggestion.
 */
export const STORM_EXPOSURE_MODERATE = 1;
/** ... and 'exposed' from this one ('sheltered' below 'moderate'): a residential street with trees or near the map's edge, a rural one. */
export const STORM_EXPOSURE_EXPOSED = 1.2;
/**
 * weather.preferredMethod: years of ownership over which a street's method
 * is judged (construction, make-ready and fees, pole rent, expected storm
 * repairs), as SMART's lifetime method choice does (tuning VALUE_YEARS).
 */
export const BUILD_METHOD_HORIZON_YEARS = 12;

// ---------------------------------------------------------------------------
// Round 4c/4d (contract; first guesses, the round-4cd tuner owns the values).
// Owner decisions 2026-10-22: overhead scales with company size (difficulty
// still differs ONLY in starting cash); realistic switching (40-55% of homes
// over 3-5 years of a lit street, a better deal mostly speeds that up);
// levers: neighborhood campaigns, support level, referral credits; the three
// tiers stay. Every rule these feed is documented in the module that applies
// it: overhead.ts (overhead), customers.ts (switching, awareness, happiness,
// the levers and their quotes), sales.ts (signups and churn use them).
// ---------------------------------------------------------------------------

// Scaled overhead (overhead.ts) ----------------------------------------------

/**
 * The part of the monthly overhead that does not grow with the business:
 * office, billing system, insurance, the founders' pay. Replaces the flat
 * OVERHEAD_PER_MONTH (round 4b's $9,000, which a small network could never
 * cover: DESIGN.md "What round 4b could not reach"). Round 4c/4d tuning:
 * the integrator's 2,000 -> 2,500 with the per-customer cost below, which
 * puts the Seed round's first positive month at about 12-13 (spec A's 12-15)
 * while Shoestring stays winnable.
 */
export const OVERHEAD_BASE_PER_MONTH = 2_500;
/**
 * Per subscribed unit per month, besides support (billing, network
 * operations, customer accounts). The month's per-customer line is
 * (this + the support level's SUPPORT_LEVELS cost) x subscriber-days / days
 * in the month. Round 4c/4d tuning: 2 -> 8. A customer's running cost is
 * what makes a cheaper lineup a real trade-off: at $2 (with Good support's
 * $4) a lineup 17% below the defaults earned nearly as much per customer and
 * signed many more, so it dominated on 5-year value; at $8 neither
 * dominates (spec I.7). It also slows the Seed round's break-even toward
 * spec A's band now that the base is small. Round 4c/4d tuning (second
 * pass): 8 -> 9, with the per-plant costs below.
 */
export const OVERHEAD_PER_CUSTOMER_PER_MONTH = 9;
/**
 * Per live cabinet per month (power, cooling, inspections, truck rolls): part of the per-plant line.
 * Round 4c/4d tuning: 200 -> 250, and OVERHEAD_PER_MILE_PER_MONTH 100 -> 125 (with the per-customer
 * cost 8 -> 9): a network costs more to run as it grows, so the Seed round's careful operator, which
 * borrows against its cash flow, passes about 60% of the town at month 60 (spec A: 55-65%; it passed
 * 67%) while Bootstrapped and Shoestring, whose networks are small, are barely touched.
 */
export const OVERHEAD_PER_CABINET_PER_MONTH = 250;
/** Per route-mile (5,280 ft) of live cable per month (locates, patrols, plant records): the rest of the per-plant line. */
export const OVERHEAD_PER_MILE_PER_MONTH = 125;

// Support level (customers.ts, overhead.ts) -------------------------------------

/** One support level (SUPPORT_LEVELS). */
export interface SupportLevelSpec {
  id: SupportLevel;
  /** Display name: "Basic", "Good", "Great". */
  name: string;
  /** Support cost per subscribed unit per month (in the per-customer overhead line). */
  costPerSub: number;
  /** Happiness score it adds to every customer (customers.ts: 0 at Good, negative at Basic, positive at Great). */
  happiness: number;
}

/**
 * Basic / Good (default, round 4b's $4) / Great. Round 4c/4d tuning: Great
 * $7 / +0.3 -> $6 / +0.6, so Great pays where outages keep customers
 * unhappy (high exposure, long horizons) and not where they are rare (spec
 * I.7); at +0.3 it never lifted a customer out of an outage's unhappiness
 * and never paid. Basic -0.4 -> -0.6: at -0.4 its customers were merely
 * okay, and the $2 it saved a customer was worth more than the few extra
 * cancellations over three years on a storm-hit network (spec I.7: Basic
 * saves money but costs customers); at -0.6 they are unhappy (no word of
 * mouth, churn x1.6).
 */
export const SUPPORT_LEVELS: Readonly<Record<SupportLevel, SupportLevelSpec>> = {
  basic: { id: 'basic', name: 'Basic', costPerSub: 2, happiness: -0.6 },
  good: { id: 'good', name: 'Good', costPerSub: 4, happiness: 0 },
  great: { id: 'great', name: 'Great', costPerSub: 6, happiness: 0.6 },
};
/** The support level a new game (and every older save) starts with. */
export const DEFAULT_SUPPORT_LEVEL: SupportLevel = 'good';

// Switching (customers.ts; sales.stepSales applies it) -----------------------------

/**
 * Daily share of a lit street's aware households inside its target (the
 * gap) that switch, at the default lineup's deal (dealFactor 1), before word
 * of mouth, campaigns and the intro promo. Round 4b's ramp was 1/550 x (1 +
 * marketing boost) on the whole gap. Round 4c/4d tuning: 1/450 -> 1/525:
 * with happy customers' word of mouth (HAPPY_SCORE_MIN) streets filled too
 * fast (the Seed round broke even around month 10 and passed ~70% of the
 * town); at 1/525 SMART's areas lit 3-5 years sit at 40-55% take.
 * Marketing mix: 1/525 -> 1/1000 without marketing. The marketing budget now buys the rest
 * (MARKETING_SWITCH_MAX): about $2 a home a month brings a street that knows you back to
 * about 1/525, so a well-run company still reaches 40-55% in 3-5 years, and one that spends
 * nothing gets there clearly later. At 1/525 for everybody, no budget could make a difference.
 */
export const SWITCH_BASE_PER_DAY = 1 / 1000;
/**
 * dealFactor = clamp(1 + SWITCH_PER_ADVANTAGE x (deal advantage - the
 * default lineup's), SWITCH_DEAL_MIN, SWITCH_DEAL_MAX): every 0.1 of
 * advantage over cable (customers.dealAdvantage, the take-weighted mean of
 * the demand segments' best advantage, the intro promo valued) above the
 * default lineup's speeds switching up by this x 10%.
 */
export const SWITCH_PER_ADVANTAGE = 3;
export const SWITCH_DEAL_MIN = 0.2;
export const SWITCH_DEAL_MAX = 3;
/** Switching on a street speeds up by this x the share of its customers who are happy (neighbors recommend you). */
export const SWITCH_WOM_BOOST = 0.5;

// Awareness (customers.ts) ----------------------------------------------------------

/** Share of a street's households that know you the day it is lit (the crews, the door hangers). */
export const AWARENESS_ON_LIT = 0.15;
/** Daily awareness gain from time alone (neighbors' installs, the trucks): a += (1 - a) x this. */
export const AWARENESS_BASE_PER_DAY = 1 / 300;
/**
 * Marketing's daily awareness gain on every lit street, with diminishing
 * returns: AWARENESS_MARKETING_MAX_PER_DAY x m / (m +
 * AWARENESS_MARKETING_HALF_SAT_PER_PASSING x max(1, passings)), m =
 * marketingPerMonth (half its maximum at that many dollars per passing a month).
 */
export const AWARENESS_MARKETING_MAX_PER_DAY = 1 / 60;
export const AWARENESS_MARKETING_HALF_SAT_PER_PASSING = 3;
/** Word of mouth: daily awareness gain on a street = this x the share of its customers who are happy (x REFERRAL_WOM_MULTIPLIER with referral credits on). */
export const AWARENESS_WOM_PER_DAY = 1 / 90;

// Neighborhood campaigns (customers.ts) -------------------------------------------

/**
 * A campaign costs this per lit unit not signed up in the cabinet's area when bought ... Round 4c/4d tuning: 12 -> 20 with
 * CAMPAIGN_SWITCH_BOOST 0.5 -> 1: a campaign pays in a freshly lit area (many unaware homes it reaches) and not in a
 * well-signed one (its few unsigned homes mostly not worth switching), quoted and realized (spec I.7).
 */
export const CAMPAIGN_COST_PER_UNIT = 20;
/** ... and at least this. */
export const CAMPAIGN_COST_MIN = 500;
/** Daily awareness gain in the area at full strength (a += (1 - a) x this x strength). */
export const CAMPAIGN_AWARENESS_PER_DAY = 1 / 25;
/** Days at full strength from the purchase ... */
export const CAMPAIGN_DAYS = 61;
/** ... then fading linearly to nothing over this many days (NeighborhoodCampaign.endDay = start + both). */
export const CAMPAIGN_FADE_DAYS = 61;
/** Switching in the area speeds up by this x the campaign's strength (door-to-door sales). Round 4c/4d tuning: 0.5 -> 1 (see CAMPAIGN_COST_PER_UNIT). */
export const CAMPAIGN_SWITCH_BOOST = 1;
/** No new campaign in an area until this many days after the last one there ended (NeighborhoodCampaign.cooldownUntil). */
export const CAMPAIGN_COOLDOWN_DAYS = 120;
/**
 * How a campaign turns out, rolled when it is bought: percent chance of each
 * result (mostly solid) ...
 */
export const CAMPAIGN_ODDS: Readonly<Record<MarketingOutcome, number>> = { flop: 5, weak: 20, solid: 60, hit: 15 };
/** ... and what it does to the campaign's strength, x 1000. The odds average exactly 1000, so campaigns are worth what they were before the roll. */
export const CAMPAIGN_RESULT_STRENGTH: Readonly<Record<MarketingOutcome, number>> = { flop: 500, weak: 750, solid: 1000, hit: 1500 };

// The marketing mix (marketing.ts) ----------------------------------------------------

/** One marketing channel's published character. Dollars are per month, per home passed (per home in town with `townWide`). */
export interface MarketingChannelSpec {
  id: ChannelId;
  name: string;
  /** One short plain line for the player: when to use it. */
  hint: string;
  /** Percent chance of each monthly result; sums to 100. */
  odds: Readonly<Record<MarketingOutcome, number>>;
  /** Paid per home in town, reached or not: worth little until you pass a good part of it. */
  townWide: boolean;
  /** Pull a dollar per home buys before returns diminish (1: the plain "effective dollar per home" the effects below count in). */
  value: number;
  /** Dollars per home at which its returns have halved (pull = value x d / (1 + d / this)). */
  halfAt: number;
  /** The town taste is rolled evenly within 1 +/- this. */
  tasteSpread: number;
  /** Dollars per home a month that wear it out halfway in the long run (wear settles at x^2 / (1 + x^2), x = dollars / this). */
  wearAt: number;
  /** What is left of it once fully worn out. */
  wearFloor: number;
  /** Days to wear out, and to recover at rest, most of the way. */
  wearDays: number;
}

/**
 * The five channels. Tuned with tuning/marketing.test.ts: the default mix at
 * about $2 a home pulls about 2 effective dollars, what $2 did when marketing
 * was one number; all of a budget on one channel pulls clearly less than a
 * spread, unless the town likes that channel.
 */
export const MARKETING_CHANNELS: readonly MarketingChannelSpec[] = [
  { id: 'hangers', name: 'Door hangers', hint: 'Cheap and steady. Best on newly lit streets.', odds: { flop: 5, weak: 20, solid: 65, hit: 10 }, townWide: false, value: 1.6, halfAt: 3, tasteSpread: 0.35, wearAt: 2.1, wearFloor: 0.6, wearDays: 120 },
  { id: 'mail', name: 'Postcards', hint: 'Average at everything. Very steady.', odds: { flop: 2, weak: 13, solid: 80, hit: 5 }, townWide: false, value: 1.2, halfAt: 7.5, tasteSpread: 0.25, wearAt: 5.3, wearFloor: 0.85, wearDays: 200 },
  { id: 'social', name: 'Social ads', hint: 'Up and down. Wears out fast.', odds: { flop: 20, weak: 25, solid: 30, hit: 25 }, townWide: false, value: 1.8, halfAt: 2.4, tasteSpread: 0.7, wearAt: 1.3, wearFloor: 0.3, wearDays: 45 },
  { id: 'radio', name: 'Local radio', hint: 'Reaches the whole town. Good once you pass a lot of it.', odds: { flop: 10, weak: 25, solid: 50, hit: 15 }, townWide: true, value: 2.2, halfAt: 4, tasteSpread: 0.6, wearAt: 3, wearFloor: 0.6, wearDays: 120 },
  { id: 'events', name: 'Town events', hint: 'Often flop, sometimes a big hit. Best with happy customers.', odds: { flop: 35, weak: 15, solid: 20, hit: 30 }, townWide: false, value: 1.2, halfAt: 3, tasteSpread: 0.55, wearAt: 2.2, wearFloor: 0.5, wearDays: 90 },
];
/** What a month's result does to a channel, x 1000 (its odds' average is divided out, so a typical month is worth the published value). */
export const MARKETING_RESULT_STRENGTH: Readonly<Record<MarketingOutcome, number>> = { flop: 250, weak: 650, solid: 1000, hit: 1800 };
/** Percent of the budget per channel in the default mix (a new game's, an older save's): the three that work in a small network. */
export const MARKETING_DEFAULT_MIX: Readonly<MarketingMix> = { hangers: 40, mail: 40, social: 20, radio: 0, events: 0 };
/** The hidden town taste drifts by at most this at each close (x 1000), inside its spread: what a player learned stays true for years. */
export const MARKETING_TASTE_DRIFT = 15;

/** Street fit of door hangers: this on a street lit up to HANGER_NEW_DAYS ago ... */
export const HANGER_FIT_NEW = 1.5;
/** ... falling evenly to this on one lit HANGER_OLD_DAYS ago or more. */
export const HANGER_FIT_OLD = 0.7;
export const HANGER_NEW_DAYS = 60;
export const HANGER_OLD_DAYS = 365;
/** Street fit of town events: EVENTS_FIT_BASE + EVENTS_FIT_HAPPY x the happy share of the street's customers (they bring their neighbors). */
export const EVENTS_FIT_BASE = 0.6;
export const EVENTS_FIT_HAPPY = 0.8;

/**
 * Marketing speeds up switching: 1 + MARKETING_SWITCH_MAX x p / (p +
 * MARKETING_SWITCH_HALF) on a street everybody knows you on, p its pull
 * (effective dollars per home a month), times the street's awareness (a
 * nudge only works on people who know you).
 */
export const MARKETING_SWITCH_MAX = 4.5;
export const MARKETING_SWITCH_HALF = 8;
/** Months of steady marketing lift the take-rate target by up to this share of itself (~5 points on a ~50% target) as long as customers are happy ... */
export const MARKETING_TARGET_LIFT = 0.1;
/** ... halfway at this pull ... */
export const MARKETING_BRAND_HALF = 2.5;
/** ... building up, and fading, over about this many days. */
export const MARKETING_BRAND_DAYS = 240;
/** Wear counts dollars over at least this many homes: a small first area does not wear a channel out. */
export const MARKETING_WEAR_MIN_HOMES = 250;

/**
 * Belle, who runs marketing when she is told to (autoMarketing.ts). Dollars a
 * month she tries; a customer is worth BELLE_CUSTOMER_MONTHS of what one
 * brings in, and she stops where the next dollars bring less than they cost.
 */
export const BELLE_SPEND_STOPS: readonly number[] = [0, 100, 200, 300, 400, 500, 750, 1_000, 1_500, 2_000, 3_000, 4_000, 6_000, 8_000, 10_000, 15_000, 20_000, 30_000, 50_000, 75_000, 100_000];
export const BELLE_CUSTOMER_MONTHS = 12;
/** She changes what she spends only when it leaves the company better off by this share of the dollars added or cut. */
export const BELLE_STEP_GAIN = 0.15;
/** She spends at most this share of the cash on hand a month. */
export const BELLE_CASH_SHARE = 0.1;
/** She moves money between channels only when at least this share of it would move. */
export const BELLE_SHIFT_SHARE = 0.2;
/** Fewest customers an area push must promise before she suggests it. */
export const BELLE_PUSH_MIN_CUSTOMERS = 3;
/** Months of budget one push she starts herself may cost at most; it is paid off before the next. */
export const BELLE_PUSH_MONTHS = 3;
/** She starts one only with this many times its price in cash. */
export const BELLE_PUSH_CASH = 3;
/** Things she did, kept for the Marketing window. */
export const BELLE_LOG_MAX = 12;

/** Closed months of marketing results kept. */
export const MARKETING_HISTORY_MONTHS = 24;
/** Closed months the report's averages and verdicts look back over. */
export const MARKETING_AVERAGE_MONTHS = 6;
/** Closed months a channel needs in them before it gets a verdict. */
export const MARKETING_VERDICT_MIN_MONTHS = 2;
/**
 * Verdicts by dollars per customer: a customer brings the price back at least this many times within the quotes' horizon
 * (marketing.customerWorth, CUSTOMER_QUOTE_MONTHS). `fair` at 1 is a campaign's `pays` line; dearer than that is `poor`.
 */
export const MARKETING_VERDICT_RETURN: Readonly<Record<'great' | 'good' | 'fair', number>> = { great: 4, good: 2, fair: 1 };
/** A quote trusts what n closed months showed about a channel by n / (n + this); the rest stays the published average. */
export const MARKETING_LEARN_MONTHS = 2;
/** A month shows something about a channel only when it got at least this many dollars per home (and MARKETING_READ_MIN in all). */
export const MARKETING_READ_PER_HOME = 0.1;
export const MARKETING_READ_MIN = 50;

// Referral credits (customers.ts) ---------------------------------------------------

/** Dollars off a month's bill for the referring customer and for the neighbor who joins: each referral signup costs 2 x this ('marketing'). */
export const REFERRAL_CREDIT = 25;
/** While referral credits are on, word of mouth (awareness and switching) is this many times as strong. */
export const REFERRAL_WOM_MULTIPLIER = 2;

// Happiness (customers.ts; sales churn reads it) ------------------------------------

/**
 * A customer's happiness score is the sum of its factors (0 for a customer
 * on Good support at the default prices with no recent trouble); its
 * regular churn is CHURN_MONTHLY_BASE x clamp(1 - score, HAPPY_CHURN_FLOOR,
 * CHURN_MONTHLY_MAX / CHURN_MONTHLY_BASE). Happy from HAPPY_SCORE_MIN up,
 * unhappy at UNHAPPY_SCORE_MAX or below, okay between. Round 4c/4d tuning:
 * HAPPY_SCORE_MIN 0.2 -> -0.2, so a customer on Good support at the default
 * prices with no recent trouble (score 0) is happy: at 0.2 nobody was happy
 * without Great support, word of mouth and referral credits did nothing,
 * and a lineup below the market (the good-deal bonus) was the only way to
 * make customers happy.
 */
export const HAPPY_SCORE_MIN = -0.2;
export const UNHAPPY_SCORE_MAX = -0.5;
/**
 * The happiest customers still churn at this share of CHURN_MONTHLY_BASE. Round 4c/4d tuning: 0.5 -> 0.7, so
 * Great support and a cheap lineup cannot halve churn (a cheaper lineup dominated); 0.7 -> 0.8 (second pass), so
 * Great support earns its keep by lifting customers out of an outage's unhappiness, not by trimming the churn of
 * customers with nothing to complain about: on networks with few outages it paid over a single year (spec I.7:
 * Great pays only with high outage exposure or long horizons).
 */
export const HAPPY_CHURN_FLOOR = 0.8;
/** Score lost per day without service in the recent past (outages within HAPPINESS_OUTAGE_MEMORY_DAYS of the last). */
export const HAPPINESS_PER_OUTAGE_DAY = 0.1;
/** Round 4c/4d tuning: 90 -> 180, so outages weigh on happiness long enough for support to matter where storms are frequent. */
export const HAPPINESS_OUTAGE_MEMORY_DAYS = 180;
/**
 * Score lost per share paid above the market's price for the tier
 * (TIER_DEFAULTS; a business: x SMB_MULTIPLIER_DEFAULT) beyond the premium
 * customers accept for fiber (HAPPINESS_MARKET_PREMIUM_TOLERATED). Round
 * 4b's CHURN_PRICE_SENSITIVITY (10: 10% over the market doubles churn),
 * moved into the score.
 */
export const HAPPINESS_PER_PRICE_OVER_MARKET = 10;
/**
 * Round 4c/4d fix (spec I.1: price is a real trade-off): the share above the
 * market's price customers pay without complaint (the market price is a
 * reference, not a cliff). At 0 every lineup above the defaults lost: 2%
 * over took customers out of happy (no word of mouth) and 5% made them
 * unhappy (churn x1.5), so a 5% premium cost 31-40% of five-year value and
 * 20% over went bust. With this tolerance a modest premium trades slower
 * switching and a lower ceiling for more per customer, while an overpriced
 * lineup (x1.2) still makes customers unhappy.
 */
export const HAPPINESS_MARKET_PREMIUM_TOLERATED = 0.08;
/** Share above cable's price a customer at the default price pays where cable runs its promo ((INCUMBENT_PRICE - promo price) / promo price). */
const CABLE_PROMO_PRICE = Math.max(1, INCUMBENT_PRICE - INCUMBENT_PROMO_DISCOUNT);
const CABLE_PROMO_SHARE = (INCUMBENT_PRICE - CABLE_PROMO_PRICE) / CABLE_PROMO_PRICE;
/**
 * Share above cable's local price for that kind of plan that customers
 * accept without minding (fiber is worth that much more to them): derived,
 * the default retention offer's (RETENTION_PERCENT_OFF off the default
 * price) share above cable's promo price, so that offer answers an
 * incumbent promo in full, as round 4b's RETENTION_CHURN_CUT of 1 did. At
 * most three quarters of the promo's share, so an ignored promo always
 * costs something. About 0.2 at today's values.
 */
export const HAPPINESS_CABLE_PREMIUM_TOLERATED = Math.min(
  (CABLE_PROMO_SHARE * 3) / 4,
  Math.max(0, (INCUMBENT_PRICE * (1 - RETENTION_PERCENT_OFF / 100) - CABLE_PROMO_PRICE) / CABLE_PROMO_PRICE),
);
/**
 * Score lost per share paid above cable's local price for the same kind of
 * plan (incumbent.incumbentPriceFor x the tier's default price /
 * INCUMBENT_PRICE), beyond the share paid above the market price and the
 * premium customers accept (HAPPINESS_CABLE_PREMIUM_TOLERATED): an
 * incumbent promo makes your customers there unhappy. Calibrated, not
 * guessed: a customer paying the default price where the incumbent runs its
 * promo cancels exactly INCUMBENT_PROMO_CHURN a month more than elsewhere
 * (round 4b's ignored-promo churn), so that constant keeps its meaning.
 * About 16.7 at today's values (the first guess 1.5, with no premium
 * accepted, made an ignored promo cost a fifth of round 4b's and a retention
 * offer answer under half of it).
 */
export const HAPPINESS_PER_PRICE_OVER_CABLE =
  CHURN_MONTHLY_BASE > 0 && CABLE_PROMO_SHARE - HAPPINESS_CABLE_PREMIUM_TOLERATED > 0
    ? INCUMBENT_PROMO_CHURN / CHURN_MONTHLY_BASE / (CABLE_PROMO_SHARE - HAPPINESS_CABLE_PREMIUM_TOLERATED)
    : 0;
/**
 * Score gained per share paid below the market's price for the tier (a good deal), at most HAPPINESS_GOOD_DEAL_MAX.
 * Round 4c/4d tuning: 2 -> 0.25. At 2 a lineup 17% below the defaults made every customer much happier (lower churn,
 * stronger word of mouth) on top of faster switching, and dominated; a cheaper lineup now pays mostly through switching.
 */
export const HAPPINESS_PER_PRICE_UNDER_MARKET = 0.25;
export const HAPPINESS_GOOD_DEAL_MAX = 0.4;
/** Score lost for a price step-up (a lock ending with a rise, a move to a dearer tier) within the last HAPPINESS_PRICE_STEP_MEMORY_DAYS. */
export const HAPPINESS_PRICE_STEP = 0.5;
export const HAPPINESS_PRICE_STEP_MEMORY_DAYS = 120;
/** Score lost for a customer who waited to be connected (its cabinet full or installs paused), for HAPPINESS_WAIT_MEMORY_DAYS after connecting. */
export const HAPPINESS_INSTALL_WAIT = 0.3;
export const HAPPINESS_WAIT_MEMORY_DAYS = 90;

// Quotes and the intro promo (customers.ts, sales.ts) ---------------------------------

/** Months the customers quotes (marketing, campaign, support, referrals) look ahead. */
export const CUSTOMER_QUOTE_MONTHS = 12;
/**
 * Round 4c/4d fix (spec I.4/I.6/I.7): the support level's quote
 * (customers.quoteSupport) looks this many months ahead, with the outages
 * the network's plant can expect (forecastCustomers' `outages`): Great
 * support pays where storms keep knocking customers out, and that shows only
 * over years (the support experiment's long horizon); over CUSTOMER_QUOTE_MONTHS
 * with no outage foreseen it never quoted as paying, so the advisor never
 * suggested it.
 */
export const SUPPORT_QUOTE_MONTHS = 36;
/**
 * Round 4c (spec C): the intro promo's signup boost (PROMO_SIGNUP_BOOST)
 * applies only on streets lit within this many months (a freshly lit area),
 * so a standing promo in a mature town discounts every signup for little.
 * Round 4c/4d tuning: 12 -> 6. A careful operator keeps lighting streets
 * until its last year, so at a year a "mature" town still held enough young
 * streets for a standing promo to pay its way there (spec C: it must pay only
 * in freshly lit or contested areas); half a year is still the whole ramp of
 * a newly lit street's first signups.
 */
export const PROMO_BOOST_YOUNG_MONTHS: number = 6;

// Storm economics (weather.ts, terrain.ts; spec D) ------------------------------------

/**
 * Round 4c/4d (spec D): a street's exposure is multiplied by 1 + this x its
 * canopy (terrain.canopyAt) on the zones STORM_CANOPY_ZONE counts: a
 * residential street fully under mature trees takes this many times more
 * storm damage on aerial cable than an open one (falling limbs are most of a
 * storm's damage to aerial plant). Underground cable is hit by its own small
 * chance times the same exposure. Round 4c/4d tuning: 6 -> 8 (with
 * STORM_AERIAL_DAMAGE_CHANCE 0.07 -> 0.04): tree-lined aerial streets cost
 * enough in storms that burying them pays back, while open ones see fewer
 * outages and stay aerial (spec D).
 */
export const STORM_EXPOSURE_CANOPY = 8;
/** Zones whose streets count their canopy (residential: old neighborhoods with street trees; rural streets count their woods through STORM_EXPOSURE_WOODED instead). */
export const STORM_CANOPY_ZONE: Readonly<Record<Zone, number>> = { downtown: 0, residential: 1, industrial: 0, rural: 0 };
/**
 * Round 4c/4d (spec D): an aerial repair under canopy costs 1 + this x the
 * street's canopy times the usual (a tree crew clears the fallen limbs and
 * more cable is replaced). Round 4c/4d tuning: 1 -> 2, so SMART's mix
 * beats all-aerial on 5-year value: all-aerial strings the tree-lined
 * streets SMART buries.
 */
export const REPAIR_CANOPY_SHARE = 2;
/**
 * ... and its days out are drawn from OUTAGE_DAYS_AERIAL_MIN + round(this x
 * canopy) (at most OUTAGE_DAYS_AERIAL_MAX) to OUTAGE_DAYS_AERIAL_MAX instead
 * of the whole range: the trees come off the lines first, so an outage there
 * lasts longer on average but never past the usual longest.
 */
export const OUTAGE_DAYS_CANOPY = 3;
/**
 * Round 4c/4d (spec D): the method choice (lifetimeMethodCost,
 * preferredMethod) counts a dollar spent up front this many times a dollar
 * of running costs: in a game where growth is bound by capital and lent
 * against revenue, money a bore takes would have passed more homes (about
 * four dollars of value at month 60 for one up front: DESIGN.md "What round
 * 4b could not reach"). Over BUILD_METHOD_HORIZON_YEARS of running costs,
 * burying is chosen when what it saves a year pays its extra cost back
 * within BUILD_METHOD_HORIZON_YEARS / this years. Round 4c/4d tuning: 3 ->
 * 1.5: at 3 the choice strung tree-lined residential streets aerial whose
 * storms then cost more than the bore (SMART's mix lost to all-underground
 * on a tuning town); at 1.5 they are buried (payback within 8 years) and
 * open blocks stay aerial.
 */
export const METHOD_UPFRONT_WEIGHT = 1.5;
/**
 * Months of a customer's margin (its price less the per-customer overhead)
 * the method choice counts for each cancellation an outage causes: its
 * place takes about this long to refill, and the refill pays a new install.
 */
export const LOST_CUSTOMER_MONTHS = 12;
/** Round 4c/4d (spec D, terrain.canopyAt): grove noise at or below this is an open street, no canopy ... */
export const CANOPY_LOW = 0.6;
/** ... and at or above CANOPY_LOW + this a street fully under trees (canopy 1). */
export const CANOPY_SPAN = 0.1;

// Growth advice (advisor.ts; spec I.6) --------------------------------------------------

/**
 * advisor.growthOptions: a lever (marketing, a campaign, referral credits) is
 * sensible when its cost per new customer is paid back by this many months
 * of what a customer brings (what a unit pays less overhead.perCustomerCost).
 * Marketing mix: 18 -> 12, the horizon of the quotes, a campaign's `pays` and the channels'
 * verdicts (marketing.customerWorth), so the advisor never recommends what the panel calls poor.
 */
export const GROWTH_PAYBACK_MONTHS = 12;
/**
 * advisor growCustomers: the marketing budget's last MARKETING_STEP is worth
 * cutting when what it saves per customer it loses is more than this many
 * times the payback a raise needs (GROWTH_PAYBACK_MONTHS of margin; the gap
 * keeps a cut and a raise from following each other).
 */
export const GROWTH_TRIM_FACTOR = 1.5;

// Bank health words (debt.bankHealth) --------------------------------------------------

/**
 * 'watch': compliant and passing both checks, but within this share of a
 * limit (leverage above (1 - this) x COVENANT_MAX_LEVERAGE, or coverage
 * below (1 + this) x COVENANT_MIN_COVERAGE). The advisor's
 * COVENANT_RISK_MARGIN is this value.
 */
export const BANK_WATCH_HEADROOM = 0.1;

// The internet circuit (internet.ts) ----------------------------------------------------
// Everything customers do leaves town over the circuits between the CO and
// the area's exchange. Peak use (every customer's evening use added up)
// against what the circuits carry; over it, evenings are slow and customers
// mind. The CO comes with one small circuit, so the first year plays as
// before; it fills around 300 customers.

/** What the circuit that comes with the CO carries (no rent, cannot be given up). */
export const INTERNET_INCLUDED_MBPS = 1_000;

/** One size of circuit for rent (internet.INTERNET_OFFERS order: small to big). */
export interface CircuitOffer {
  id: CircuitOfferId;
  provider: string;
  mbps: number;
  /** Whole dollars a month, from the day it is live. */
  rent: number;
  /** Whole dollars when ordered; never refunded. */
  setup: number;
  /** Days from the order to live. */
  days: number;
}

/**
 * A small circuit is the cheap next step; the big one costs a good three
 * times as much and carries ten times as much, so it wins once a town needs
 * several small ones.
 */
export const INTERNET_OFFERS: readonly CircuitOffer[] = [
  { id: 'gig1', provider: 'Pinecone Telephone', mbps: 1_000, rent: 700, setup: 1_000, days: 30 },
  { id: 'gig10', provider: 'Longhaul Networks', mbps: 10_000, rent: 2_400, setup: 5_000, days: 60 },
  { id: 'gig100', provider: 'Longhaul Networks', mbps: 100_000, rent: 8_500, setup: 25_000, days: 90 },
];
/** Rented circuits at once, those on order included. */
export const INTERNET_CIRCUITS_MAX = 5;

/** What one customer on each plan uses at the busiest hour of the evening in the first year (averaged over everyone on it: few use their plan's top speed at once) ... */
export const INTERNET_USE_MBPS: Readonly<Record<TierId, number>> = { fiber500: 2.5, fiber1g: 3, fiber2g: 4 };
/** ... growing by this share of it every year (more streaming, more devices). */
export const INTERNET_USE_GROWTH_PER_YEAR = 0.15;

/** Use at or above this share of what the circuits carry is "nearly full". */
export const INTERNET_NEARLY_FULL = 0.8;
/** Use this share over what the circuits carry is as slow as it gets; less over is proportionally less slow. */
export const INTERNET_WORST_OVER = 0.5;
/** Days for customers to go from content to fed up with the slowest evenings, and back (parts of it in proportion). */
export const INTERNET_STRAIN_DAYS = 60;
/** Happiness score lost to the slowest evenings: everyone is unhappy, no word of mouth, regular churn three times what it is at a score of 0. */
export const HAPPINESS_SLOW_INTERNET = 2;
/** internet.internetForecast: customers joining are projected at the pace of this many closed months. */
export const INTERNET_PACE_MONTHS = 3;

// Selling the company (buyout.ts) ------------------------------------------------------
// The way to win. Building everything lights 80% of a town in about nine
// years; only building what pays stops around 65-77%. The last homes stand
// alone on long streets and take five years more, so they raise the price
// instead of holding up the offer.

/** Share of the homes that exist today on lit streets for the town to count as lit. */
export const BUYOUT_LIT_SHARE = 0.8;
/** Month closes the business must pay for itself over (loan payments included, builds not). */
export const BUYOUT_FLOW_MONTHS = 3;
/**
 * What buyers pay, in tenths of a year's earnings (operating cash flow of the
 * last twelve closes): where each mood of the market pulls it. A hot market
 * pays nearly twice a cold one, so holding out is a bet.
 */
export const BUYOUT_MARKET_TENTHS: Readonly<Record<BuyoutMood, number>> = { hot: 130, steady: 100, cold: 70 };
/** The most it moves toward its mood in one close, and the wobble on top (tenths). */
export const BUYOUT_MARKET_STEP = 6;
export const BUYOUT_MARKET_WOBBLE = 2;
/** The lowest and highest it can stand at. */
export const BUYOUT_MARKET_RANGE = [60, 140] as const;
/** Closes a mood lasts: the fewest and the most. */
export const BUYOUT_MOOD_CLOSES = [6, 18] as const;
/** What a hot or a cold market turns into: the share of times it swings all the way over instead of settling. */
export const BUYOUT_CRASH_CHANCE = 0.5;
export const BUYOUT_REBOUND_CHANCE = 0.25;
/** This many more years of earnings for each of: every home lit, */
export const BUYOUT_BONUS_YEARS = 1;
/** this share of the homes passed buying, */
export const BUYOUT_TAKE_GOAL = 0.45;
/** this share of the customers happy, over the year. */
/** Towns the company runs. */
export const BUYOUT_REGION_GOAL = 2;
export const BUYOUT_HAPPY_GOAL = 0.9;
/** Days an offer stands (three month closes). */
export const BUYOUT_OPEN_DAYS = 92;
/** Days until the next offer after one was turned down or ran out. */
export const BUYOUT_AGAIN_DAYS = 180;

// ---------------------------------------------------------------------------
// The investor (investor.ts, raising.ts)
// Scripted players who build the whole town make 13-16% a year on the money
// the company starts with by their first offers, all of it counted. So an
// investor with half of it is about even with this promise in an ordinary
// market: ahead of it in a hot one, topped up by the owner in a cold one.

/** The yearly return the investor is promised on the money the company starts with, and the least they ever want: hundredths of a percent. */
export const INVESTOR_RETURN_BPS = 800;
/**
 * What they want on money to open another town: more for a bigger share of
 * what the company is worth, on all of that round. Owner decisions: different
 * rates for different amounts, never under 8%, in line with the company's
 * value, and good enough to compete with the bank (7-8%, paid back every
 * month). The steps are ours to tune. Each `share` is the most that rate is
 * for; the last is RAISE_VALUE_SHARE.
 */
export const RAISE_RATES = [
  { share: 0.25, bps: INVESTOR_RETURN_BPS },
  { share: 0.4, bps: 900 },
  { share: 0.5, bps: 1_000 },
] as const;
/** They put more in once every town is lit this far: near a sale, before a buyer comes. */
export const RAISE_LIT_SHARE = 0.6;
/** The least a round brings (a central office and a first area), and the steps above it. */
export const RAISE_MIN = 200_000;
export const RAISE_STEP = 50_000;
/** The most, as a share of what the company is worth. */
export const RAISE_VALUE_SHARE = 0.5;
/** The player always keeps at least this much of the company, hundredths of a percent. */
export const RAISE_OWNER_KEEPS_BPS = 2_500;

// ---------------------------------------------------------------------------
// Rivals over the years (rivals.ts)
// Months count from RivalsState.since: a new game's first day, or the day an
// older save was first opened with rivals in it, so nobody's company meets
// ten years of news at once. The first year is as it always was.
// ---------------------------------------------------------------------------

/** The cable company raises its price by this many dollars each January, from the second one on, at most this many times. */
export const CABLE_PRICE_STEP = 3;
export const CABLE_PRICE_STEPS_MAX = 10;
/** Its plan from each month on (INCUMBENT_DOWN_MBPS / INCUMBENT_UP_MBPS until the first). */
export const CABLE_UPGRADES = [
  { month: 30, downMbps: 600, upMbps: 35 },
  { month: 60, downMbps: 1_000, upMbps: 50 },
  { month: 96, downMbps: 2_000, upMbps: 200 },
] as const;
/**
 * What homes make of a rival's speed above cable's first plan (down and up),
 * against the same speed on fiber: it slows down when the neighbors come home.
 */
export const RIVAL_FAST_WORTH = 0.25;
/**
 * From this month the cable company sells two-year bundles (TV, phone and
 * internet) on streets without your fiber: this share of the homes a month,
 * up to the most. Light a street and it stops there, but the homes already
 * signed cannot leave until their two years are up.
 */
export const BUNDLE_START_MONTH = 18;
export const BUNDLE_SHARE_PER_MONTH = 0.02;
export const BUNDLE_SHARE_MAX = 0.35;
export const BUNDLE_MONTHS = 24;
/** What it costs to pay off one home's bundle so it can switch now (customers.setPayoffs). */
export const BUNDLE_PAYOFF_COST = 300;
/** Its service is poor: from this month, the chance a month that cable is down around one of your cabinets ... */
export const CABLE_DOWN_START_MONTH = 12;
export const CABLE_DOWN_CHANCE = 1 / 40;
/** ... and how much faster homes there switch that month. The better your own support, the more of them come. */
export const CABLE_DOWN_BOOST: Readonly<Record<SupportLevel, number>> = { basic: 1.3, good: 1.6, great: 2 };
/** Fewer homes than this still with others in the area is not news. */
export const CABLE_DOWN_NEWS_HOMES = 40;

/**
 * The wireless company puts up its tower in this span of months (each town
 * its own). Homes come to consider it over the next WIRELESS_KNOWN_MONTHS, up
 * to WIRELESS_REACH of them: the rest have a poor signal or never think of it.
 */
export const WIRELESS_ARRIVES = [30, 42] as const;
export const WIRELESS_KNOWN_MONTHS = 24;
export const WIRELESS_REACH = 0.6;
/** Its plan, and the faster one it has this many months after it came. No contract. */
export const WIRELESS_PRICE = 50;
export const WIRELESS_PLANS = [
  { month: 0, downMbps: 150, upMbps: 15 },
  { month: 48, downMbps: 300, upMbps: 30 },
] as const;
/** The satellite company, later: anywhere at all, but dearer. */
export const SATELLITE_ARRIVES = [66, 78] as const;
export const SATELLITE_KNOWN_MONTHS = 24;
export const SATELLITE_REACH = 0.3;
export const SATELLITE_PRICE = 65;
export const SATELLITE_DOWN_MBPS = 200;
export const SATELLITE_UP_MBPS = 20;
/** The most of a town's homes that go to each newcomer, over this many months; a street with your fiber loses them this much slower. */
export const NEWCOMER_SHARE_MAX: Readonly<Record<'wireless' | 'satellite', number>> = { wireless: 0.3, satellite: 0.12 };
export const NEWCOMER_SHARE_MONTHS = 48;
export const NEWCOMER_LIT_PACE = 0.4;

// ---------------------------------------------------------------------------
// More towns (towns.ts)
// ---------------------------------------------------------------------------

/** The towns on the same exchange as the first one, and the size of their maps in cells: a small, a middling and a big one. */
export const NEIGHBOR_TOWNS = [
  { id: 1, width: 80, height: 56 },
  { id: 2, width: 96, height: 64 },
  { id: 3, width: 112, height: 72 },
] as const;
/** A central office in another town: the building, its electronics and the line to the exchange. */
export const TOWN_OPEN_COST = 100_000;
/** What each town after the first adds to the office's costs a month. */
export const TOWN_SITE_PER_MONTH = 1_500;
