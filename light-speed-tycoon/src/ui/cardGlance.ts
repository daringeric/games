// What each map card shows at a glance (glance.ts pieces), built from the
// same quotes as the full card. tools.ts puts these on its CardModels; the
// full figures stay one key or tap away (floatingCard.ts).

import { CABINET_REACH_FT, SPLIT_RATIO } from '../sim/balance';
import { getFeed } from '../sim/feed';
import { getService } from '../sim/network';
import type { CabinetQuote, CableMethod, CableQuote, CableSpan, Cabinet, CoveragePreview, GameState, Parcel, SplitterQuote, StreetSegment } from '../sim/types';
import { formatFeet, formatMoney, formatNumber, formatPerFt } from './format';
import type { Funds } from './funding';
import { shortProblem } from './glance';
import type { Fact, Flag, Glance, Meter } from './glance';
import type { PictureId } from './pictures';

/** What pressing does next, as a picture and a word or two. */
export type Act = NonNullable<Glance['act']>;

export const METHOD_PIC: Record<CableMethod, PictureId> = { aerial: 'air', underground: 'ground' };
const METHOD_NAME: Record<CableMethod, string> = { aerial: 'Aerial', underground: 'Underground' };

const days = (n: number): string => `${formatNumber(n)}d`;
const daysFact = (min: number, max: number): Fact => ({
  pic: 'calendar',
  value: min === max ? formatNumber(min) : `${formatNumber(min)}–${formatNumber(max)}`,
  cap: 'days to build',
  label: `days until it is ready`,
});
const homesFact = (homes: number, later = 0, cap = 'homes passed'): Fact => ({
  pic: homes > 0 ? 'house' : 'houseNone',
  value: `+${formatNumber(homes)}`,
  cap,
  label: `${cap}${later > 0 ? `, ${formatNumber(later)} more to come` : ''}`,
});

export function cableGlance(method: CableMethod, quote: CableQuote, funds: Funds | undefined, act: Act | undefined): Glance {
  const fresh = quote.newSegments.length > 0;
  const flags: Flag[] = quote.reasons.map(shortProblem);
  const away = quote.wrongSideParcels.length;
  const far = quote.passingsAlong - quote.passingsInReach;
  if (far > 0) flags.push({ pic: 'cabinet', text: `${formatNumber(far)} need a cabinet`, tone: 'warn', detail: `${formatNumber(far)} homes are not within ${formatFeet(CABINET_REACH_FT)} of a cabinet yet` });
  if (away > 0) flags.push({ pic: 'houseNone', text: `${formatNumber(away)} face away`, tone: 'plain', detail: `${formatNumber(away)} buildings along here are served from another street` });
  if (quote.lines.some((l) => /rock/i.test(l.label))) flags.push({ pic: 'rock', text: 'Rock', tone: 'warn', detail: 'Rocky ground costs more to dig' });
  if (quote.stormRisk?.method === 'aerial' && quote.stormRisk.band === 'exposed') {
    flags.push({ pic: 'storm', text: 'Storms hit here', tone: 'warn', detail: `About ${formatMoney(quote.stormRisk.repairCostPerYear)} a year in storm repairs` });
  }
  const meters: Meter[] = [];
  if (fresh) {
    meters.push({ kind: 'cost', cpp: quote.cpp, band: quote.cppBand });
    if (funds) meters.push({ kind: 'cash', before: funds.cash, after: funds.cash - quote.cost });
  }
  return {
    pic: METHOD_PIC[method],
    name: METHOD_NAME[method],
    big: fresh ? formatMoney(quote.cost) : '–',
    tone: quote.ok ? 'plain' : 'bad',
    facts: fresh
      ? [
          homesFact(quote.passingsAlong, quote.passingsFuture),
          daysFact(quote.permitDaysMin + quote.constructDays, quote.permitDaysMax + quote.constructDays),
          { pic: 'ruler', value: formatPerFt(quote.costPerFt).replace('/ft', ''), cap: 'per foot', label: `for ${formatFeet(quote.lengthFt)} of cable` },
        ]
      : [],
    meters,
    flags,
    act: quote.ok ? act : undefined,
  };
}

/** A cable tool with nothing to price: only why not. */
export function blockedGlance(method: CableMethod, reason: string): Glance {
  const problem = shortProblem(reason);
  return { pic: METHOD_PIC[method], name: METHOD_NAME[method], big: problem.text, tone: 'bad' };
}

export function coverageGlance(quote: CabinetQuote, preview: CoveragePreview, funds: Funds, act: Act | undefined): Glance {
  const flags: Flag[] = quote.reasons.map(shortProblem);
  if (preview.buildOutCost > 0) flags.push({ pic: 'air', text: `${formatMoney(preview.buildOutCost)} cables it all`, tone: 'plain', detail: `Cabling every street in reach costs about ${formatMoney(preview.buildOutCost)} more` });
  if (preview.passingsServedElsewhere > 0) {
    flags.push({ pic: 'cabinet', text: `${formatNumber(preview.passingsServedElsewhere)} already covered`, tone: 'plain', detail: 'Another cabinet serves those homes' });
  }
  return {
    pic: 'cabinet',
    name: 'Cabinet',
    big: formatMoney(quote.cost),
    tone: quote.ok ? 'plain' : 'bad',
    facts: [homesFact(preview.passingsNow - preview.passingsServedElsewhere, preview.passingsFuture, 'new homes'), daysFact(quote.permitDays + quote.constructDays, quote.permitDays + quote.constructDays), { pic: 'splitter', value: formatNumber(preview.ports), cap: 'customer ports', label: 'customer ports' }],
    meters: [
      { kind: 'cost', cpp: preview.projectedCpp, band: preview.projectedCppBand },
      { kind: 'cash', before: funds.cash, after: funds.cash - quote.cost },
    ],
    flags,
    act: quote.ok ? act : undefined,
  };
}

export function splitterGlance(cabinet: Cabinet, quote: SplitterQuote, used: number, full: boolean, funds: Funds, act: Act | undefined): Glance {
  const flags: Flag[] = quote.reasons.map(shortProblem);
  if (full) flags.push({ pic: 'cabinetFull', text: 'Full', tone: 'bad', detail: 'Full: turning signups away' });
  return {
    pic: 'splitter',
    name: 'More ports',
    big: formatMoney(quote.cost),
    tone: quote.ok ? 'plain' : 'bad',
    facts: [
      { pic: 'join', value: `+${formatNumber(SPLIT_RATIO)}`, cap: 'customer ports', label: 'customer ports' },
      { pic: 'dots', value: `${formatNumber(quote.ponPortsUsedAfter)}/${formatNumber(quote.ponPorts)}`, cap: 'CO ports used', label: 'CO ports in use after this' },
    ],
    meters: [
      { kind: 'ports', used, capacity: cabinet.splitters * SPLIT_RATIO, after: quote.portsAfter },
      { kind: 'cash', before: funds.cash, after: funds.cash - quote.cost },
    ],
    flags,
    act: quote.ok ? act : undefined,
  };
}

/** Taking something out: what comes back, and who it hurts. */
export function removeGlance(name: string, refund: number, losing: number, passingsLost: number, problems: readonly string[], act: Act | undefined): Glance {
  const flags: Flag[] = problems.map(shortProblem);
  if (losing > 0) flags.push({ pic: 'leave', text: `${formatNumber(losing)} lose service`, tone: 'bad' });
  if (passingsLost > 0) flags.push({ pic: 'houseNone', text: `${formatNumber(passingsLost)} homes go dark`, tone: 'warn' });
  return {
    pic: 'trash',
    name,
    big: refund > 0 ? `+${formatMoney(refund)}` : 'No refund',
    tone: refund > 0 ? 'good' : 'bad',
    flags,
    act,
  };
}

export function coGlance(used: number, total: number, passings: number, act: Act): Glance {
  return {
    pic: 'co',
    name: 'Central office',
    big: `${formatNumber(used)}/${formatNumber(total)}`,
    tone: used >= total ? 'bad' : 'plain',
    facts: [{ pic: 'house', value: formatNumber(passings), cap: 'homes passed', label: 'homes passed' }],
    meters: [{ kind: 'dots', used, total }],
    act,
  };
}

export function cabinetGlance(state: GameState, cabinet: Cabinet, name: string, used: number, promoPrice: number | null, act?: Act): Glance {
  const service = getService(state);
  const flags: Flag[] = [];
  const live = cabinet.stage === 'live';
  const joined = service.activeCabinets.has(cabinet.id);
  const dark = getFeed(state).dark.has(cabinet.id);
  const full = state.sales.fullCabinets.includes(cabinet.id);
  if (live && !joined) flags.push({ pic: 'noLink', text: 'No cable to CO', tone: 'bad', detail: 'Lay cable from here back to the CO to light it' });
  if (dark) flags.push({ pic: 'down', text: 'Cable is down', tone: 'bad', detail: 'Dark until the crew repairs the cable to the CO' });
  if (full) flags.push({ pic: 'cabinetFull', text: 'Full: add a splitter', tone: 'bad', detail: 'Full: turning signups away. Add a splitter for more customers' });
  if (promoPrice !== null) flags.push({ pic: 'megaphone', text: `Cable: ${formatMoney(promoPrice)}/mo`, tone: 'warn', detail: 'The cable company is running a promo here' });
  const coverage = service.cabinetCoverage.get(cabinet.id);
  const capacity = cabinet.splitters * SPLIT_RATIO;
  return {
    pic: live ? (full ? 'cabinetFull' : 'cabinet') : 'cone',
    name,
    big: !live ? days(cabinet.stageDaysLeft) : !joined || dark ? 'Dark' : full ? 'Full' : 'Lit',
    tone: !live ? 'plain' : !joined || dark || full ? 'bad' : 'good',
    facts: coverage && live ? [{ pic: 'house', value: formatNumber(coverage.passings), cap: 'homes passed', label: 'homes passed' }] : [],
    meters: live ? [{ kind: 'ports', used, capacity }] : [],
    flags,
    act,
  };
}

export function streetGlance(state: GameState, segment: StreetSegment, span: CableSpan | undefined, aerialPerFt: number | null, undergroundPerFt: number | null, exposed: boolean, act: Act | undefined): Glance {
  const flags: Flag[] = [];
  if (segment.rock) flags.push({ pic: 'rock', text: 'Rock', tone: 'warn', detail: 'Rocky ground costs more to dig' });
  if (exposed) flags.push({ pic: 'storm', text: 'Storms hit here', tone: 'warn' });
  if (!span) {
    return {
      pic: 'houseNone',
      name: segment.name,
      big: 'No fiber',
      meters: [
        {
          kind: 'compare',
          unit: 'a foot',
          options: [
            { pic: 'air', label: 'aerial', value: aerialPerFt, text: aerialPerFt === null ? '' : formatPerFt(aerialPerFt), none: 'No poles' },
            { pic: 'ground', label: 'underground', value: undergroundPerFt, text: undergroundPerFt === null ? '' : formatPerFt(undergroundPerFt) },
          ],
        },
      ],
      flags,
    };
  }
  const service = getService(state);
  const carrying = getFeed(state).carrying.has(segment.id);
  const base = { pic: METHOD_PIC[span.method], name: segment.name, act } as const;
  if (span.stage !== 'live') {
    return { ...base, pic: span.method === 'aerial' ? 'crew' : 'digger', big: days(span.stageDaysLeft), facts: [{ pic: span.stage === 'permitting' ? 'clock' : 'cone', value: span.stage !== 'permitting' ? 'Building' : span.method === 'aerial' ? 'Make-ready' : 'Permit', cap: span.stage !== 'permitting' ? 'crew at work' : span.method === 'aerial' ? 'waiting on the utility' : 'waiting on city', label: '' }], flags };
  }
  if (span.outage) {
    return { ...base, pic: 'down', big: 'Down', tone: 'bad', facts: [{ pic: 'wrench', value: formatNumber(span.outage.daysLeft), cap: 'days to repair', label: 'days to repair' }, { pic: 'cash', value: formatMoney(span.outage.repairCost), cap: 'repair cost', label: 'to repair' }], flags };
  }
  if (span.conversion) flags.unshift({ pic: 'digger', text: `Burying: ${days(span.conversion.stageDaysLeft)}`, tone: 'plain' });
  if (!service.connectedSegments.has(segment.id)) return { ...base, pic: 'noLink', big: 'Not joined', tone: 'bad', flags: [{ pic: 'co', text: 'No path to CO', tone: 'bad' }, ...flags] };
  if (!carrying) return { ...base, big: service.litSegments.has(segment.id) ? 'Dark' : 'Unlit', tone: service.litSegments.has(segment.id) ? 'bad' : 'warn', flags: service.litSegments.has(segment.id) ? flags : [{ pic: 'cabinet', text: 'Needs a cabinet', tone: 'warn' }, ...flags] };
  return { ...base, big: service.litSegments.has(segment.id) ? 'Lit' : 'Feeds a cabinet', tone: 'good', flags };
}

const BUILDING: Record<Parcel['kind'], { none: PictureId; ready: PictureId; customer: PictureId }> = {
  home: { none: 'houseNone', ready: 'house', customer: 'houseCustomer' },
  mdu: { none: 'towerNone', ready: 'tower', customer: 'towerCustomer' },
  smb: { none: 'shopNone', ready: 'shop', customer: 'shopCustomer' },
};

export function buildingGlance(parcel: Parcel, street: string, passed: boolean, subscribed: number, dark: boolean): Glance {
  const pics = BUILDING[parcel.kind];
  const flags: Flag[] = dark ? [{ pic: 'down', text: 'Cable is down', tone: 'bad' }] : [];
  const meters: Meter[] = parcel.kind === 'mdu' && passed ? [{ kind: 'ports', used: subscribed, capacity: parcel.units }] : [];
  return {
    pic: subscribed > 0 ? pics.customer : passed ? pics.ready : pics.none,
    name: street,
    big: subscribed > 0 ? 'Customer' : passed ? 'Ready' : 'No fiber',
    tone: subscribed > 0 ? 'good' : 'plain',
    facts: parcel.kind === 'mdu' && !passed ? [{ pic: 'people', value: formatNumber(parcel.units), cap: 'apartments', label: 'apartments' }] : [],
    meters,
    flags,
  };
}
