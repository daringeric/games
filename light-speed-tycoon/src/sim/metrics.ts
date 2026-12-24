// Scorecard math shared by quotes, previews, reports and the UI: cost-per-
// passing bands and the KPIs derived from a closed month. Everything here is
// a pure function of its arguments; nothing is saved.
//
// Owner: sim-economy workstream (cppBand is implemented by the contract so the
// network and UI workstreams can use it from day one). Round 4 (sim-advisor):
// passingsWeightedRate; (integrator) REPAIR_TRAILING_MONTHS and trailingRepairs.

import { CPP_AMBER_MULTIPLIER, CPP_TARGET } from './balance';
import { MONTH_LENGTHS } from './calendar';
import type { CppBand, LedgerCategory, MonthlyReport } from './types';

/**
 * Color band for a cost per passing (dollars per unit passed):
 * green <= CPP_TARGET, amber <= CPP_TARGET x CPP_AMBER_MULTIPLIER, red above.
 * Non-finite or negative input is treated as red (it means "no passings").
 */
export function cppBand(cpp: number): CppBand {
  if (!Number.isFinite(cpp) || cpp < 0) return 'red';
  if (cpp <= CPP_TARGET) return 'green';
  if (cpp <= CPP_TARGET * CPP_AMBER_MULTIPLIER) return 'amber';
  return 'red';
}

/**
 * Cost per passing: lifetime outside-plant capex (Finance.capex.osp: cable incl.
 * fees and make-ready, cabinets, splitters) over units passed; null with
 * nothing passed. The one formula behind the report KPI and the HUD.
 */
export function costPerPassing(capexOsp: number, passings: number): number | null {
  return passings > 0 ? capexOsp / passings : null;
}

/** Ledger categories that are capital spend (or its refunds) rather than operating cash flow. */
export const CAPEX_CATEGORIES: readonly LedgerCategory[] = ['construction', 'equipment', 'install', 'refund'];

/**
 * Ledger categories that are financing rather than operating cash flow:
 * interest (and late fees), principal repaid, and money borrowed or put in by
 * an investor. Operating
 * cash flow excludes them (it is what the lender measures leverage and
 * coverage against); net cash flow (report.net) includes them.
 */
export const FINANCING_CATEGORIES: readonly LedgerCategory[] = ['interest', 'principal', 'loanProceeds', 'investment'];

/** KPIs derived from one closed month. Ratios are plain fractions; money is unrounded dollars. */
export interface ReportKpis {
  /** totals.revenue ?? 0. */
  revenue: number;
  /**
   * revenue / average subscribers over the month (stats.subscriberDays / days
   * in the month), so a month of fast growth or heavy churn is not skewed by
   * the month-end count; null when nobody was billed.
   */
  arpu: number | null;
  /** Cost per gross add: -(totals.marketing ?? 0) / stats.grossAdds; null when there were no gross adds. */
  cpga: number | null;
  /** stats.subscribers / passings; null when passings is 0. */
  takeRate: number | null;
  /** Cost per passing: stats.capexOsp / passings (lifetime OSP capex over current passings); null when passings is 0. */
  cpp: number | null;
  cppBand: CppBand | null;
  /** stats.capexConnect / stats.connectsTotal; null when nothing has connected yet. */
  costPerConnection: number | null;
  /** operatingCashFlow(report). */
  operatingCashFlow: number;
}

/**
 * Net cash flow excluding capital spend and financing: report.net minus the
 * totals of CAPEX_CATEGORIES and FINANCING_CATEGORIES (i.e. revenue -
 * overhead - pole rent - marketing - payroll - other; before interest, like
 * EBITDA). This is the "cash-flow positive" of the milestone and the tuning
 * targets, and the cash flow covenants are measured on. Works on v1-migrated
 * reports too (they have totals).
 */
export function operatingCashFlow(report: MonthlyReport): number {
  let excluded = 0;
  for (const category of CAPEX_CATEGORIES) excluded += report.totals[category] ?? 0;
  for (const category of FINANCING_CATEGORIES) excluded += report.totals[category] ?? 0;
  return report.net - excluded;
}

/**
 * Storm and dig-in repairs are one-off and lumpy (a storm month), so where a
 * month's flow stands for a lasting rate (the covenants' annual cash flow,
 * the runway's burn) they count at their total over this many trailing
 * closed months (a year) instead (round 4, integrator).
 */
export const REPAIR_TRAILING_MONTHS = 12;

/** Sum of the 'repair' totals (<= 0) of the last REPAIR_TRAILING_MONTHS closed months. */
export function trailingRepairs(reports: readonly MonthlyReport[]): number {
  let repairs = 0;
  for (let i = Math.max(0, reports.length - REPAIR_TRAILING_MONTHS); i < reports.length; i++) {
    repairs += (reports[i] as MonthlyReport).totals.repair ?? 0;
  }
  return repairs;
}

/** One group of passings (a building kind in an area) and the take rate that applies to it. */
export interface RatedPassings {
  /** Units passed in the group (>= 0). */
  units: number;
  /** The group's take rate, a fraction (a target from sales.targetTakeRate, or an actual one). */
  rate: number;
}

/**
 * Take rate weighted by passings: sum of units x rate over the groups, over
 * their units (groups with no units count for nothing); null when there are
 * no units. The advisor compares an area's actual take rate with its target
 * this way: the target per building kind (and incumbent price) weighted by
 * the units of each kind passed there (round 4).
 */
export function passingsWeightedRate(groups: readonly RatedPassings[]): number | null {
  let units = 0;
  let weighted = 0;
  for (const group of groups) {
    if (!(group.units > 0)) continue;
    units += group.units;
    weighted += group.units * group.rate;
  }
  return units > 0 ? weighted / units : null;
}

/**
 * Every KPI of a closed month, or null for a report without `stats` (one
 * migrated from a schemaVersion 1 save): the UI shows "-" for those months.
 */
export function reportKpis(report: MonthlyReport): ReportKpis | null {
  const stats = report.stats;
  if (!stats) return null;
  const revenue = report.totals.revenue ?? 0;
  const cpp = costPerPassing(stats.capexOsp, report.passings);
  return {
    revenue,
    arpu: stats.subscriberDays > 0 ? (revenue * (MONTH_LENGTHS[report.month - 1] ?? 30)) / stats.subscriberDays : null,
    // 0 - x, not -x: no marketing must read as 0, not -0.
    cpga: stats.grossAdds > 0 ? (0 - (report.totals.marketing ?? 0)) / stats.grossAdds : null,
    takeRate: report.passings > 0 ? stats.subscribers / report.passings : null,
    cpp,
    cppBand: cpp === null ? null : cppBand(cpp),
    costPerConnection: stats.connectsTotal > 0 ? stats.capexConnect / stats.connectsTotal : null,
    operatingCashFlow: operatingCashFlow(report),
  };
}
