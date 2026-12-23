// The span panel, opened by clicking a live cable span with the inspect tool:
// how long it is, what it cost, its pole rent and how exposed its street is as
// pictures and figures; whether it is out of service or being rebuilt as a
// flag; a year of repairs overhead and underground as two bars; and for
// aerial spans the button that rebuilds it underground (convertSpan) at
// quoteConvert's price, with the cash it leaves, or why it cannot. Every other
// fact (the storms that hit it, outages, dates, the permit) is behind
// "Details". A non-modal dialog like the OLT panel: the map
// keeps running behind it; Esc, a map press (routed by MapControls) or the
// close button shuts it.
//
// spanPanelModel is the pure part (unit-tested and driven over a frozen
// game in purity.test.ts); SpanPanel renders it and updates in place.

import { formatDate } from '../sim/calendar';
import { outageImpact, quoteConvert } from '../sim/network';
import { polesOnSegment } from '../sim/streets';
import type { CableMethod, CableSpan, Command, CommandResult, GameState, SpanId, StormRisk } from '../sim/types';
import { stormAreaName, stormLabel, stormRisk } from '../sim/weather';
import { METHOD_PIC } from './cardGlance';
import { el, setText } from './dom';
import type { News } from './events';
import { cashAfterRow, creditHint, fundsOf } from './funding';
import { METHOD_LABEL, formatDayRange, formatFeet, formatMoney, formatStage, plural } from './format';
import { cashMeterEl, compareEl, factEl, pic, shortProblem } from './glance';
import type { Fact, Flag } from './glance';
import { ICONS } from './icons';
import { detailsEl, ignoreOpeningTap, revealWhenOpened } from './mapPanel';
import './smallPanels.css';
import { TapFlag, refusalNews, sentences } from './tapFlag';
import { EXPOSURE_LABEL, exposureRow, outageText, rebuildText, spanPoleRent, stormRiskText, streetExposure } from './tools';
import type { CardRow } from './tools';

/** One storm that hit the span (newest first). */
export interface SpanStormEntry {
  /** "Mar 3, 2028" */
  when: string;
  /** "Major storm near Elm St & 3rd Ave: out of service now" */
  text: string;
}

/** Expected yearly exposure of the span as one method. */
export interface SpanRiskRow {
  method: CableMethod;
  label: string;
  /** "0.4/yr" */
  outages: string;
  /** "about $340 a year in repairs" */
  repairs: string;
  /** "$340/yr" (the table cell) */
  repairsShort: string;
  /** Expected repairs, dollars a year (the bar). */
  repairsPerYear: number;
  /** Days out of service: "1.6/yr" */
  daysOut: string;
  /** The span is this method today. */
  current: boolean;
}

export interface SpanRebuildModel {
  /** "Rebuild underground: $12,340" */
  label: string;
  ok: boolean;
  /** Why it cannot go ahead (quoteConvert's reasons); empty when ok. */
  reasons: string[];
  /** Permit, build, pole rent saved, repairs avoided, cash after. */
  rows: CardRow[];
  /** How the credit line could cover it when cash is short. */
  credit?: string;
  /** What the panel draws: cash now and after, how long it takes, what it saves. */
  cash: { before: number; after: number };
  facts: Fact[];
}

export interface SpanPanelModel {
  span: SpanId;
  /** "Cable on Elm St" */
  title: string;
  /** The street alone: "Elm St" */
  street: string;
  method: CableMethod;
  facts: CardRow[];
  /** The facts that lead, as pictures. */
  glance: Fact[];
  /** Red: out of service (with who is cut off); info: the underground rebuild under way. `short`: it in a few words. */
  status: { tone: 'danger' | 'info'; text: string; short: string }[];
  history: SpanStormEntry[];
  risk: SpanRiskRow[];
  /** Aerial spans: the rebuild-underground action. Null for underground spans. */
  rebuild: SpanRebuildModel | null;
}

function outagesText(n: number): string {
  if (n <= 0) return 'none';
  if (n < 0.1) return 'under 0.1/yr';
  return `${(Math.round(n * 10) / 10).toFixed(1)}/yr`;
}

function daysText(n: number): string {
  if (n <= 0) return 'none';
  if (n < 0.1) return 'under 0.1/yr';
  return `${(Math.round(n * 10) / 10).toFixed(1)}/yr`;
}

function riskRow(method: CableMethod, risk: StormRisk, current: CableMethod): SpanRiskRow {
  return {
    method,
    label: METHOD_LABEL[method],
    outages: outagesText(risk.outagesPerYear),
    repairs: stormRiskText(risk.repairCostPerYear),
    repairsShort: risk.repairCostPerYear < 1 ? 'under $1/yr' : `${formatMoney(risk.repairCostPerYear)}/yr`,
    repairsPerYear: risk.repairCostPerYear,
    daysOut: daysText(risk.outageDaysPerYear),
    current: method === current,
  };
}

function capitalize(text: string): string {
  return text.length > 0 ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text;
}

/** The storms in the log that damaged this span, newest first. */
function stormHistory(state: GameState, span: CableSpan): SpanStormEntry[] {
  const out: SpanStormEntry[] = [];
  for (let i = state.weather.storms.length - 1; i >= 0; i--) {
    const storm = state.weather.storms[i];
    if (!storm || !storm.spans.includes(span.id)) continue;
    const now = span.outage?.storm === storm.id ? ': out of service now' : '';
    out.push({ when: formatDate(storm.day), text: `${capitalize(stormLabel(storm.severity))} near ${stormAreaName(state.city, storm)}${now}` });
  }
  return out;
}

/** Everything the span panel shows for `spanId`, or null when there is no such live span. Pure. */
export function spanPanelModel(state: GameState, spanId: SpanId): SpanPanelModel | null {
  const span = state.network.spans.find((s) => s.id === spanId);
  const segment = span ? state.city.segments[span.segment] : undefined;
  if (!span || !segment || span.stage !== 'live') return null;

  const poles = polesOnSegment(segment);
  const facts: CardRow[] = [
    { label: 'Cable', value: `${METHOD_LABEL[span.method]}, ${formatStage(span.stage, span.stageDaysLeft).toLowerCase()}` },
    { label: 'Length', value: formatFeet(segment.lengthFt) },
    { label: 'In service since', value: span.liveDay === null ? '–' : formatDate(span.liveDay) },
    { label: 'Paid', value: formatMoney(span.cost) },
    span.method === 'aerial'
      ? { label: 'Pole rent', value: `${formatMoney(spanPoleRent(state, span))}/mo`, sub: plural(poles, 'pole') }
      : { label: 'Pole rent', value: 'None', tone: 'muted' },
    exposureRow(state, segment.id),
  ];

  const exposure = streetExposure(state, segment.id);
  const glance: Fact[] = [
    { pic: 'ruler', value: formatFeet(segment.lengthFt), cap: 'length', label: 'long' },
    { pic: 'coin', value: formatMoney(span.cost), cap: 'you paid', label: 'paid for it' },
    span.method === 'aerial' ? { pic: 'pole', value: `${formatMoney(spanPoleRent(state, span))}/mo`, cap: 'pole rent', label: `pole rent, ${plural(poles, 'pole')}` } : { pic: 'noPoles', value: '$0', cap: 'pole rent', label: 'no poles underground' },
    { pic: exposure === 'sheltered' ? 'shield' : 'storm', value: EXPOSURE_LABEL[exposure], cap: 'to storms', label: 'to storms', ...(exposure === 'exposed' ? { tone: 'bad' as const } : {}) },
  ];

  const status: SpanPanelModel['status'] = [];
  const outage = outageText(state, span);
  if (outage) status.push({ tone: 'danger', text: outage, short: `Down for ${plural(span.outage?.daysLeft ?? 0, 'day')}` });
  const rebuilding = rebuildText(span);
  if (rebuilding) status.push({ tone: 'info', text: `Being rebuilt underground: ${rebuilding.toLowerCase()}. The aerial cable serves until then.`, short: `Going under: ${plural(Math.max(0, span.conversion?.stageDaysLeft ?? 0), 'day')}` });

  const risk = [riskRow('aerial', stormRisk(state, segment, 'aerial'), span.method), riskRow('underground', stormRisk(state, segment, 'underground'), span.method)];

  let rebuild: SpanRebuildModel | null = null;
  if (span.method === 'aerial') {
    const quote = quoteConvert(state, span.id);
    const funds = fundsOf(state);
    rebuild = {
      label: `Rebuild underground: ${formatMoney(quote.cost)}`,
      ok: quote.ok,
      reasons: quote.reasons,
      rows: [
        { label: 'Permit', value: formatDayRange(quote.permitDaysMin, quote.permitDaysMax) },
        { label: 'Build', value: plural(quote.constructDays, 'day') },
        { label: 'Pole rent saved', value: `${formatMoney(quote.poleRentSaved)}/mo` },
        { label: 'Repairs avoided', value: quote.repairsAvoidedPerYear > 0 ? `about ${formatMoney(quote.repairsAvoidedPerYear)} a year` : 'little', sub: 'expected' },
        {
          label: 'Street exposure',
          value: EXPOSURE_LABEL[quote.exposure],
          ...(quote.exposure === 'exposed' ? { tone: 'exposed' as const, sub: 'where burying pays most' } : {}),
        },
        cashAfterRow(funds, quote.cost),
      ],
      credit: quote.ok ? undefined : creditHint(funds, quote.cost),
      cash: { before: funds.cash, after: funds.cash - quote.cost },
      facts: [
        { pic: 'calendar', value: formatDayRange(quote.permitDaysMin + quote.constructDays, quote.permitDaysMax + quote.constructDays), cap: 'to rebuild', label: 'for the permit and the digging' },
        { pic: 'pole', value: `+${formatMoney(quote.poleRentSaved)}/mo`, cap: 'rent saved', label: 'pole rent saved', tone: 'good' },
      ],
    };
  }

  return {
    span: span.id,
    title: `Cable on ${segment.name}`,
    street: segment.name,
    method: span.method,
    facts,
    glance,
    status,
    history: stormHistory(state, span),
    risk,
    rebuild,
  };
}

/** "37 subscribers cut off" for a toast, or ''. */
function cutOffNote(state: GameState, span: SpanId): string {
  const { subscribers } = outageImpact(state, span);
  return subscribers > 0 ? ` (${plural(subscribers, 'subscriber')} still cut off until repairs finish)` : '';
}

export interface SpanPanelDeps {
  /** The game in play when the button is pressed. */
  getState(): GameState;
  dispatch(cmd: Command): CommandResult;
  toast(message: string, ok: boolean, news?: News): void;
  /** Called whenever the panel opens (MapControls closes the other map panels: one shows at a time). */
  onOpen?(): void;
}

let panelIds = 0;

export class SpanPanel {
  readonly root: HTMLElement;
  private readonly picture = el('span', { class: 'span-pic' });
  private readonly street = el('span');
  private readonly glance = el('div', { class: 'facts span-glance' });
  private readonly danger = new TapFlag('span-danger');
  private readonly info = new TapFlag('span-info');
  private readonly compare = el('div', { class: 'span-compare' });
  private readonly facts: HTMLElement;
  private readonly history: HTMLUListElement;
  private readonly historyEmpty: HTMLElement;
  private readonly risk: HTMLTableSectionElement;
  private readonly rebuildBox: HTMLElement;
  private readonly rebuildGlance = el('div', { class: 'span-rebuild-glance' });
  private readonly rebuildDetails: HTMLElement;
  private readonly rebuildRows: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly price = el('span', { class: 'num' });
  private readonly blocked = new TapFlag('span-blocked');
  private readonly underground: HTMLElement;
  private readonly opened: () => void;
  private spanId: SpanId | null = null;
  private game: GameState | null = null;
  private key = '';
  private parts: Record<string, string> = {};

  constructor(private readonly deps: SpanPanelDeps) {
    const titleId = `span-panel-title-${++panelIds}`;
    const close = el('button', {
      class: 'btn icon-btn span-close',
      html: ICONS.close,
      attrs: { type: 'button', 'aria-label': 'Close span panel' },
      on: { click: () => this.close() },
    });
    // Built once and updated in place (the clock runs behind a non-modal
    // panel): a rebuild every game day would drop focus and lose clicks.
    this.facts = el('dl', { class: 'span-facts' });
    this.history = el('ul', { class: 'span-history', attrs: { 'data-testid': 'span-history' } });
    this.historyEmpty = el('p', { class: 'span-empty', text: 'No storm has damaged it in the last two years.' });
    this.risk = el('tbody');
    const riskTable = el('table', { class: 'span-risk', attrs: { 'data-testid': 'span-risk' } }, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: 'As', attrs: { scope: 'col' } }),
          el('th', { text: 'Outages', attrs: { scope: 'col' } }),
          el('th', { text: 'Days out', attrs: { scope: 'col' } }),
          el('th', { text: 'Repairs', attrs: { scope: 'col' } }),
        ]),
      ]),
      this.risk,
    ]);
    this.button = el(
      'button',
      {
        class: 'btn span-convert',
        attrs: { type: 'button', 'data-testid': 'span-convert' },
        on: { click: () => this.convert() },
      },
      [pic('ground'), el('span', { text: 'Rebuild underground' }), el('span', { class: 'visually-hidden', text: ': ' }), this.price],
    );
    this.rebuildBox = el('div', { class: 'span-rebuild' }, [this.button, this.rebuildGlance, this.blocked.root]);
    this.rebuildRows = el('dl', { class: 'span-facts span-rebuild-rows' });
    this.rebuildDetails = el('div', { class: 'span-rebuild' }, [el('h3', { class: 'span-sub', text: 'Rebuild underground' }), this.rebuildRows]);
    this.underground = el('p', { class: 'span-empty', text: 'Underground: no pole rent, and storms rarely reach it (an excavator can still cut it).' });
    const more = detailsEl('span-details', [
      this.facts,
      el('h3', { class: 'span-sub', text: 'Storm history' }),
      this.history,
      this.historyEmpty,
      el('h3', { class: 'span-sub', text: 'Expected storm damage' }),
      riskTable,
      this.rebuildDetails,
      this.underground,
    ]);
    const body = el('div', { class: 'span-body' }, [
      this.danger.root,
      this.info.root,
      this.glance,
      el('h3', { class: 'span-sub span-compare-title' }, [pic('wrench'), 'Repairs a year']),
      this.compare,
      this.rebuildBox,
      more,
    ]);
    this.root = el(
      'section',
      {
        class: 'span-panel pill-card',
        attrs: { role: 'dialog', 'aria-labelledby': titleId, 'data-testid': 'span-panel', tabindex: '-1', hidden: '' },
      },
      [
        el('header', { class: 'span-head' }, [
          this.picture,
          el('h2', { class: 'span-title', attrs: { id: titleId } }, [el('span', { class: 'visually-hidden', text: 'Cable on ' }), this.street]),
          close,
        ]),
        body,
      ],
    );
    revealWhenOpened(more, this.root);
    this.opened = ignoreOpeningTap(this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** The span shown, or null when closed. */
  get span(): SpanId | null {
    return this.isOpen ? this.spanId : null;
  }

  open(state: GameState, span: SpanId): void {
    this.deps.onOpen?.();
    this.spanId = span;
    this.root.hidden = false;
    this.opened();
    this.update(state, true);
    if (this.isOpen) this.root.focus({ preventScroll: true });
  }

  close(): void {
    this.root.hidden = true;
  }

  /** Refresh while open; touches the DOM only for what changed, and never replaces the button. Closes when the span is gone. */
  update(state: GameState, force = false): void {
    if (!this.isOpen || this.spanId === null) return;
    const key = [state.network.version, state.day, state.weather.nextStormId, state.finance.cash, state.debt.credit.balance, state.debt.covenant.stage].join('|');
    if (!force && state === this.game && key === this.key) return;
    this.game = state;
    this.key = key;
    const model = spanPanelModel(state, this.spanId);
    if (!model) {
      this.close();
      return;
    }
    this.render(model);
  }

  /** Run `draw` only when `value` changed since the last render of `part`. */
  private changed(part: string, value: unknown): boolean {
    const text = JSON.stringify(value);
    if (this.parts[part] === text) return false;
    this.parts[part] = text;
    return true;
  }

  private render(model: SpanPanelModel): void {
    setText(this.street, model.street);
    this.root.dataset.method = model.method;
    if (this.changed('method', model.method)) this.picture.replaceChildren(pic(METHOD_PIC[model.method], 'pic-big', METHOD_LABEL[model.method]));
    if (this.changed('glance', model.glance)) this.glance.replaceChildren(...model.glance.map(factEl));
    if (this.changed('facts', model.facts)) this.facts.replaceChildren(...model.facts.map(factRow));
    for (const [tone, tap] of [['danger', this.danger], ['info', this.info]] as const) {
      const s = model.status.find((x) => x.tone === tone);
      const flag: Flag | null = s ? { pic: tone === 'danger' ? 'down' : 'digger', text: s.short, tone: tone === 'danger' ? 'bad' : 'plain', detail: s.text } : null;
      tap.set(flag);
    }
    if (this.changed('history', model.history)) {
      this.history.replaceChildren(
        ...model.history.map((h) => el('li', {}, [el('span', { class: 'span-when', text: h.when }), el('span', { class: 'span-what', text: h.text })])),
      );
    }
    this.history.hidden = model.history.length === 0;
    this.historyEmpty.hidden = model.history.length > 0;
    if (this.changed('risk', model.risk)) {
      this.risk.replaceChildren(
        ...model.risk.map((r) =>
          el('tr', { class: r.current ? 'is-current' : '' }, [
            el('th', { text: r.current ? `${r.label} (now)` : r.label, attrs: { scope: 'row' } }),
            el('td', { text: r.outages }),
            el('td', { text: r.daysOut }),
            el('td', { text: r.repairsShort, attrs: { title: r.repairs } }),
          ]),
        ),
      );
    }
    if (this.changed('compare', model.risk)) {
      this.compare.replaceChildren(
        compareEl({
          kind: 'compare',
          unit: 'a year in repairs',
          options: model.risk.map((r) => ({ pic: METHOD_PIC[r.method], label: r.label.toLowerCase(), value: Math.round(r.repairsPerYear), text: formatMoney(r.repairsPerYear) })),
        }),
      );
    }
    const rebuild = model.rebuild;
    const rebuilding = model.status.some((x) => x.tone === 'info');
    this.rebuildBox.hidden = rebuild === null || rebuilding;
    this.rebuildDetails.hidden = rebuild === null;
    this.underground.hidden = rebuild !== null;
    if (rebuild) {
      if (this.changed('rebuildRows', rebuild.rows)) this.rebuildRows.replaceChildren(...rebuild.rows.map(factRow));
      setText(this.price, rebuild.label.slice(rebuild.label.indexOf('$')));
      if (this.button.disabled !== !rebuild.ok) this.button.disabled = !rebuild.ok;
      if (this.changed('rebuildGlance', [rebuild.cash, rebuild.facts])) {
        this.rebuildGlance.replaceChildren(cashMeterEl(rebuild.cash.before, rebuild.cash.after), el('div', { class: 'facts' }, rebuild.facts.map(factEl)));
      }
      const [first] = rebuild.reasons;
      this.blocked.set(first === undefined ? null : { ...shortProblem(first), detail: sentences([...rebuild.reasons, rebuild.credit ?? '']) });
    }
  }

  private convert(): void {
    const span = this.spanId;
    if (span === null) return;
    const state = this.deps.getState();
    const street = state.city.segments[state.network.spans.find((s) => s.id === span)?.segment ?? -1]?.name ?? 'the street';
    const result = this.deps.dispatch({ type: 'convertSpan', span });
    const after = this.deps.getState();
    if (result.ok) {
      const conversion = after.network.spans.find((s) => s.id === span)?.conversion;
      const timing = conversion ? `: city permit ${plural(conversion.stageDaysLeft, 'day')}, then ${plural(conversion.constructDays, 'day')} of digging` : '';
      this.deps.toast(`Underground rebuild ordered on ${street} for ${formatMoney(result.cost)}${timing}${cutOffNote(after, span)}`, true, {
        who: 'crew',
        mood: 'friendly',
        pic: 'digger',
        text: 'Going underground',
      });
    } else {
      this.deps.toast(result.reason, false, refusalNews(result.reason, 'crew'));
    }
    this.update(after, true);
  }
}

function factRow(row: CardRow): HTMLElement {
  const value = el('dd', { class: `num${row.tone ? ` tone-${row.tone}` : ''}`, text: row.value });
  if (row.sub) value.append(el('small', { class: 'span-sub-note', text: ` ${row.sub}` }));
  return el('div', { class: 'row' }, [el('dt', { text: row.label }), value]);
}
