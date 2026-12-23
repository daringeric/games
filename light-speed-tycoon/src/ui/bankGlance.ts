// The Bank's own glances, on top of the shared kit (glance.ts): the health
// gauge (a fuel gauge of the five steps from Good to No more borrowing, with a
// pointer and, for a preview, where the pointer was), a flag that opens to
// its whole sentence with a tap, and the before-and-after of a payment or a
// loan. The models are plain data (bank.test.ts); the classes draw them once
// and update in place, because the clock runs behind the Bank.

import { BANK_WATCH_HEADROOM, COVENANT_MAX_LEVERAGE, COVENANT_MIN_COVERAGE } from '../sim/balance';
import { healthLevel, stageAfterClose } from '../sim/debt';
import type { BankHealth, BankHealthLevel, CovenantMetrics, CovenantStage } from '../sim/types';
import type { Mood } from './cast';
import { el, setText } from './dom';
import { formatMoney } from './format';
import { factEl, pic } from './glance';
import type { Fact, Flag, GlanceTone } from './glance';
import { HEALTH_WORD } from './health';

// ---------------------------------------------------------------------------
// Pictures only the Bank needs, drawn like pictures.ts
// ---------------------------------------------------------------------------

const svg = (body: string) => `<svg viewBox="0 0 32 32" width="32" height="32" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

/** A life ring: emergency cash. */
const RING = svg(
  '<circle cx="16" cy="16" r="9.4" fill="none" stroke="#E8553A" stroke-width="7.4"/><circle cx="16" cy="16" r="9.4" fill="none" stroke="#FFFFFF" stroke-width="7.4" stroke-linecap="butt" stroke-dasharray="7.38 7.38" stroke-dashoffset="3.7"/><circle cx="16" cy="16" r="13" fill="none" stroke="#BE3D25" stroke-width="1.6"/><circle cx="16" cy="16" r="5.8" fill="none" stroke="#BE3D25" stroke-width="1.6"/>',
);
const LETTER = svg('<rect x="3" y="7" width="26" height="18.6" rx="2.6" fill="#CFC4FF"/><path d="M4 9.4l12 9 12-9" fill="none" stroke="#6547DB" stroke-width="2.6"/>');
const PENCIL = svg('<path d="M6 26l1.4-6L21 6.4a2.4 2.4 0 013.4 0l1.2 1.2a2.4 2.4 0 010 3.4L12 24.6z" fill="#F6B93B"/><path d="M6 26l1.4-6 4.6 4.6z" fill="#23303A"/><path d="M19 8.4l4.6 4.6" stroke="#D9951A" stroke-width="2.2"/>');

const own = (html: string, cls = '') => el('span', { class: `pic ${cls}`.trim(), html, attrs: { 'aria-hidden': 'true' } });
export const ringPic = (cls?: string): HTMLElement => own(RING, cls);
export const letterPic = (cls?: string): HTMLElement => own(LETTER, cls);
export const pencilPic = (cls?: string): HTMLElement => own(PENCIL, cls);

// ---------------------------------------------------------------------------
// The gauge
// ---------------------------------------------------------------------------

/** The gauge's five steps, left to right. */
export const GAUGE_STEPS: readonly BankHealthLevel[] = ['good', 'watch', 'warning', 'penalty', 'frozen'];

export interface GaugePoint {
  level: BankHealthLevel;
  /** Where the pointer stands, 0 (left, fine) to 1 (right, the worst). */
  at: number;
}

const STEP = 1 / GAUGE_STEPS.length;
/** How near a step's edge the pointer may come: never so near that it reads as the next step. */
const EDGE = 0.02;

/** `share` (0..1) of the way across a level's step. */
function within(level: BankHealthLevel, share: number): GaugePoint {
  return { level, at: GAUGE_STEPS.indexOf(level) * STEP + EDGE + Math.min(1, Math.max(0, share)) * (STEP - 2 * EDGE) };
}

/**
 * Where these figures stand on the gauge. Good and Watch move with the nearer
 * of the bank's two limits, so a preview shows even a small loan nudging the
 * pointer; the bank's own steps (from Warning on) stand mid-step.
 */
export function gaugePoint(level: BankHealthLevel, m: CovenantMetrics): GaugePoint {
  if (level !== 'good' && level !== 'watch') return within(level, 0.5);
  if (m.totalDebt <= 0) return within(level, 0);
  // Each check as a share of its limit (1: on it), and the share where Watch starts.
  const checks: [used: number, watch: number][] = [
    [m.leverage === null ? Infinity : m.leverage / COVENANT_MAX_LEVERAGE, 1 - BANK_WATCH_HEADROOM],
    [m.coverage === null ? 0 : m.coverage <= 0 ? Infinity : COVENANT_MIN_COVERAGE / m.coverage, 1 / (1 + BANK_WATCH_HEADROOM)],
  ];
  const share = (used: number, watch: number) => (level === 'good' ? used / watch : (used - watch) / (1 - watch));
  return within(level, Math.max(...checks.map(([used, watch]) => share(used, watch))));
}

/** The pointer for today's health; at the far end once the bank has asked for every loan back. */
export function healthPoint(health: Pick<BankHealth, 'level' | 'called' | 'metrics'>): GaugePoint {
  return health.called ? within('frozen', 1) : gaugePoint(health.level, health.metrics);
}

/** Where the pointer would go with figures `after` (a quote's): over a limit, the step the next month close brings. */
export function pointAfter(stage: CovenantStage, after: CovenantMetrics): GaugePoint {
  if (after.totalDebt <= 0) return within('good', 0);
  if (after.compliant) return gaugePoint(healthLevel(stage, after, true), after);
  const next = stageAfterClose(stage, false);
  return within(next === 'compliant' ? 'watch' : next, 0.5);
}

/** The banker's face for each step. */
export const HEALTH_MOOD: Readonly<Record<BankHealthLevel, Mood>> = { good: 'friendly', watch: 'thinking', warning: 'worried', penalty: 'worried', frozen: 'alarmed' };

const HUB = 100;
const RADIUS = 80;
const DEG_GAP = 1.6;

function arc(from: number, to: number): string {
  const p = (deg: number) => {
    const a = ((180 + deg) * Math.PI) / 180;
    return `${(HUB + RADIUS * Math.cos(a)).toFixed(1)} ${(HUB + RADIUS * Math.sin(a)).toFixed(1)}`;
  };
  return `M${p(from)}A${RADIUS} ${RADIUS} 0 0 1 ${p(to)}`;
}

const DIAL = `<svg viewBox="0 0 200 116">${GAUGE_STEPS.map((id, i) => `<path class="gauge-step gauge-${id}" d="${arc(i * 36 + (i > 0 ? DEG_GAP : 0), (i + 1) * 36 - (i < 4 ? DEG_GAP : 0))}"/>`).join('')}<path class="gauge-was" d="M100 100V34"/><path class="gauge-needle" d="M94 100L100 28l6 72z"/><circle class="gauge-hub" cx="100" cy="100" r="11"/></svg>`;

export class HealthGauge {
  readonly root: HTMLElement;
  private readonly needle: SVGElement;
  private readonly was: SVGElement;
  private readonly steps: SVGElement[];

  constructor(cls = '') {
    const dial = el('span', { class: 'gauge-dial', html: DIAL, attrs: { 'aria-hidden': 'true' } });
    this.root = el('div', { class: `gauge ${cls}`.trim(), attrs: { role: 'img' } }, [dial, pic('check', 'gauge-end'), pic('stop', 'gauge-end')]);
    const find = (q: string) => dial.querySelector<SVGElement>(q) as SVGElement;
    this.needle = find('.gauge-needle');
    this.was = find('.gauge-was');
    this.steps = [...dial.querySelectorAll<SVGElement>('.gauge-step')];
  }

  /** `from`: where the pointer was, drawn faint beside where it goes. */
  set(to: GaugePoint, from: GaugePoint | null = null): void {
    const turn = (p: GaugePoint) => `rotate(${(p.at * 180 - 90).toFixed(1)}deg)`;
    this.needle.style.transform = turn(to);
    if (from) this.was.style.transform = turn(from);
    this.root.classList.toggle('has-was', from !== null);
    const now = GAUGE_STEPS.indexOf(to.level);
    this.steps.forEach((s, i) => s.classList.toggle('is-now', i === now));
    this.root.dataset.level = to.level;
    const step = `${HEALTH_WORD[to.level]}, step ${now + 1} of ${GAUGE_STEPS.length}`;
    const label = from && from.level !== to.level ? `From ${HEALTH_WORD[from.level]} to ${step}` : step;
    if (this.root.getAttribute('aria-label') === label) return;
    this.root.setAttribute('aria-label', label);
    this.root.title = label;
  }
}

// ---------------------------------------------------------------------------
// A flag that opens
// ---------------------------------------------------------------------------

const TONES: readonly GlanceTone[] = ['good', 'warn', 'bad'];

/** A picture and a few words; a tap opens the whole sentence under them. Keeps its open state while its words change. */
export class TapFlag {
  readonly root: HTMLDetailsElement;
  /** The sentence, for more to go under it. */
  readonly body: HTMLElement;
  private readonly mark = el('span', { class: 'tap-mark' });
  private readonly words = el('span', { class: 'tap-words' });
  private readonly detail = el('p');
  private pic: string | null = null;

  constructor(testid: string, cls = '') {
    this.body = el('div', { class: 'tap-body' }, [this.detail]);
    this.root = el('details', { class: `tap-flag ${cls}`.trim(), attrs: { 'data-testid': testid, hidden: '' } }, [
      el('summary', {}, [this.mark, this.words, el('span', { class: 'tap-more', text: '?', attrs: { 'aria-hidden': 'true' } })]),
      this.body,
    ]);
  }

  set(flag: Flag | null, picture?: HTMLElement): void {
    if (this.root.hidden !== (flag === null)) this.root.hidden = flag === null;
    if (!flag) return;
    if (flag.pic !== this.pic) {
      this.pic = flag.pic;
      this.mark.replaceChildren(picture ?? pic(flag.pic));
    }
    setText(this.words, flag.text);
    setText(this.detail, flag.detail ?? flag.text);
    for (const t of TONES) this.root.classList.toggle(`is-${t}`, flag.tone === t);
  }
}

// ---------------------------------------------------------------------------
// Before and after
// ---------------------------------------------------------------------------

/** What borrowing or paying back would do, drawn: the pointer, the cash and the payment, each from now to then. */
export interface Outcome {
  flag: Flag;
  /** Null for an amount that can't be used: only the flag shows. */
  change: { from: GaugePoint; to: GaugePoint; cash: { before: number; after: number }; facts: Fact[] } | null;
}

/** Cash now and then: what is there stays solid, what comes in or goes out is hatched. */
export function cashChangeEl(before: number, after: number): HTMLElement {
  const most = Math.max(1, before, after);
  const pct = (n: number) => `${((Math.max(0, n) / most) * 100).toFixed(1)}%`;
  const label = `Cash goes from ${formatMoney(before)} to ${formatMoney(after)}`;
  return el('div', { class: `cash-change${after < before ? ' is-out' : ''}`, attrs: { title: label } }, [
    pic('cash'),
    el('div', { class: 'meter-track', attrs: { 'aria-hidden': 'true' } }, [
      el('i', { class: 'moved', attrs: { style: `left:0;width:${pct(Math.max(before, after))}` } }),
      el('i', { class: 'kept', attrs: { style: `left:0;width:${pct(Math.min(before, after))}` } }),
    ]),
    el('b', { class: 'num', attrs: { 'aria-hidden': 'true' } }, [el('span', { class: 'was', text: formatMoney(before) }), ' → ', formatMoney(after)]),
    el('span', { class: 'visually-hidden', text: label }),
  ]);
}

export class OutcomeCard {
  readonly root: HTMLElement;
  private readonly gauge = new HealthGauge('gauge-small');
  private readonly flag: TapFlag;
  private readonly figures = el('div', { class: 'outcome-figures' });
  private key = '';

  constructor(testid: string) {
    this.flag = new TapFlag(`${testid}-flag`, 'outcome-flag');
    this.root = el('div', { class: 'outcome', attrs: { 'data-testid': testid, hidden: '' } }, [this.gauge.root, this.flag.root, this.figures]);
  }

  set(view: Outcome | null): void {
    if (this.root.hidden !== (view === null)) this.root.hidden = view === null;
    if (!view) return;
    this.flag.set(view.flag);
    for (const t of TONES) this.root.classList.toggle(`is-${t}`, view.flag.tone === t);
    const { change } = view;
    this.gauge.root.hidden = change === null;
    this.figures.hidden = change === null;
    if (!change) return;
    this.gauge.set(change.to, change.from);
    const key = JSON.stringify([change.cash, change.facts]);
    if (key === this.key) return;
    this.key = key;
    this.figures.replaceChildren(cashChangeEl(change.cash.before, change.cash.after), el('div', { class: 'facts' }, change.facts.map(factEl)));
  }

  /** The whole sentence, for the live region. */
  get value(): string {
    return this.root.hidden ? '' : (this.flag.body.textContent ?? '');
  }
}
